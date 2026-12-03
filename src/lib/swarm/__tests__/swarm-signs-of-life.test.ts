/**
 * Fork, 2026-12-03: a swarm run says that it is alive.
 *
 * Every open model call carries when it went out, how much text has come and
 * when the last piece came. Every agent carries when it began and ended. The
 * clock is the test's own, so the times are exact.
 */
import { describe, it, expect } from 'vitest'
import { renderSwarm, runSwarm, type SwarmCallWatch, type SwarmComplete, type SwarmProgress } from '../swarm'

const PLAN = JSON.stringify({ subtasks: [
  { role: 'a', goal: 'part A', deliverable: 'A' },
  { role: 'b', goal: 'part B', deliverable: 'B' },
] })

/** A clock the test moves. */
function clock(start = 1_000) {
  let t = start
  return { now: () => t, tick: (ms: number) => { t += ms } }
}

type Kind = 'plan' | 'work' | 'critic' | 'merge'
const kindOf = (system: string): Kind =>
  system.startsWith('You are the planner') ? 'plan'
    : system.startsWith('You are a verification') ? 'critic'
      : system.startsWith('You are the final compiler') ? 'merge' : 'work'

const base = { goal: 'g', fallbackModel: 'm', concurrency: 2, config: { models: ['m'], agents: 2, mission: 'general' as const } }

describe('an open call carries its sign of life', () => {
  it('counts the text as it arrives, says when the last piece came, and is gone when the call ends', async () => {
    const time = clock()
    const seen: SwarmProgress[] = []
    const looks: SwarmProgress[] = []
    const complete: SwarmComplete = async (_m, system, _u, _s, watch) => {
      const kind = kindOf(system)
      if (kind === 'plan') return PLAN
      if (kind === 'critic') return '{"score": 9}'
      if (kind === 'merge') return 'MERGED'
      time.tick(3_000)
      watch?.onText?.(40, true)
      time.tick(2_000)
      watch?.onText?.(100, false)
      return 'work'
    }
    const out = await runSwarm({ ...base, complete, now: time.now, signal: new AbortController().signal, onProgress: (p) => seen.push(p), onBeat: (take) => looks.push(take()) })

    // The first state already has the planner's call open, with no text.
    expect(seen[0].phase).toBe('planning')
    expect(seen[0].call).toEqual({ startedAt: 1_000, chars: 0 })
    expect(seen[0].startedAt).toBe(1_000)

    // Each piece of text is a beat, and a look then gives the numbers of that moment.
    expect(looks).toHaveLength(4)
    const first = looks[0].workers.find((w) => w.call?.chars === 40)!
    expect(first.call).toEqual({ startedAt: 1_000, chars: 40, thinking: true, beatAt: 4_000 })
    const second = looks[1].workers.find((w) => w.call?.chars === 100)!
    expect(second.call).toEqual({ startedAt: 1_000, chars: 100, thinking: false, beatAt: 6_000 })

    // No call is open in a run that is over.
    expect(out.phase).toBe('done')
    expect(out.call).toBeUndefined()
    expect(out.workers.every((w) => w.call === undefined)).toBe(true)
  })

  it('a look is a copy: later text does not change what an earlier look gave', async () => {
    const looks: SwarmProgress[] = []
    const complete: SwarmComplete = async (_m, system, _u, _s, watch) => {
      const kind = kindOf(system)
      if (kind === 'plan') { watch?.onText?.(10, false); watch?.onText?.(20, false); return PLAN }
      if (kind === 'critic') return '{"score": 9}'
      return 'x'
    }
    await runSwarm({ ...base, complete, signal: new AbortController().signal, onProgress: () => {}, onBeat: (take) => looks.push(take()) })
    expect(looks[0].call?.chars).toBe(10)
    expect(looks[1].call?.chars).toBe(20)
  })

  it('a state is a copy too: a note added later is not in an earlier state', async () => {
    const seen: SwarmProgress[] = []
    const complete: SwarmComplete = async (_m, system) => {
      const kind = kindOf(system)
      if (kind === 'plan') return PLAN
      if (kind === 'critic') return '{"score": 9}'
      if (kind === 'merge') throw new Error('merge down')
      return 'work'
    }
    const out = await runSwarm({ ...base, complete, signal: new AbortController().signal, onProgress: (p) => seen.push(p) })
    expect(out.notes.join(' ')).toMatch(/Merging failed/)
    expect(seen.filter((p) => p.phase === 'merging').every((p) => p.notes.length === 0)).toBe(true)
  })
})

describe('an agent carries its times', () => {
  it('when it began, when it ended, and the run its own', async () => {
    const time = clock(0)
    const complete: SwarmComplete = async (_m, system) => {
      const kind = kindOf(system)
      if (kind === 'plan') { time.tick(5_000); return PLAN }
      if (kind === 'critic') { time.tick(1_000); return '{"score": 7}' }
      if (kind === 'merge') { time.tick(4_000); return 'MERGED' }
      time.tick(10_000)
      return 'work'
    }
    const out = await runSwarm({ ...base, concurrency: 1, complete, now: time.now, signal: new AbortController().signal, onProgress: () => {} })
    expect(out.startedAt).toBe(0)
    expect(out.workers[0]).toMatchObject({ startedAt: 5_000, endedAt: 16_000 })
    expect(out.workers[1]).toMatchObject({ startedAt: 16_000, endedAt: 27_000 })
    expect(out.endedAt).toBe(31_000)
    // The record under the answer names both.
    const text = renderSwarm(out)
    expect(text).toContain('*How the swarm split the work (finished in 31s):*')
    expect(text).toContain('- ● **a** (m) · 7/10 · 11s: part A')
  })

  it('says that it is searching the web before its own call', async () => {
    const seen: SwarmProgress[] = []
    const complete: SwarmComplete = async (_m, system) => (kindOf(system) === 'plan' ? PLAN : kindOf(system) === 'critic' ? '{"score": 9}' : 'x')
    await runSwarm({
      ...base, config: { ...base.config, mission: 'research' }, complete,
      search: async () => '1. Title https://example.org',
      signal: new AbortController().signal, onProgress: (p) => seen.push(p),
    })
    const searching = seen.find((p) => p.workers.some((w) => w.searching))!
    const agent = searching.workers.find((w) => w.searching)!
    expect(agent.state).toBe('working')
    expect(agent.call).toBeUndefined()
    // Once its call is open it is no longer searching.
    expect(seen.some((p) => p.workers.some((w) => w.call && w.searching))).toBe(false)
  })
})

describe('an answer that ended early is kept and said', () => {
  const cutAt = (kinds: Kind[], why: 'length' | 'disconnect'): SwarmComplete => async (_m, system, _u, _s, watch?: SwarmCallWatch) => {
    const kind = kindOf(system)
    if (kinds.includes(kind)) watch?.onCut?.(why)
    if (kind === 'plan') return PLAN
    if (kind === 'critic') return '{"score": 6}'
    if (kind === 'merge') return 'MERGED SO FAR'
    return 'work so far'
  }

  it("an agent's own answer", async () => {
    const out = await runSwarm({ ...base, complete: cutAt(['work'], 'length'), signal: new AbortController().signal, onProgress: () => {} })
    expect(out.workers.map((w) => w.cut)).toEqual(['length', 'length'])
    expect(out.workers.map((w) => w.state)).toEqual(['done', 'done'])
    expect(renderSwarm(out)).toMatch(/- ● \*\*a\*\* \(m\) · 6\/10.* · cut at the length limit: part A/)
  })

  it('the merged answer', async () => {
    const cut = await runSwarm({ ...base, complete: cutAt(['merge'], 'length'), signal: new AbortController().signal, onProgress: () => {} })
    expect(cut.final).toBe('MERGED SO FAR')
    expect(cut.notes).toEqual(['The merged answer was cut at the length limit.'])
    const dropped = await runSwarm({ ...base, complete: cutAt(['merge'], 'disconnect'), signal: new AbortController().signal, onProgress: () => {} })
    expect(dropped.notes).toEqual(['The connection dropped while the answers were being merged, so the end may be missing.'])
  })

  it('a plan that cannot be read is said, and one agent takes the goal', async () => {
    const complete: SwarmComplete = async (_m, system, _u, _s, watch) => {
      const kind = kindOf(system)
      if (kind === 'plan') { watch?.onCut?.('length'); return '{"subtasks": [{"role": "a", "goal": "par' }
      if (kind === 'critic') return '{"score": 9}'
      return 'x'
    }
    const out = await runSwarm({ ...base, complete, signal: new AbortController().signal, onProgress: () => {} })
    expect(out.workers).toHaveLength(1)
    expect(out.notes).toEqual(['The plan was cut at the length limit and could not be read, so one agent took the whole goal.'])
  })
})

describe('the record of a run that did not finish', () => {
  it('marks the agents the stop left in the middle, and those that never began', async () => {
    const abort = new AbortController()
    const complete: SwarmComplete = async (_m, system, _u, signal) => {
      const kind = kindOf(system)
      if (kind === 'plan') return JSON.stringify({ subtasks: ['a', 'b', 'c'].map((role) => ({ role, goal: `part ${role}`, deliverable: 'd' })) })
      if (kind === 'critic') return '{"score": 9}'
      // Agent a answers; agent b is stopped in the middle; agent c never begins.
      if (system.includes("'a'")) return 'work a'
      abort.abort()
      if (signal.aborted) throw new Error('stopped')
      return 'x'
    }
    const out = await runSwarm({ ...base, config: { ...base.config, agents: 3 }, concurrency: 1, complete, signal: abort.signal, onProgress: () => {} })
    expect(out.phase).toBe('stopped')
    const text = renderSwarm(out)
    expect(text).toContain('🛰️ **Swarm** · stopped')
    expect(text).toMatch(/- ● \*\*a\*\* \(m\) · 9\/10/)
    expect(text).toContain('- ○ **b** (m) · not finished: part b')
    expect(text).toContain('- ○ **c** (m) · not started: part c')
  })
})

describe('the count of a run that is going', () => {
  it('an agent that failed is not counted as one that finished', () => {
    const worker = (state: 'done' | 'failed' | 'working', role: string) => ({ sub: { role, goal: `part ${role}`, deliverable: 'd' }, model: 'm', state, output: '' })
    const going: SwarmProgress = { phase: 'working', final: '', notes: [], workers: [worker('done', 'a'), worker('failed', 'b'), worker('working', 'c')] }
    expect(renderSwarm(going)).toContain('🛰️ **Swarm** · 1/3 agents finished, 1 failed')
    going.workers[1].state = 'done'
    expect(renderSwarm(going).split('\n')[0]).toBe('🛰️ **Swarm** · 2/3 agents finished')
  })
})

describe('Stop during a web search', () => {
  it('ends the run at once, without waiting for a search that cannot be called off', async () => {
    const abort = new AbortController()
    let searches = 0
    const calls: string[] = []
    const complete: SwarmComplete = async (_m, system) => {
      calls.push(kindOf(system))
      return kindOf(system) === 'plan' ? PLAN : 'x'
    }
    // A search that never comes back.
    const search = () => { searches++; return new Promise<string>(() => {}) }
    const run = runSwarm({
      ...base, config: { ...base.config, mission: 'research' }, complete, search,
      signal: abort.signal, onProgress: () => {},
    })
    await new Promise((r) => setTimeout(r, 0))
    expect(searches).toBe(2)
    abort.abort()
    const out = await run
    expect(out.phase).toBe('stopped')
    // No agent asked its model after the stop.
    expect(calls).toEqual(['plan'])
    expect(out.workers.every((w) => !w.searching && !w.call)).toBe(true)
  })
})
