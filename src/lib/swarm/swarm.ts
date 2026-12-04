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
//
// A run also says that it is alive. Every open model call carries its sign of
// life (SwarmCall: when it went out, how much text has come, when the last
// piece came), every agent its times, and `onBeat` tells the caller that text
// arrived. The owner could not tell a swarm that works from one that quit.
//
// And a run does not wait for good. A call that brings nothing for its limit
// (`quietMs`) is called off and sent once more, to the next of the swarm's
// models where it has more than one; if that one is silent as well the step
// fails with the reason and the run goes on. Before, one request that a server
// held open without a word held its agent, and so the round, until Stop.

import { formatElapsed } from '../format-elapsed'
import { countLabel } from '../formatters'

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

/** An answer that ended early: at the length limit, or because the stream dropped. */
export type SwarmCut = 'length' | 'disconnect'

/** The sign of life of one open model call. */
export interface SwarmCall {
  /** When the request went out. */
  startedAt: number
  /** Characters received so far, reasoning included. */
  chars: number
  /** Only reasoning has arrived so far. */
  thinking?: boolean
  /** When text last arrived. Absent until the first piece. */
  beatAt?: number
  /** The second call for the same step: the first one brought nothing. */
  again?: true
}

export interface SwarmWorker {
  sub: SwarmSubtask
  model: string
  state: SwarmWorkerState
  output: string
  verdict?: SwarmVerdict
  error?: string
  /** When it left the queue, and when it finished or failed. */
  startedAt?: number
  endedAt?: number
  /** It is searching the web before its own call. */
  searching?: boolean
  /** The model call open for this agent right now: its own, or its critic's. */
  call?: SwarmCall
  /** Its answer ended early and is kept as far as it came. */
  cut?: SwarmCut
  /** Its answer came from a second call: the first one brought nothing. */
  again?: true
  /** The model it was given first, when that one brought nothing and the
   *  second call went to another. `model` is then the one asked second. */
  silent?: string
}

export interface SwarmProgress {
  phase: 'planning' | 'working' | 'merging' | 'done' | 'failed' | 'stopped'
  workers: SwarmWorker[]
  final: string
  notes: string[]
  /** When the run began, and when it reached its last phase. */
  startedAt?: number
  endedAt?: number
  /** The planner's or the merger's call while it is open. */
  call?: SwarmCall
}

/** What a model call reports while it runs. */
export interface SwarmCallWatch {
  /** Text arrived: everything received so far, and whether it is reasoning only. */
  onText?: (chars: number, thinking: boolean) => void
  /** The answer ended early. */
  onCut?: (why: SwarmCut) => void
}

/** One model call: system + user in, plain answer text out. It fails with a
 *  SwarmSilence when the line gave nothing at all, which is the one failure
 *  the swarm answers by sending the call again. */
export type SwarmComplete = (model: string, system: string, user: string, signal: AbortSignal, watch?: SwarmCallWatch) => Promise<string>

/** How often a call is sent at most: once, and once more after silence. */
export const SWARM_TRIES = 2

/**
 * A call that brought nothing: not a word within its limit, or a line that
 * dropped before the first one. A second call can cure that, and nothing was
 * received that it would repeat. Every other failure is the server's answer
 * to the request and stays one.
 */
export class SwarmSilence extends Error {
  readonly code = 'swarm_silence'

  constructor(message: string) {
    super(message)
    this.name = 'SwarmSilence'
  }
}

export function isSwarmSilence(err: unknown): err is SwarmSilence {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'swarm_silence'
}

/** "45 seconds", "5 minutes": a limit as it is said in a sentence. */
function spanWords(ms: number): string {
  const seconds = Math.round(ms / 1000)
  return seconds < 90 ? countLabel(seconds, 'second') : countLabel(Math.round(seconds / 60), 'minute')
}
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
  /** A state changed. Every call carries its own copy of the run. */
  onProgress: (p: SwarmProgress) => void
  /** Text arrived in an open call. Called as often as text arrives, so it
   *  hands over a way to look instead of a copy: the receiver decides how
   *  often it does. */
  onBeat?: (take: () => SwarmProgress) => void
  /** How long one call to this model may bring nothing, in ms: no word of an
   *  answer and no reasoning. Then it is called off and sent once more. 0, or
   *  left out: the call may take as long as it stays open. */
  quietMs?: (model: string) => number
  /** How a model is called in a sentence. Left out: by its id. */
  name?: (model: string) => string
  /** The clock. Tests pass their own. */
  now?: () => number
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

/** The subtasks a planner's answer names, or none when it names none. */
function parsePlan(text: string, max: number): SwarmSubtask[] {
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
  return out
}

const generalist = (goal: string): SwarmSubtask => ({ role: 'generalist', goal, deliverable: 'a complete answer' })

export function readPlan(text: string, max: number, goal: string): SwarmSubtask[] {
  const plan = parsePlan(text, max)
  return plan.length ? plan : [generalist(goal)]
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

/** The search's text, or nothing as soon as the run is stopped. A search runs
 *  in the backend and cannot be called off from here, and a stopped run used
 *  to go on waiting for it. */
function untilStopped(search: Promise<string>, signal: AbortSignal): Promise<string> {
  if (signal.aborted) return Promise.resolve('')
  return new Promise<string>((resolve) => {
    const stop = () => resolve('')
    signal.addEventListener('abort', stop, { once: true })
    void search.then((found) => {
      signal.removeEventListener('abort', stop)
      resolve(found)
    })
  })
}

export async function runSwarm(input: SwarmRunInput): Promise<SwarmProgress> {
  const { goal, config, signal } = input
  const now = input.now ?? Date.now
  const mission = isSwarmMission(config.mission) ? config.mission : 'general'
  const models = config.models.length ? config.models : [input.fallbackModel]
  const lead = models[0]
  const agents = clampAgents(config.agents)
  const progress: SwarmProgress = { phase: 'planning', workers: [], final: '', notes: [], startedAt: now() }
  // A copy, calls included: they are counted up in place while text arrives.
  const take = (): SwarmProgress => ({
    ...progress,
    notes: [...progress.notes],
    call: progress.call && { ...progress.call },
    workers: progress.workers.map((w) => ({ ...w, call: w.call && { ...w.call } })),
  })
  const emit = () => input.onProgress(take())
  const end = (phase: 'done' | 'failed' | 'stopped') => {
    progress.phase = phase
    progress.endedAt = now()
    emit()
    return take()
  }
  const stopped = () => end('stopped')
  const goalWithContext = input.context ? `${input.context}\n\nCurrent request: ${goal}` : goal

  /**
   * One sending of a call. It ends with the answer, with the run's stop, or
   * with the silence that calls it off, whichever comes first. A request that
   * cannot be called off is left behind: neither the stop nor the limit waits
   * for it.
   */
  const send = (call: SwarmCall, model: string, system: string, user: string, limit: number) =>
    new Promise<{ text: string; cut?: SwarmCut }>((resolve, reject) => {
      // The call's own switch: the limit ends this one request and not the run.
      const own = new AbortController()
      let over = false
      let heard = now()
      let cut: SwarmCut | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const end = (settle: () => void) => {
        if (over) return
        over = true
        if (timer !== undefined) clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        settle()
      }
      const stop = () => {
        own.abort()
        end(() => reject(new Error('stopped')))
      }
      const listen = () => {
        const left = limit - (now() - heard)
        if (left > 0) {
          timer = setTimeout(listen, left)
          return
        }
        own.abort()
        end(() => reject(new SwarmSilence(`the model sent nothing for ${spanWords(limit)}`)))
      }
      if (signal.aborted) {
        stop()
        return
      }
      signal.addEventListener('abort', stop, { once: true })
      if (limit > 0) timer = setTimeout(listen, limit)
      let answer: Promise<string>
      try {
        answer = input.complete(model, system, user, own.signal, {
          onText: (chars, thinking) => {
            // Text of a call that is over counts for nothing: it was called off.
            if (over) return
            call.chars = chars
            call.thinking = thinking
            call.beatAt = heard = now()
            input.onBeat?.(take)
          },
          onCut: (why) => { cut = why },
        })
      } catch (e) {
        end(() => reject(e))
        return
      }
      answer.then(
        (text) => end(() => resolve({ text, cut })),
        (e) => end(() => reject(e)),
      )
    })

  /** Where a call goes when its model brought nothing: to the next of the
   *  swarm's models. A server that has said nothing for minutes rarely answers
   *  the next request either, and another model has no part in that. */
  const nextModel = (model: string): string =>
    models.length > 1 ? models[(models.indexOf(model) + 1) % models.length] : model
  const name = input.name ?? ((model: string) => model)

  /** One model call. Its sign of life sits on `holder.call` for as long as
   *  the call is open, and the state goes out as it opens. A call that brought
   *  nothing is sent once more, with a new sign of life that says so; `moved`
   *  hears when that second call goes to another model. */
  const ask = async (
    holder: { call?: SwarmCall },
    model: string,
    system: string,
    user: string,
    moved?: (to: string) => void,
  ): Promise<{ text: string; cut?: SwarmCut; again: boolean }> => {
    let asked = model
    for (let nth = 1; ; nth++) {
      const limit = Math.max(0, input.quietMs?.(asked) ?? 0)
      const call: SwarmCall = nth > 1 ? { startedAt: now(), chars: 0, again: true } : { startedAt: now(), chars: 0 }
      holder.call = call
      emit()
      try {
        return { ...(await send(call, asked, system, user, limit)), again: nth > 1 }
      } catch (e) {
        if (signal.aborted || !isSwarmSilence(e)) throw e
        if (nth >= SWARM_TRIES) {
          throw new Error(asked === model
            ? `asked twice and got no answer: ${e.message}`
            : `asked ${name(model)}, then ${name(asked)}, and got no answer: ${e.message}`)
        }
        asked = nextModel(asked)
        if (asked !== model) moved?.(asked)
      } finally {
        if (holder.call === call) holder.call = undefined
      }
    }
  }

  // 1. Plan
  let plan: SwarmSubtask[]
  try {
    const answer = await ask(progress, lead, PLANNER_SYSTEM(agents, mission), `Goal: ${goalWithContext}`)
    plan = parsePlan(answer.text, agents)
    if (plan.length === 0) {
      // Said, not silent: one agent in place of the asked number looked like a swarm that lost its agents.
      progress.notes.push(answer.cut === 'length'
        ? 'The plan was cut at the length limit and could not be read, so one agent took the whole goal.'
        : 'The planner did not answer with a plan that could be read, so one agent took the whole goal.')
      plan = [generalist(goal)]
    }
  } catch (e) {
    if (signal.aborted) return stopped()
    progress.notes.push(`Planner failed (${e instanceof Error ? e.message : String(e)}), one agent took the whole goal.`)
    plan = [generalist(goal)]
  }
  if (signal.aborted) return stopped()
  progress.workers = plan.map((sub, i) => ({ sub, model: models[i % models.length], state: 'waiting', output: '' }))
  progress.phase = 'working'
  emit()

  // 2 + 3. Each worker, then its critic straight away.
  await pool(progress.workers, input.concurrency, async (w, i) => {
    if (signal.aborted) return
    w.state = 'working'
    w.startedAt = now()
    try {
      let user = 'Begin your subtask now.'
      if (MISSIONS[mission].web && input.search) {
        w.searching = true
        emit()
        const found = await untilStopped(input.search(`${w.sub.goal}`.slice(0, 200), signal).catch(() => ''), signal)
        w.searching = false
        if (signal.aborted) return
        if (found) user = `Web results for your subtask (cite the URLs you use):\n\n${found}\n\nBegin your subtask now.`
      }
      const others = plan.filter((_, j) => j !== i).map((s) => `${s.role}: ${s.goal}`.slice(0, 160))
      const answer = await ask(w, w.model, WORKER_SYSTEM(w.sub.role, goalWithContext, w.sub, mission, others), user, (to) => {
        w.silent = w.model
        w.model = to
      })
      w.output = answer.text.trim()
      if (!w.output) throw new Error('empty answer')
      if (answer.cut) w.cut = answer.cut
      if (answer.again) w.again = true
      if (signal.aborted) return
      w.state = 'checking'
      try {
        const verdict = await ask(w, lead, CRITIC_SYSTEM, `Overall goal: ${goal}\n\nWorker '${w.sub.role}' output to verify:\n\n${w.output.slice(0, MAX_WORKER_CHARS)}`)
        w.verdict = readVerdict(verdict.text)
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
    w.endedAt = now()
    emit()
  })
  if (signal.aborted) return stopped()

  const good = progress.workers.filter((w) => w.state === 'done')
  if (good.length === 0) {
    progress.notes.push('Every agent failed, so there is nothing to merge.')
    return end('failed')
  }

  // 4. Merge
  progress.phase = 'merging'
  const bundle = good.map((w) => `### Agent: ${w.sub.role} (critic score ${w.verdict?.score ?? '?'}/10)\nCritic issues: ${w.verdict?.issues.join('; ') || 'none'}\n\n${w.output.slice(0, MAX_WORKER_CHARS)}`).join('\n\n---\n\n')
  try {
    const answer = await ask(progress, lead, SYNTH_SYSTEM(mission), `Overall goal: ${goalWithContext}\n\nWorker outputs with critic verdicts:\n\n${bundle}`)
    progress.final = answer.text.trim()
    if (progress.final && answer.cut) progress.notes.push(CUT_NOTE[answer.cut])
  } catch (e) {
    if (signal.aborted) return stopped()
    progress.notes.push(`Merging failed (${e instanceof Error ? e.message : String(e)}), the best agent's answer is shown.`)
  }
  if (signal.aborted) return stopped()
  if (!progress.final) {
    const best = [...good].sort((a, b) => (b.verdict?.score ?? 0) - (a.verdict?.score ?? 0))[0]
    progress.final = best.output
  }
  return end('done')
}

/** Said under a merged answer that ended early. */
const CUT_NOTE: Record<SwarmCut, string> = {
  length: 'The merged answer was cut at the length limit.',
  disconnect: 'The connection dropped while the answers were being merged, so the end may be missing.',
}

/** Said beside an agent whose own answer ended early. */
export const AGENT_CUT_WORDS: Record<SwarmCut, string> = {
  length: 'cut at the length limit',
  disconnect: 'the connection dropped before its end',
}

/** How many agents are through: those that finished, and those that failed. */
export function swarmThrough(p: SwarmProgress): { finished: number; failed: number } {
  return {
    finished: p.workers.filter((w) => w.state === 'done').length,
    failed: p.workers.filter((w) => w.state === 'failed').length,
  }
}

const STATE_MARK: Record<SwarmWorkerState, string> = {
  waiting: '○', working: '◐', checking: '◑', done: '●', failed: '✕',
}

const took = (from?: number, to?: number) => (from !== undefined && to !== undefined ? formatElapsed((to - from) / 1000) : '')

/** The assistant bubble while and after a swarm runs, as markdown. */
export function renderSwarm(p: SwarmProgress, shortName: (model: string) => string = (m) => m): string {
  // A failed agent is through, and is not counted as one that finished.
  const { finished, failed } = swarmThrough(p)
  const head: Record<SwarmProgress['phase'], string> = {
    planning: '🛰️ **Swarm** · planning the split…',
    working: `🛰️ **Swarm** · ${finished}/${p.workers.length} agents finished${failed ? `, ${failed} failed` : ''}`,
    merging: '🛰️ **Swarm** · merging the results…',
    done: '',
    failed: '🛰️ **Swarm** · failed',
    stopped: '🛰️ **Swarm** · stopped',
  }
  const over = p.phase === 'done' || p.phase === 'failed' || p.phase === 'stopped'
  const rows = p.workers.map((w) => {
    // A run that is over has nobody working: an agent it left in the middle says so.
    const cutShort = over && (w.state === 'waiting' || w.state === 'working' || w.state === 'checking')
    const mark = cutShort ? '○' : STATE_MARK[w.state]
    const score = w.verdict ? ` · ${w.verdict.score}/10` : ''
    const time = !cutShort && took(w.startedAt, w.endedAt) ? ` · ${took(w.startedAt, w.endedAt)}` : ''
    const cut = w.cut ? ` · ${AGENT_CUT_WORDS[w.cut]}` : ''
    const again = w.again && w.state === 'done' ? ` · second try${w.silent ? `, ${shortName(w.silent)} did not answer` : ''}` : ''
    const err = w.error ? ` · ${w.error}` : ''
    const left = cutShort ? (w.state === 'waiting' ? ' · not started' : ' · not finished') : ''
    return `${mark} **${w.sub.role}** (${shortName(w.model)})${score}${time}${cut}${again}${err}${left}: ${w.sub.goal}`
  })
  const notes = p.notes.map((n) => `> ${n}`)
  if (p.phase === 'done') {
    // The chat renders markdown without raw HTML, so no <details>: a rule
    // and a short list under the answer.
    const total = took(p.startedAt, p.endedAt)
    const details = [
      '',
      '---',
      total ? `*How the swarm split the work (finished in ${total}):*` : '*How the swarm split the work:*',
      '',
      ...rows.map((r) => `- ${r}`),
      ...(notes.length ? ['', ...notes] : []),
    ]
    return [p.final, ...details].join('\n')
  }
  return [head[p.phase], '', ...rows.map((r) => `- ${r}`), ...(notes.length ? ['', ...notes] : [])].join('\n')
}
