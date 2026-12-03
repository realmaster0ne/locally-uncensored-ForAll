/**
 * Fork, 2026-12-03: what a running swarm writes into its reply, and when.
 *
 * The real runSwarm and the real frameFlush, with the animation frames in the
 * test's hand: a frame fires when the test says so, the way a window that is
 * hidden fires none at all.
 *
 * Before swarm-bubble.ts the reply ran one state change behind (frameFlush
 * drops a write while a frame is pending, and each write carried its own copy
 * of the run), and it never got the run's last state: the frame that carried
 * the merged answer was dropped by the close that followed it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { runSwarm, type SwarmComplete, type SwarmProgress } from '../swarm'
import { swarmBubble, SWARM_BEAT_MS } from '../swarm-bubble'

let queue: Map<number, FrameRequestCallback>
let next = 1
const runFrames = () => { const q = [...queue.values()]; queue.clear(); q.forEach((f) => f(0)) }
/** Let everything that is ready run: promise turns only, no timers. */
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

beforeEach(() => {
  queue = new Map()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { const id = next++; queue.set(id, cb); return id })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { queue.delete(id) })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** A model whose every answer waits for the test to let it go. */
function gatedModel() {
  const gates = new Map<string, () => void>()
  const open = async (name: string) => {
    const go = gates.get(name)
    if (!go) throw new Error(`no call is waiting at "${name}" (waiting: ${[...gates.keys()].join(', ') || 'none'})`)
    gates.delete(name)
    go()
    await settle()
  }
  const wait = (name: string, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    gates.set(name, resolve)
    signal.addEventListener('abort', () => reject(new Error('stopped')))
  })
  const complete: SwarmComplete = async (_model, system, _user, signal, watch) => {
    if (system.startsWith('You are the planner')) {
      await wait('plan', signal)
      return JSON.stringify({ subtasks: ['one', 'two', 'three'].map((role) => ({ role, goal: `part ${role}`, deliverable: 'd' })) })
    }
    if (system.startsWith("You are '")) {
      const role = /You are '(\w+)'/.exec(system)![1]
      watch?.onText?.(12, false)
      await wait(`work ${role}`, signal)
      if (role === 'bad') throw new Error('boom')
      return `answer of ${role}`
    }
    if (system.startsWith('You are a verification')) return '{"score": 8, "confident": [], "issues": []}'
    await wait('merge', signal)
    return 'THE MERGED ANSWER'
  }
  return { complete, open }
}

function start(model: ReturnType<typeof gatedModel>, signal = new AbortController().signal) {
  const texts: string[] = []
  const shown: (SwarmProgress | null)[] = []
  const bubble = swarmBubble({ write: (t) => texts.push(t), show: (p) => shown.push(p) })
  const run = (async () => {
    try {
      bubble.end(await runSwarm({
        goal: 'g', config: { models: ['m'], agents: 3, mission: 'general' }, fallbackModel: 'm',
        complete: model.complete, signal, concurrency: 2,
        onProgress: bubble.onProgress, onBeat: bubble.onBeat,
      }))
    } catch (err) {
      bubble.fail(err)
    }
  })()
  return { texts, shown, run, text: () => texts.at(-1) ?? '' }
}

describe('the reply of a running swarm shows the newest state', () => {
  it('two agents that began in the same turn are shown as working, not as waiting', async () => {
    const model = gatedModel()
    const reply = start(model)
    await settle()
    runFrames()
    expect(reply.text()).toContain('planning the split')

    // The plan arrives: the list goes out, and in the same turn the first two
    // agents begin. Three state changes before a single frame.
    await model.open('plan')
    runFrames()
    expect(reply.text()).toContain('0/3 agents finished')
    expect(reply.text()).toContain('- ◐ **one**')
    expect(reply.text()).toContain('- ◐ **two**')
    expect(reply.text()).toContain('- ○ **three**')

    // Agent one is through and agent three begins, again in one turn.
    await model.open('work one')
    runFrames()
    expect(reply.text()).toContain('1/3 agents finished')
    expect(reply.text()).toContain('- ● **one**')
    expect(reply.text()).toContain('- ◐ **three**')

    await model.open('work two')
    await model.open('work three')
    runFrames()
    // All through, and the merge has begun: the reply says the merge, not "3/3 agents finished".
    expect(reply.text()).toContain('merging the results')
    await model.open('merge')
    await reply.run
  })

  it('writes the text once per change, however many frames run', async () => {
    const model = gatedModel()
    const reply = start(model)
    await settle()
    runFrames()
    runFrames()
    const before = reply.texts.length
    // The plan arrives and two agents begin: three state changes, one text.
    await model.open('plan')
    runFrames()
    runFrames()
    expect(reply.texts.length).toBe(before + 1)
    await model.open('work one')
    await model.open('work two')
    await model.open('work three')
    await model.open('merge')
    await reply.run
  })
})

describe('the end of a run is written, whatever the frames do', () => {
  it('the merged answer lands although no frame ever ran (a hidden window)', async () => {
    const model = gatedModel()
    const reply = start(model)
    await settle()
    for (const g of ['plan', 'work one', 'work two', 'work three', 'merge']) await model.open(g)
    await reply.run
    expect(reply.text().startsWith('THE MERGED ANSWER')).toBe(true)
    expect(reply.text()).toContain('How the swarm split the work')
    // The frames come back when the window is shown: nothing lands on the answer.
    runFrames()
    expect(reply.text().startsWith('THE MERGED ANSWER')).toBe(true)
    expect(reply.texts.filter((t) => t.startsWith('THE MERGED ANSWER'))).toHaveLength(1)
  })

  it('a stopped run says "stopped", with the agents it left in the middle', async () => {
    const model = gatedModel()
    const abort = new AbortController()
    const reply = start(model, abort.signal)
    await settle()
    await model.open('plan')
    await model.open('work one')
    runFrames()
    abort.abort()
    await reply.run
    expect(reply.text()).toContain('**Swarm** · stopped')
    expect(reply.text()).toContain('- ● **one**')
    expect(reply.text()).toMatch(/- ○ \*\*two\*\* \(m\) · not finished/)
    runFrames()
    expect(reply.text()).toContain('**Swarm** · stopped')
  })

  it('a run that threw says why', () => {
    const texts: string[] = []
    const shown: (SwarmProgress | null)[] = []
    const bubble = swarmBubble({ write: (t) => texts.push(t), show: (p) => shown.push(p) })
    bubble.onProgress({ phase: 'planning', workers: [], final: '', notes: [] })
    bubble.fail(new Error('the model list is empty'))
    runFrames()
    expect(texts.at(-1)).toBe('🛰️ **Swarm** · failed: the model list is empty')
    expect(shown.at(-1)).toBeNull()
  })

  it('nothing is written or shown after the end', async () => {
    const model = gatedModel()
    const reply = start(model)
    await settle()
    for (const g of ['plan', 'work one', 'work two', 'work three', 'merge']) await model.open(g)
    await reply.run
    const texts = reply.texts.length
    const shown = reply.shown.length
    const bubble = swarmBubble({ write: (t) => reply.texts.push(t), show: (p) => reply.shown.push(p) })
    bubble.end({ phase: 'stopped', workers: [], final: '', notes: [] })
    bubble.onProgress({ phase: 'working', workers: [], final: '', notes: [] })
    bubble.onBeat(() => ({ phase: 'working', workers: [], final: '', notes: [] }))
    runFrames()
    // The one end() above wrote and showed once each; the calls after it did nothing.
    expect(reply.texts.length).toBe(texts + 1)
    expect(reply.shown.length).toBe(shown + 1)
  })
})

describe('the live view of a running swarm', () => {
  it('gets every state as it changes, and is taken away at the end', async () => {
    const model = gatedModel()
    const reply = start(model)
    await settle()
    expect(reply.shown.at(-1)?.phase).toBe('planning')
    expect(reply.shown.at(-1)?.call).toBeDefined()
    await model.open('plan')
    const working = reply.shown.at(-1)!
    expect(working.phase).toBe('working')
    expect(working.workers.map((w) => w.state)).toEqual(['working', 'working', 'waiting'])
    for (const g of ['work one', 'work two', 'work three', 'merge']) await model.open(g)
    await reply.run
    expect(reply.shown.at(-1)).toBeNull()
  })

  it('looks at the run once per beat interval while text streams, with the numbers as they are then', () => {
    vi.useFakeTimers()
    const shown: (SwarmProgress | null)[] = []
    const bubble = swarmBubble({ write: () => {}, show: (p) => shown.push(p) })
    let chars = 0
    const take = (): SwarmProgress => ({ phase: 'planning', workers: [], final: '', notes: [], call: { startedAt: 0, chars } })
    // Fifty pieces of text inside one interval.
    for (let i = 0; i < 50; i++) { chars += 10; bubble.onBeat(take) }
    expect(shown).toHaveLength(0)
    vi.advanceTimersByTime(SWARM_BEAT_MS)
    expect(shown).toHaveLength(1)
    expect(shown[0]?.call?.chars).toBe(500)
    // The next piece starts the next interval.
    chars += 10
    bubble.onBeat(take)
    vi.advanceTimersByTime(SWARM_BEAT_MS)
    expect(shown).toHaveLength(2)
    expect(shown[1]?.call?.chars).toBe(510)
  })

  it('a beat that is still waiting when the run ends shows nothing', () => {
    vi.useFakeTimers()
    const shown: (SwarmProgress | null)[] = []
    const bubble = swarmBubble({ write: () => {}, show: (p) => shown.push(p) })
    bubble.onBeat(() => ({ phase: 'merging', workers: [], final: '', notes: [] }))
    bubble.end({ phase: 'done', workers: [], final: 'ANSWER', notes: [] })
    vi.advanceTimersByTime(SWARM_BEAT_MS * 4)
    expect(shown).toEqual([null])
  })
})
