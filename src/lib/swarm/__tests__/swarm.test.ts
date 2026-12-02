import { describe, expect, it, vi } from 'vitest'
import { clampAgents, parseJsonLoose, readPlan, readVerdict, renderSwarm, runSwarm, type SwarmComplete, type SwarmProgress } from '../swarm'

/** A fake model that answers by the system prompt it gets. */
function fakeModel(over: Partial<Record<'plan' | 'work' | 'critic' | 'synth', (user: string, model: string) => string>> = {}): SwarmComplete & { calls: { model: string; system: string; user: string }[] } {
  const calls: { model: string; system: string; user: string }[] = []
  const fn = (async (model: string, system: string, user: string) => {
    calls.push({ model, system, user })
    if (system.startsWith('You are the planner')) {
      return over.plan?.(user, model) ?? '```json\n{"subtasks":[{"role":"a","goal":"part A","deliverable":"A"},{"role":"b","goal":"part B","deliverable":"B"},{"role":"c","goal":"part C","deliverable":"C"}]}\n```'
    }
    if (system.startsWith('You are a verification agent')) return over.critic?.(user, model) ?? 'Sure! {"score": 8, "confident": ["x"], "issues": []}'
    if (system.startsWith('You are the final compiler')) return over.synth?.(user, model) ?? 'MERGED ANSWER'
    return over.work?.(user, model) ?? `work by ${model} for ${system.match(/Your subtask: (.*)/)?.[1]}`
  }) as unknown as SwarmComplete & { calls: typeof calls }
  fn.calls = calls
  return fn
}

const base = { goal: 'build a thing', fallbackModel: 'solo', concurrency: 2 }

describe('swarm orchestrator', () => {
  it('plans distinct subtasks, runs each once, critiques each and merges', async () => {
    const complete = fakeModel()
    const seen: SwarmProgress[] = []
    const out = await runSwarm({ ...base, config: { models: ['m1', 'm2'], agents: 4, mission: 'general' }, complete, signal: new AbortController().signal, onProgress: (p) => seen.push(p) })
    expect(out.phase).toBe('done')
    expect(out.final).toBe('MERGED ANSWER')
    expect(out.workers.map((w) => w.sub.goal)).toEqual(['part A', 'part B', 'part C'])
    // Workers rotate through the picked models.
    expect(out.workers.map((w) => w.model)).toEqual(['m1', 'm2', 'm1'])
    expect(out.workers.every((w) => w.verdict?.score === 8)).toBe(true)
    // Every worker is told what the others cover, so nobody repeats them.
    const workerCalls = complete.calls.filter((c) => c.system.includes('one specialist agent'))
    expect(workerCalls).toHaveLength(3)
    expect(workerCalls[0].system).toContain('Do NOT do their parts')
    expect(workerCalls[0].system).toContain('part B')
    expect(seen[0].phase).toBe('planning')
    expect(seen.some((p) => p.phase === 'merging')).toBe(true)
  })

  it('falls back to one agent when the plan is unreadable', async () => {
    const complete = fakeModel({ plan: () => 'no json here' })
    const out = await runSwarm({ ...base, config: { models: [], agents: 3, mission: 'general' }, complete, signal: new AbortController().signal, onProgress: () => {} })
    expect(out.workers).toHaveLength(1)
    expect(out.workers[0].model).toBe('solo')
    expect(out.phase).toBe('done')
  })

  it('keeps going when one worker fails and shows the best answer when merging fails', async () => {
    const complete = fakeModel({
      work: (_u, m) => { if (m === 'm2') throw new Error('boom'); return 'good work' },
      synth: () => { throw new Error('merge down') },
    })
    const out = await runSwarm({ ...base, config: { models: ['m1', 'm2'], agents: 3, mission: 'general' }, complete, signal: new AbortController().signal, onProgress: () => {} })
    expect(out.workers.find((w) => w.model === 'm2')?.state).toBe('failed')
    expect(out.final).toBe('good work')
    expect(out.notes.join(' ')).toMatch(/Merging failed/)
  })

  it('stops when aborted', async () => {
    const ac = new AbortController()
    const complete = fakeModel({ work: () => { ac.abort(); return 'x' } })
    const out = await runSwarm({ ...base, config: { models: ['m1'], agents: 3, mission: 'general' }, complete, signal: ac.signal, onProgress: () => {} })
    expect(out.phase).toBe('stopped')
    expect(complete.calls.some((c) => c.system.startsWith('You are the final compiler'))).toBe(false)
  })

  it('gives research workers web results', async () => {
    const complete = fakeModel()
    const search = vi.fn(async () => '1. Title https://example.org')
    await runSwarm({ ...base, config: { models: ['m1'], agents: 2, mission: 'research' }, complete, search, signal: new AbortController().signal, onProgress: () => {} })
    expect(search).toHaveBeenCalled()
    expect(complete.calls.find((c) => c.system.includes('one specialist agent'))?.user).toContain('https://example.org')
  })

  it('never runs more workers at once than allowed', async () => {
    let live = 0
    let peak = 0
    const complete = fakeModel({ plan: () => JSON.stringify({ subtasks: Array.from({ length: 6 }, (_, i) => ({ role: `r${i}`, goal: `g${i}`, deliverable: 'd' })) }) })
    const slow: SwarmComplete = async (m, s, u, sig) => {
      if (!s.includes('one specialist agent')) return complete(m, s, u, sig)
      live++; peak = Math.max(peak, live)
      await new Promise((r) => setTimeout(r, 5))
      live--
      return 'ok'
    }
    await runSwarm({ ...base, config: { models: ['m'], agents: 6, mission: 'general' }, complete: slow, concurrency: 2, signal: new AbortController().signal, onProgress: () => {} })
    expect(peak).toBe(2)
  })
})

describe('swarm parsing', () => {
  it('reads JSON wrapped in prose or fences', () => {
    expect(parseJsonLoose('here: {"a":1} done', {})).toEqual({ a: 1 })
    expect(parseJsonLoose('```json\n{"a":2}\n```', {})).toEqual({ a: 2 })
    expect(parseJsonLoose('nope', { z: 0 })).toEqual({ z: 0 })
  })
  it('drops duplicate subtasks and caps the count', () => {
    const plan = readPlan(JSON.stringify({ subtasks: [{ goal: 'x' }, { goal: 'X' }, { goal: 'y' }, { goal: 'z' }] }), 2, 'g')
    expect(plan.map((p) => p.goal)).toEqual(['x', 'y'])
  })
  it('clamps critic scores and agent counts', () => {
    expect(readVerdict('{"score": 42}').score).toBe(10)
    expect(readVerdict('garbage').issues[0]).toMatch(/could not be read/)
    expect(clampAgents(100)).toBe(12)
    expect(clampAgents(1)).toBe(2)
    expect(clampAgents('x')).toBe(4)
  })
  it('renders progress and the final answer', () => {
    const p: SwarmProgress = { phase: 'working', final: '', notes: [], workers: [{ sub: { role: 'a', goal: 'g', deliverable: 'd' }, model: 'm', state: 'working', output: '' }] }
    expect(renderSwarm(p)).toContain('0/1 agents finished')
    const done = renderSwarm({ ...p, phase: 'done', final: 'ANSWER', workers: [{ ...p.workers[0], state: 'done', verdict: { score: 7, confident: [], issues: [] } }] })
    expect(done.startsWith('ANSWER')).toBe(true)
    expect(done).toContain('7/10')
  })
})
