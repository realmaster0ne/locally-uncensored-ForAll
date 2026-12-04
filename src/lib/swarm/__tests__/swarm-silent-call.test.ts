/**
 * Fork, 2026-12-03. The owner: "it fell asleep way before that".
 *
 * A swarm waited for a model call for as long as the call stayed open. Two
 * kinds of waiting have no end below it: a request that is sent straight to a
 * cloud address and never gets its first line back, and a stream that keeps
 * sending keep-alive bytes and no text (api/stream-idle.ts counts bytes). One
 * such call held its agent, and with it the whole round, until Stop.
 *
 * Now a call that brings nothing for its limit is called off and sent once
 * more, to the next of the swarm's models where it has more than one. If the
 * second call is silent as well, that agent fails with the reason and the
 * round goes on with the others.
 *
 * The clock is vitest's: a limit of five minutes runs out in no time.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderSwarm, runSwarm, SwarmSilence, SWARM_TRIES, type SwarmCallWatch, type SwarmComplete, type SwarmProgress, type SwarmRunInput } from '../swarm'

const MIN = 60_000
const LIMIT = 5 * MIN

const PLAN = JSON.stringify({ subtasks: ['a', 'b', 'c'].map((role) => ({ role, goal: `part ${role}`, deliverable: 'd' })) })

type Kind = 'plan' | 'work' | 'critic' | 'merge'
interface Call { kind: Kind; role: string; model: string; nth: number; signal: AbortSignal; watch?: SwarmCallWatch }

function kindOf(system: string): { kind: Kind; role: string } {
  if (system.startsWith('You are the planner')) return { kind: 'plan', role: '' }
  if (system.startsWith('You are a verification agent')) return { kind: 'critic', role: /Worker '([^']+)'/.exec(system)?.[1] ?? '' }
  if (system.startsWith('You are the final compiler')) return { kind: 'merge', role: '' }
  return { kind: 'work', role: /^You are '([^']+)'/.exec(system)?.[1] ?? '' }
}

/** A call whose server holds the line open and says nothing. It ends when it is called off. */
const hangs = (signal: AbortSignal) => new Promise<string>((_, reject) => {
  signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })
})
/** A call that not even a call-off ends. */
const deaf = () => new Promise<string>(() => {})
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const ANSWERS: Record<Kind, (c: Call) => string> = {
  plan: () => PLAN,
  work: (c) => `work ${c.role}`,
  critic: () => '{"score": 8}',
  merge: () => 'MERGED',
}

/** A round whose calls answer at once, apart from those `special` takes over. */
function swarm(special: (call: Call) => Promise<string | undefined> | string | undefined, over: Partial<SwarmRunInput> = {}) {
  const calls: Call[] = []
  const seen: SwarmProgress[] = []
  const beats: SwarmProgress[] = []
  const abort = new AbortController()
  let out: SwarmProgress | undefined
  const complete: SwarmComplete = async (model, system, user, signal, watch) => {
    const which = kindOf(system.startsWith('You are a verification agent') ? `${system}${user}` : system)
    const nth = calls.filter((c) => c.kind === which.kind && c.role === which.role).length + 1
    const call: Call = { ...which, model, nth, signal, watch }
    calls.push(call)
    return (await special(call)) ?? ANSWERS[call.kind](call)
  }
  const run = runSwarm({
    goal: 'g', fallbackModel: 'm', concurrency: 4,
    config: { models: ['m'], agents: 3, mission: 'general' },
    complete, signal: abort.signal,
    onProgress: (p) => seen.push(p), onBeat: (take) => beats.push(take()),
    quietMs: () => LIMIT,
    ...over,
  }).then((p) => { out = p; return p })
  const of = (kind: Kind, role = '') => calls.filter((c) => c.kind === kind && c.role === role)
  const agent = (role: string) => seen.at(-1)!.workers.find((w) => w.sub.role === role)!
  return { run, calls, seen, beats, abort, of, agent, result: () => out }
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a model that never answers', () => {
  it('held the round for good while nothing limited the wait (how it was, and still is without a limit)', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined), { quietMs: undefined })
    await pass(24 * 60 * MIN)
    expect(s.result()).toBeUndefined()
    expect(s.agent('b').state).toBe('working')
    expect(s.of('work', 'b')).toHaveLength(1)
    s.abort.abort()
    expect((await s.run).phase).toBe('stopped')
  })

  it('is called off at its limit, asked once more, and then given up: the round goes on without that agent', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined))
    await pass(LIMIT - 1)
    // The others are through, this one still waits for its first call.
    expect(s.agent('a').state).toBe('done')
    expect(s.agent('c').state).toBe('done')
    expect(s.agent('b').state).toBe('working')
    expect(s.of('work', 'b')).toHaveLength(1)
    expect(s.of('work', 'b')[0].signal.aborted).toBe(false)

    await pass(1)
    // Called off, and asked again: a second request is out.
    expect(s.of('work', 'b')[0].signal.aborted).toBe(true)
    expect(s.of('work', 'b')).toHaveLength(2)
    expect(s.agent('b').state).toBe('working')
    expect(s.result()).toBeUndefined()

    await pass(LIMIT)
    const out = await s.run
    expect(s.of('work', 'b')).toHaveLength(SWARM_TRIES)
    expect(s.of('work', 'b')[1].signal.aborted).toBe(true)
    expect(out.phase).toBe('done')
    expect(out.final).toBe('MERGED')
    const b = out.workers.find((w) => w.sub.role === 'b')!
    expect(b.state).toBe('failed')
    expect(b.error).toBe('asked twice and got no answer: the model sent nothing for 5 minutes')
    expect(b.endedAt! - b.startedAt!).toBe(2 * LIMIT)
    expect(renderSwarm(out)).toContain('- ✕ **b** (m) · 10m 00s · asked twice and got no answer: the model sent nothing for 5 minutes: part b')
    // The run itself was never stopped.
    expect(s.abort.signal.aborted).toBe(false)
  })

  it('answers the second call: the agent is done, and its record says that it took a second try', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' && c.nth === 1 ? hangs(c.signal) : undefined))
    await pass(LIMIT)
    const out = await s.run
    expect(out.phase).toBe('done')
    const b = out.workers.find((w) => w.sub.role === 'b')!
    expect(b).toMatchObject({ state: 'done', output: 'work b', again: true })
    expect(b.error).toBeUndefined()
    expect(renderSwarm(out)).toContain('- ● **b** (m) · 8/10 · 5m 00s · second try: part b')
    // Nobody else is marked.
    expect(out.workers.filter((w) => w.again).map((w) => w.sub.role)).toEqual(['b'])
    expect(renderSwarm(out)).toContain('- ● **a** (m) · 8/10 · 0s: part a')
  })

  it('does not hold the round either when its request cannot be called off', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? deaf() : undefined))
    await pass(2 * LIMIT)
    const out = await s.run
    expect(out.phase).toBe('done')
    expect(out.workers.find((w) => w.sub.role === 'b')).toMatchObject({ state: 'failed', error: 'asked twice and got no answer: the model sent nothing for 5 minutes' })
  })

  it('leaves no timer behind when the round is over', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined))
    await pass(2 * LIMIT)
    await s.run
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('what counts as a sign of life', () => {
  it('text that keeps arriving keeps the call open, however long the answer takes', async () => {
    const s = swarm(async (c) => {
      if (c.kind !== 'work' || c.role !== 'b') return undefined
      for (let i = 1; i <= 6; i++) {
        await wait(4 * MIN)
        c.watch?.onText?.(i * 100, false)
      }
      return 'a long answer'
    })
    await pass(24 * MIN)
    const out = await s.run
    expect(s.of('work', 'b')).toHaveLength(1)
    expect(s.of('work', 'b')[0].signal.aborted).toBe(false)
    expect(out.workers.find((w) => w.sub.role === 'b')).toMatchObject({ state: 'done', output: 'a long answer' })
    expect(out.workers.find((w) => w.sub.role === 'b')!.again).toBeUndefined()
  })

  it('reasoning counts as well: a model that thinks for long is not called off', async () => {
    const s = swarm(async (c) => {
      if (c.kind !== 'work' || c.role !== 'b') return undefined
      for (let i = 1; i <= 3; i++) {
        await wait(4 * MIN)
        c.watch?.onText?.(i * 50, true)
      }
      return 'thought through'
    })
    await pass(12 * MIN)
    const out = await s.run
    expect(s.of('work', 'b')).toHaveLength(1)
    expect(out.workers.find((w) => w.sub.role === 'b')!.output).toBe('thought through')
  })

  it('the limit runs from the last piece of text, not from the start of the call', async () => {
    const s = swarm(async (c) => {
      if (c.kind !== 'work' || c.role !== 'b' || c.nth > 1) return undefined
      await wait(4 * MIN)
      c.watch?.onText?.(12, false)
      return hangs(c.signal)
    })
    await pass(9 * MIN - 1)
    expect(s.of('work', 'b')).toHaveLength(1)
    expect(s.of('work', 'b')[0].signal.aborted).toBe(false)
    await pass(1)
    expect(s.of('work', 'b')[0].signal.aborted).toBe(true)
    expect(s.of('work', 'b')).toHaveLength(2)
    expect((await s.run).phase).toBe('done')
  })
})

describe('the state while a second call is open', () => {
  it('says that it is the second, and counts from nothing', async () => {
    const s = swarm(async (c) => {
      if (c.kind !== 'work' || c.role !== 'b') return undefined
      if (c.nth === 1) { c.watch?.onText?.(70, false); return hangs(c.signal) }
      return hangs(c.signal)
    })
    await pass(0)
    expect(s.agent('b').call).toEqual({ startedAt: 0, chars: 70, thinking: false, beatAt: 0 })
    await pass(LIMIT)
    expect(s.agent('b').call).toEqual({ startedAt: LIMIT, chars: 0, again: true })
    s.abort.abort()
    await s.run
  })

  it('text that still comes from the call that was called off counts for nothing', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? deaf() : undefined))
    await pass(LIMIT)
    const before = s.beats.length
    s.of('work', 'b')[0].watch?.onText?.(999, false)
    expect(s.beats).toHaveLength(before)
    await pass(LIMIT - 1)
    // It did not push the second call's limit back either.
    expect(s.result()).toBeUndefined()
    await pass(1)
    expect((await s.run).workers.find((w) => w.sub.role === 'b')!.state).toBe('failed')
  })
})

describe('which failures get a second call', () => {
  it('a line that dropped before a word came (the call says so itself), also where no limit is set', async () => {
    const s = swarm((c) => {
      if (c.kind === 'work' && c.role === 'b' && c.nth === 1) throw new SwarmSilence('the model went silent or the connection dropped')
      return undefined
    }, { quietMs: undefined })
    const out = await s.run
    expect(s.of('work', 'b')).toHaveLength(2)
    expect(out.workers.find((w) => w.sub.role === 'b')).toMatchObject({ state: 'done', output: 'work b', again: true })
  })

  it('twice dropped: the agent fails and says what happened', async () => {
    const s = swarm((c) => {
      if (c.kind === 'work' && c.role === 'b') throw new SwarmSilence('the model went silent or the connection dropped')
      return undefined
    })
    const out = await s.run
    expect(s.of('work', 'b')).toHaveLength(2)
    expect(out.workers.find((w) => w.sub.role === 'b')!.error).toBe('asked twice and got no answer: the model went silent or the connection dropped')
    expect(out.phase).toBe('done')
  })

  it('any other failure is an answer, and is not sent again', async () => {
    const s = swarm((c) => {
      if (c.kind === 'work' && c.role === 'b') throw new Error('the server said no')
      return undefined
    })
    const out = await s.run
    expect(s.of('work', 'b')).toHaveLength(1)
    expect(out.workers.find((w) => w.sub.role === 'b')).toMatchObject({ state: 'failed', error: 'the server said no' })
  })

  it('a second call that fails for another reason gives that reason', async () => {
    const s = swarm((c) => {
      if (c.kind !== 'work' || c.role !== 'b') return undefined
      if (c.nth === 1) return hangs(c.signal)
      throw new Error('the server said no')
    })
    await pass(LIMIT)
    const out = await s.run
    expect(out.workers.find((w) => w.sub.role === 'b')!.error).toBe('the server said no')
  })

  it('the planner, the checker and the merger get it too', async () => {
    const s = swarm((c) => (c.kind !== 'work' && c.nth === 1 ? hangs(c.signal) : undefined))
    // The plan, then the three checks at once, then the merge: three limits.
    await pass(3 * LIMIT)
    const out = await s.run
    expect(s.of('plan')).toHaveLength(2)
    expect(s.of('merge')).toHaveLength(2)
    for (const role of ['a', 'b', 'c']) expect(s.of('critic', role)).toHaveLength(2)
    expect(out.phase).toBe('done')
    expect(out.final).toBe('MERGED')
    expect(out.workers).toHaveLength(3)
    expect(out.workers.every((w) => w.verdict?.score === 8)).toBe(true)
    expect(out.notes).toEqual([])
    // Only an agent's own answer is marked as a second try, not its check.
    expect(out.workers.some((w) => w.again)).toBe(false)
  })

  it('a planner that is silent twice: one agent takes the goal, and the note says why', async () => {
    const s = swarm((c) => (c.kind === 'plan' ? hangs(c.signal) : undefined))
    await pass(2 * LIMIT)
    const out = await s.run
    expect(out.workers).toHaveLength(1)
    expect(out.notes).toEqual(['Planner failed (asked twice and got no answer: the model sent nothing for 5 minutes), one agent took the whole goal.'])
    expect(out.phase).toBe('done')
  })

  it('a merger that is silent twice: the best answer is shown, and the note says why', async () => {
    const s = swarm((c) => (c.kind === 'merge' ? hangs(c.signal) : undefined))
    await pass(2 * LIMIT)
    const out = await s.run
    expect(out.phase).toBe('done')
    expect(out.final).toBe('work a')
    expect(out.notes).toEqual(["Merging failed (asked twice and got no answer: the model sent nothing for 5 minutes), the best agent's answer is shown."])
  })
})

describe('Stop while a call waits', () => {
  it('ends the round at once, and nothing is sent again', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined))
    await pass(MIN)
    s.abort.abort()
    const out = await s.run
    expect(out.phase).toBe('stopped')
    expect(s.of('work', 'b')).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    await pass(10 * LIMIT)
    expect(s.of('work', 'b')).toHaveLength(1)
  })

  it('ends the round at once even when the request cannot be called off', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? deaf() : undefined))
    await pass(MIN)
    s.abort.abort()
    expect((await s.run).phase).toBe('stopped')
  })

  it('a round stopped during the second call is stopped, not failed', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined))
    await pass(LIMIT + MIN)
    expect(s.of('work', 'b')).toHaveLength(2)
    s.abort.abort()
    const out = await s.run
    expect(out.phase).toBe('stopped')
    expect(out.workers.find((w) => w.sub.role === 'b')!.state).toBe('working')
    expect(renderSwarm(out)).toContain('- ○ **b** (m) · not finished: part b')
  })
})

describe('a swarm with more than one model', () => {
  const two = { config: { models: ['lead', 'other'], agents: 3, mission: 'general' as const } }

  it('sends the second call to the next of its models, and the record says which one did not answer', async () => {
    // The agents rotate through the models: a and c have the lead, b the other one.
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' && c.model === 'other' ? hangs(c.signal) : undefined), two)
    await pass(LIMIT - 1)
    expect(s.agent('b')).toMatchObject({ model: 'other', state: 'working' })
    expect(s.agent('b').silent).toBeUndefined()
    await pass(1)
    const out = await s.run
    expect(s.of('work', 'b').map((c) => c.model)).toEqual(['other', 'lead'])
    const b = out.workers.find((w) => w.sub.role === 'b')!
    expect(b).toMatchObject({ state: 'done', model: 'lead', silent: 'other', again: true, output: 'work b' })
    expect(renderSwarm(out)).toContain('- ● **b** (lead) · 8/10 · 5m 00s · second try, other did not answer: part b')
    // The names are the chat's own where it gives them.
    expect(renderSwarm(out, (m) => m.toUpperCase())).toContain('- ● **b** (LEAD) · 8/10 · 5m 00s · second try, OTHER did not answer: part b')
  })

  it('while the second call is open the agent is shown with the model that is asked now', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined), two)
    await pass(LIMIT)
    expect(s.agent('b')).toMatchObject({ state: 'working', model: 'lead', silent: 'other', call: { startedAt: LIMIT, chars: 0, again: true } })
    s.abort.abort()
    await s.run
  })

  it('neither model answers: the agent fails and names both', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined), two)
    await pass(2 * LIMIT)
    const out = await s.run
    expect(out.workers.find((w) => w.sub.role === 'b')).toMatchObject({
      state: 'failed', model: 'lead', silent: 'other',
      error: 'asked other, then lead, and got no answer: the model sent nothing for 5 minutes',
    })
    expect(out.phase).toBe('done')
  })

  it('names the models the way the chat names them', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined), { ...two, name: (m) => `<${m}>` })
    await pass(2 * LIMIT)
    expect((await s.run).workers.find((w) => w.sub.role === 'b')!.error).toBe('asked <other>, then <lead>, and got no answer: the model sent nothing for 5 minutes')
  })

  it("the lead's own steps go to the second model as well when the lead says nothing", async () => {
    const s = swarm((c) => (c.model === 'lead' && c.kind !== 'work' ? hangs(c.signal) : undefined), two)
    // The plan, then the checks, then the merge: three limits.
    await pass(3 * LIMIT)
    const out = await s.run
    expect(s.of('plan').map((c) => c.model)).toEqual(['lead', 'other'])
    expect(s.of('critic', 'a').map((c) => c.model)).toEqual(['lead', 'other'])
    expect(s.of('merge').map((c) => c.model)).toEqual(['lead', 'other'])
    expect(out.phase).toBe('done')
    expect(out.final).toBe('MERGED')
    // An agent keeps its own model when only its check had to be asked for twice.
    expect(out.workers.map((w) => w.model)).toEqual(['lead', 'other', 'lead'])
    expect(out.workers.some((w) => w.silent || w.again)).toBe(false)
  })

  it('a swarm with one model asks that model again', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' && c.nth === 1 ? hangs(c.signal) : undefined))
    await pass(LIMIT)
    const out = await s.run
    expect(s.of('work', 'b').map((c) => c.model)).toEqual(['m', 'm'])
    expect(out.workers.find((w) => w.sub.role === 'b')!.silent).toBeUndefined()
  })
})

describe('the limit is the model\'s own', () => {
  it('a limit of 0 means the call may take as long as it likes, and no clock runs for it', async () => {
    const s = swarm((c) => (c.kind === 'work' && c.role === 'b' ? hangs(c.signal) : undefined), { quietMs: () => 0 })
    await pass(0)
    expect(vi.getTimerCount()).toBe(0)
    await pass(24 * 60 * MIN)
    expect(s.result()).toBeUndefined()
    expect(s.of('work', 'b')).toHaveLength(1)
    s.abort.abort()
    await s.run
  })

  it('each call runs on the limit of the model it goes to, the second call on the second model\'s', async () => {
    const asked: string[] = []
    const s = swarm((c) => (c.kind === 'work' ? hangs(c.signal) : undefined), {
      config: { models: ['lead', 'slow'], agents: 3, mission: 'general' },
      quietMs: (model) => { asked.push(model); return model === 'slow' ? 2 * LIMIT : LIMIT },
    })
    const sent = () => s.calls.filter((c) => c.kind === 'work').map((c) => `${c.role}/${c.model}/${c.nth}`).sort()
    await pass(LIMIT)
    // The lead's agents are called off and go to the slow model; the slow model's own agent still has time.
    expect(sent()).toEqual(['a/lead/1', 'a/slow/2', 'b/slow/1', 'c/lead/1', 'c/slow/2'])
    await pass(LIMIT)
    // Now the slow model's first call is over its limit and goes to the lead.
    expect(sent()).toEqual(['a/lead/1', 'a/slow/2', 'b/lead/2', 'b/slow/1', 'c/lead/1', 'c/slow/2'])
    expect(s.result()).toBeUndefined()
    await pass(LIMIT)
    // Three limits in: the second calls are over theirs, b's on the lead after one, a's and c's on the slow model after two.
    const out = await s.run
    expect(out.phase).toBe('failed')
    expect(out.workers.map((w) => w.error)).toEqual([
      'asked lead, then slow, and got no answer: the model sent nothing for 10 minutes',
      'asked slow, then lead, and got no answer: the model sent nothing for 5 minutes',
      'asked lead, then slow, and got no answer: the model sent nothing for 10 minutes',
    ])
    expect(new Set(asked)).toEqual(new Set(['lead', 'slow']))
  })
})
