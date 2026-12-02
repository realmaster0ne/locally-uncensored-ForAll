// Swarm (fork addition): replaces Group chat as the multi-model plugin.
//
// Group chat let two to four models answer the same message in turn, so they
// mostly repeated each other. A swarm splits the work instead:
//
//   goal ─> planner ─> N workers in parallel ─> critic per worker ─> synthesizer
//            (distinct,   (each its own subtask,     (scores 1-10,        (one merged
//             non-over-   optional web results)       lists problems)      answer)
//             lapping
//             subtasks)
//
// Ported from the owner's own "kimi-swarm" orchestrator. This module is pure:
// the model call and the web search are passed in, so it runs the same with
// any backend the app has (local engine, Ollama, any cloud) and in tests.

export type SwarmMission = 'general' | 'research' | 'scan' | 'code' | 'build'

export const SWARM_MISSIONS: { id: SwarmMission; label: string; line: string }[] = [
  { id: 'general', label: 'General', line: 'Any task, split into parts' },
  { id: 'research', label: 'Research', line: 'Sourced brief, uses web search' },
  { id: 'scan', label: 'Compare', line: 'One agent per option, then a table' },
  { id: 'code', label: 'Code', line: 'Review or write code by concern' },
  { id: 'build', label: 'Build', line: 'Design and build an app in parts' },
]

export const SWARM_MIN_AGENTS = 2
export const SWARM_MAX_AGENTS = 12
export const SWARM_DEFAULT_AGENTS = 4

export interface SwarmConfig {
  /** Models the workers rotate through. The first one also plans, critiques
   *  and merges. Empty means the chat's own model does everything. */
  models: string[]
  agents: number
  mission: SwarmMission
}

export function clampAgents(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : SWARM_DEFAULT_AGENTS
  return Math.max(SWARM_MIN_AGENTS, Math.min(SWARM_MAX_AGENTS, v))
}

export function isSwarmMission(v: unknown): v is SwarmMission {
  return typeof v === 'string' && SWARM_MISSIONS.some((m) => m.id === v)
}

interface MissionCfg { plan: string; work: string; merge: string; web: boolean }

const MISSIONS: Record<SwarmMission, MissionCfg> = {
  general: {
    plan: 'Split the goal into distinct parts that together cover it completely (for example: requirements, approach, details, risks, final check).',
    work: 'Do your part thoroughly and concretely.',
    merge: 'Output the best complete answer to the goal.',
    web: false,
  },
  research: {
    plan: 'Split the topic into distinct research angles (background, current state, key players, data and numbers, criticisms and risks, outlook).',
    work: 'Prefer primary sources. Cite the URL for every fact taken from the web results.',
    merge: 'Output a thorough, sourced research brief.',
    web: true,
  },
  scan: {
    plan: 'Assign one entity (company, product, option) per agent where possible, plus one agent for overall context. The goal names or implies the entities.',
    work: 'Gather the same core facts as your peers so results are comparable: what it is, pricing or positioning, strengths, weaknesses, recent news.',
    merge: 'Lead with a markdown comparison table across all entities, then short notes per entity.',
    web: true,
  },
  code: {
    plan: 'Split by module, file or concern (correctness, security, performance, tests, API design).',
    work: 'Be specific: quote the code you judge and give exact fixes. Put any code you write in fenced code blocks with the file name above it.',
    merge: 'Summarize findings per file, list concrete fixes in priority order, and include the final code where it was produced.',
    web: false,
  },
  build: {
    plan: 'Split the build into parallel parts: structure and layout, styling and design system, interactivity and logic, content, and a reviewer.',
    work: 'Produce real, complete code for your part in fenced code blocks with the file name above each. Keep it self-contained unless told otherwise.',
    merge: 'Assemble one working result: every file in full, in fenced code blocks with file names, then short run instructions.',
    web: false,
  },
}

export const PLANNER_SYSTEM = (n: number, mission: SwarmMission) => `You are the planner of a multi-agent swarm.
Decompose the user's goal into at most ${n} independent, NON-OVERLAPPING subtasks that can run in parallel. No two subtasks may do the same work. Each subtask gets a specialist role name, a concrete goal and a concrete deliverable.

Respond with ONLY valid JSON, no markdown fences:
{"subtasks": [{"role": "...", "goal": "...", "deliverable": "..."}]}

Mission: ${mission}. ${MISSIONS[mission].plan}`

export const WORKER_SYSTEM = (role: string, goal: string, sub: SwarmSubtask, mission: SwarmMission, others: string[]) => `You are '${role}', one specialist agent in a parallel swarm working on the overall goal: ${goal}

Your subtask: ${sub.goal}
Your deliverable: ${sub.deliverable}
${others.length ? `Other agents are covering: ${others.join('; ')}. Do NOT do their parts.\n` : ''}
Rules:
- Stay inside your subtask.
- Be concrete and skeptical. Mark anything uncertain as uncertain.
- ${MISSIONS[mission].work}
- Finish with your deliverable in clean markdown.`

export const CRITIC_SYSTEM = `You are a verification agent. You receive one worker agent's output. Find what is wrong, unsupported, missing or duplicated, not to be agreeable.

Respond with ONLY valid JSON, no markdown fences:
{"score": <integer 1-10, 10 = fully verified>, "confident": ["well supported points"], "issues": ["specific problems"]}`

export const SYNTH_SYSTEM = (mission: SwarmMission) => `You are the final compiler of a multi-agent swarm. You receive every worker's output plus a critic verdict for each.
Produce the final deliverable in clean markdown.

Rules:
- Weight material by critic score; flag or drop what critics scored below 5.
- Merge duplicates, resolve contradictions explicitly, keep every useful source link.
- Do not mention the agents, the critics or the scores; write as one voice.
- ${MISSIONS[mission].merge}`

export interface SwarmSubtask { role: string; goal: string; deliverable: string }
export interface SwarmVerdict { score: number; confident: string[]; issues: string[] }

export type SwarmWorkerState = 'waiting' | 'working' | 'checking' | 'done' | 'failed'

export interface SwarmWorker {
  sub: SwarmSubtask
  model: string
  state: SwarmWorkerState
  output: string
  verdict?: SwarmVerdict
  error?: string
}

export interface SwarmProgress {
  phase: 'planning' | 'working' | 'merging' | 'done' | 'failed' | 'stopped'
  workers: SwarmWorker[]
  final: string
  notes: string[]
}

/** One model call: system + user in, plain answer text out. */
export type SwarmComplete = (model: string, system: string, user: string, signal: AbortSignal) => Promise<string>
/** Web search for one query; resolves to a short text block, or '' when none. */
export type SwarmSearch = (query: string, signal: AbortSignal) => Promise<string>

export interface SwarmRunInput {
  goal: string
  /** The conversation so far, as plain text, for context. May be empty. */
  context?: string
  config: SwarmConfig
  /** Used when config.models is empty. */
  fallbackModel: string
  complete: SwarmComplete
  search?: SwarmSearch
  signal: AbortSignal
  /** Parallel workers at once. */
  concurrency: number
  onProgress: (p: SwarmProgress) => void
}

/** Best-effort JSON from model text (fences, prose around the object). */
export function parseJsonLoose<T>(text: string, fallback: T): T {
  let t = text.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  try { return JSON.parse(t) as T } catch { /* try the outermost object */ }
  const obj = t.match(/\{[\s\S]*\}/)
  if (obj) { try { return JSON.parse(obj[0]) as T } catch { /* give up */ } }
  return fallback
}

const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function readPlan(text: string, max: number, goal: string): SwarmSubtask[] {
  const raw = parseJsonLoose<{ subtasks?: unknown }>(text, {}).subtasks
  const list = Array.isArray(raw) ? raw : []
  const seen = new Set<string>()
  const out: SwarmSubtask[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const g = str(r.goal, 800)
    if (!g || seen.has(g.toLowerCase())) continue
    seen.add(g.toLowerCase())
    out.push({ role: str(r.role, 60) || `agent-${out.length + 1}`, goal: g, deliverable: str(r.deliverable) || 'findings' })
    if (out.length >= max) break
  }
  return out.length ? out : [{ role: 'generalist', goal, deliverable: 'a complete answer' }]
}

export function readVerdict(text: string): SwarmVerdict {
  const v = parseJsonLoose<Record<string, unknown>>(text, {})
  const n = typeof v.score === 'number' ? v.score : parseInt(String(v.score ?? ''), 10)
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').map((s) => s.slice(0, 300)).slice(0, 8) : [])
  return {
    score: Number.isFinite(n) ? Math.max(1, Math.min(10, Math.round(n))) : 5,
    confident: list(v.confident),
    issues: Number.isFinite(n) ? list(v.issues) : ['critic answer could not be read'],
  }
}

/** Run `fn` over `items` with at most `limit` in flight, keeping order. */
async function pool<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const lane = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane))
  return out
}

const MAX_WORKER_CHARS = 12_000

export async function runSwarm(input: SwarmRunInput): Promise<SwarmProgress> {
  const { goal, config, signal } = input
  const mission = isSwarmMission(config.mission) ? config.mission : 'general'
  const models = config.models.length ? config.models : [input.fallbackModel]
  const lead = models[0]
  const agents = clampAgents(config.agents)
  const progress: SwarmProgress = { phase: 'planning', workers: [], final: '', notes: [] }
  const emit = () => input.onProgress({ ...progress, workers: progress.workers.map((w) => ({ ...w })) })
  const stopped = () => {
    progress.phase = 'stopped'
    emit()
    return progress
  }
  const goalWithContext = input.context ? `${input.context}\n\nCurrent request: ${goal}` : goal
  emit()

  // 1. Plan
  let plan: SwarmSubtask[]
  try {
    plan = readPlan(await input.complete(lead, PLANNER_SYSTEM(agents, mission), `Goal: ${goalWithContext}`, signal), agents, goal)
  } catch (e) {
    if (signal.aborted) return stopped()
    progress.notes.push(`Planner failed (${e instanceof Error ? e.message : String(e)}), one agent took the whole goal.`)
    plan = [{ role: 'generalist', goal, deliverable: 'a complete answer' }]
  }
  if (signal.aborted) return stopped()
  progress.workers = plan.map((sub, i) => ({ sub, model: models[i % models.length], state: 'waiting', output: '' }))
  progress.phase = 'working'
  emit()

  // 2 + 3. Each worker, then its critic straight away.
  await pool(progress.workers, input.concurrency, async (w, i) => {
    if (signal.aborted) return
    w.state = 'working'
    emit()
    try {
      let user = 'Begin your subtask now.'
      if (MISSIONS[mission].web && input.search) {
        const found = await input.search(`${w.sub.goal}`.slice(0, 200), signal).catch(() => '')
        if (found) user = `Web results for your subtask (cite the URLs you use):\n\n${found}\n\nBegin your subtask now.`
      }
      const others = plan.filter((_, j) => j !== i).map((s) => `${s.role}: ${s.goal}`.slice(0, 160))
      w.output = (await input.complete(w.model, WORKER_SYSTEM(w.sub.role, goalWithContext, w.sub, mission, others), user, signal)).trim()
      if (!w.output) throw new Error('empty answer')
      if (signal.aborted) return
      w.state = 'checking'
      emit()
      try {
        const verdictText = await input.complete(lead, CRITIC_SYSTEM, `Overall goal: ${goal}\n\nWorker '${w.sub.role}' output to verify:\n\n${w.output.slice(0, MAX_WORKER_CHARS)}`, signal)
        w.verdict = readVerdict(verdictText)
      } catch (e) {
        if (signal.aborted) return
        w.verdict = { score: 5, confident: [], issues: [`critic failed: ${e instanceof Error ? e.message : String(e)}`] }
      }
      w.state = 'done'
    } catch (e) {
      if (signal.aborted) return
      w.state = 'failed'
      w.error = e instanceof Error ? e.message : String(e)
    }
    emit()
  })
  if (signal.aborted) return stopped()

  const good = progress.workers.filter((w) => w.state === 'done')
  if (good.length === 0) {
    progress.phase = 'failed'
    progress.notes.push('Every agent failed, so there is nothing to merge.')
    emit()
    return progress
  }

  // 4. Merge
  progress.phase = 'merging'
  emit()
  const bundle = good.map((w) => `### Agent: ${w.sub.role} (critic score ${w.verdict?.score ?? '?'}/10)\nCritic issues: ${w.verdict?.issues.join('; ') || 'none'}\n\n${w.output.slice(0, MAX_WORKER_CHARS)}`).join('\n\n---\n\n')
  try {
    progress.final = (await input.complete(lead, SYNTH_SYSTEM(mission), `Overall goal: ${goalWithContext}\n\nWorker outputs with critic verdicts:\n\n${bundle}`, signal)).trim()
  } catch (e) {
    if (signal.aborted) return stopped()
    progress.notes.push(`Merging failed (${e instanceof Error ? e.message : String(e)}), the best agent's answer is shown.`)
  }
  if (signal.aborted) return stopped()
  if (!progress.final) {
    const best = [...good].sort((a, b) => (b.verdict?.score ?? 0) - (a.verdict?.score ?? 0))[0]
    progress.final = best.output
  }
  progress.phase = 'done'
  emit()
  return progress
}

const STATE_MARK: Record<SwarmWorkerState, string> = {
  waiting: '○', working: '◐', checking: '◑', done: '●', failed: '✕',
}

/** The assistant bubble while and after a swarm runs, as markdown. */
export function renderSwarm(p: SwarmProgress, shortName: (model: string) => string = (m) => m): string {
  const head: Record<SwarmProgress['phase'], string> = {
    planning: '🛰️ **Swarm** · planning the split…',
    working: `🛰️ **Swarm** · ${p.workers.filter((w) => w.state === 'done' || w.state === 'failed').length}/${p.workers.length} agents finished`,
    merging: '🛰️ **Swarm** · merging the results…',
    done: '',
    failed: '🛰️ **Swarm** · failed',
    stopped: '🛰️ **Swarm** · stopped',
  }
  const rows = p.workers.map((w) => {
    const score = w.verdict ? ` · ${w.verdict.score}/10` : ''
    const err = w.error ? ` · ${w.error}` : ''
    return `${STATE_MARK[w.state]} **${w.sub.role}** (${shortName(w.model)})${score}${err}: ${w.sub.goal}`
  })
  const notes = p.notes.map((n) => `> ${n}`)
  if (p.phase === 'done') {
    // The chat renders markdown without raw HTML, so no <details>: a rule
    // and a short list under the answer.
    const details = [
      '',
      '---',
      '*How the swarm split the work:*',
      '',
      ...rows.map((r) => `- ${r}`),
      ...(notes.length ? ['', ...notes] : []),
    ]
    return [p.final, ...details].join('\n')
  }
  return [head[p.phase], '', ...rows.map((r) => `- ${r}`), ...(notes.length ? ['', ...notes] : [])].join('\n')
}
