/**
 * Fork, 2026-12-03: what the live panel of a running swarm says.
 *
 * The owner's question was whether the agents still work or have quit. So a
 * light is lit only while text really arrives, a line that waits says what it
 * waits for, and a call that has gone quiet says for how long.
 */
import { describe, it, expect } from 'vitest'
import type { SwarmProgress, SwarmWorker } from '../swarm'
import { SWARM_LIT_MS, SWARM_QUIET_MS, swarmStatusWord, swarmView } from '../swarm-view'

const NOW = 1_000_000

const agent = (over: Partial<SwarmWorker> = {}): SwarmWorker => ({
  sub: { role: 'scout', goal: 'find the facts', deliverable: 'a list' },
  model: 'openai::kimi',
  state: 'waiting',
  output: '',
  ...over,
})

const run = (over: Partial<SwarmProgress> = {}): SwarmProgress => ({
  phase: 'working', workers: [], final: '', notes: [], startedAt: NOW - 60_000, ...over,
})

const lineOf = (w: Partial<SwarmWorker>, r: Partial<SwarmProgress> = {}) => swarmView(run({ ...r, workers: [agent(w)] }), NOW).agents[0]

describe('the line of one agent', () => {
  it('names the agent, its model as the chat names it, and its part', () => {
    const view = swarmView(run({ workers: [agent()] }), NOW, (m) => m.replace('openai::', ''))
    expect(view.agents[0]).toMatchObject({ role: 'scout', model: 'kimi', goal: 'find the facts' })
  })

  it('waits for its turn: no light, no clock', () => {
    expect(lineOf({ state: 'waiting' })).toMatchObject({ light: 'queued', words: 'Waiting for its turn' })
    expect(lineOf({ state: 'waiting' }).seconds).toBeUndefined()
  })

  it("its request is out and the model has not said a word: an unlit light, and the clock runs", () => {
    const line = lineOf({ state: 'working', startedAt: NOW - 41_000, call: { startedAt: NOW - 41_000, chars: 0 } })
    expect(line).toMatchObject({ light: 'open', words: "Waiting for the model's first word", seconds: 41 })
    expect(line.count).toBeUndefined()
  })

  it('a model that has not said a word says for how long too, counted from when its request went out', () => {
    // The agent searched the web first, so its own clock is older than its call.
    const at = (ago: number) => lineOf({ state: 'working', startedAt: NOW - 200_000, call: { startedAt: NOW - ago, chars: 0 } })
    expect(at(SWARM_QUIET_MS - 1).quiet).toBeUndefined()
    expect(at(SWARM_QUIET_MS)).toMatchObject({ light: 'open', words: "Waiting for the model's first word", quiet: 10 })
    expect(at(131_500).quiet).toBe(131)
    expect(at(131_500).count).toBeUndefined()
  })

  it('a second call for the same step says that it is the second try, before its first word and while it writes', () => {
    const waiting = lineOf({ state: 'working', startedAt: NOW - 312_000, call: { startedAt: NOW - 12_000, chars: 0, again: true } })
    expect(waiting).toMatchObject({ light: 'open', words: "Waiting for the model's first word", again: true, quiet: 12, seconds: 312 })
    const writing = lineOf({ state: 'working', startedAt: NOW - 330_000, call: { startedAt: NOW - 30_000, chars: 90, thinking: false, beatAt: NOW - 100, again: true } })
    expect(writing).toMatchObject({ light: 'live', words: 'Writing', count: '90 characters', again: true })
    // A first call says nothing of the kind.
    expect(lineOf({ state: 'working', startedAt: NOW - 5_000, call: { startedAt: NOW - 5_000, chars: 0 } }).again).toBeUndefined()
  })

  it('a second try that went to another model names the one that did not answer, as the chat names it', () => {
    const view = swarmView(run({ workers: [agent({ state: 'working', model: 'openai::glm', silent: 'openai::kimi', startedAt: NOW - 305_000, call: { startedAt: NOW - 5_000, chars: 0, again: true } })] }), NOW, (m) => m.replace('openai::', ''))
    expect(view.agents[0]).toMatchObject({ model: 'glm', silent: 'kimi', again: true })
    // An agent whose model answered names nobody.
    expect('silent' in lineOf({ state: 'working' })).toBe(false)
  })

  it('names that model only while the agent writes: its check is another call, and a second try there is not about it', () => {
    const checking = swarmView(run({ workers: [agent({ state: 'checking', model: 'openai::glm', silent: 'openai::kimi', again: true, output: 'the work', startedAt: NOW - 400_000, call: { startedAt: NOW - 5_000, chars: 0, again: true } })] }), NOW, (m) => m.replace('openai::', ''))
    expect(checking.agents[0]).toMatchObject({ model: 'glm', words: 'Answer written, being checked', again: true })
    expect('silent' in checking.agents[0]).toBe(false)
  })

  it('a check that had to be asked for twice says so while it is open', () => {
    const line = lineOf({ state: 'checking', startedAt: NOW - 400_000, output: 'x', call: { startedAt: NOW - 20_000, chars: 0, again: true } })
    expect(line).toMatchObject({ light: 'open', words: 'Answer written, being checked', again: true, quiet: 20 })
  })

  it('text arrived just now: the light is lit and the count stands beside the word', () => {
    const line = lineOf({ state: 'working', startedAt: NOW - 52_000, call: { startedAt: NOW - 52_000, chars: 1204, thinking: false, beatAt: NOW - 300 } })
    expect(line).toMatchObject({ light: 'live', words: 'Writing', count: '1,204 characters', seconds: 52 })
    expect(line.quiet).toBeUndefined()
  })

  it('only reasoning has come: it thinks', () => {
    expect(lineOf({ state: 'working', startedAt: NOW - 9_000, call: { startedAt: NOW - 9_000, chars: 1, thinking: true, beatAt: NOW } }))
      .toMatchObject({ light: 'live', words: 'Thinking', count: '1 character' })
  })

  it('the light goes out when no text has come for a few seconds', () => {
    const at = (ago: number) => lineOf({ state: 'working', startedAt: NOW - 90_000, call: { startedAt: NOW - 90_000, chars: 500, beatAt: NOW - ago } })
    expect(at(SWARM_LIT_MS - 1).light).toBe('live')
    expect(at(SWARM_LIT_MS).light).toBe('open')
    // Out, but not yet worth a sentence.
    expect(at(SWARM_LIT_MS).quiet).toBeUndefined()
    expect(at(SWARM_LIT_MS).words).toBe('Writing')
  })

  it('a call that has gone quiet says for how long', () => {
    const at = (ago: number) => lineOf({ state: 'working', startedAt: NOW - 90_000, call: { startedAt: NOW - 90_000, chars: 500, beatAt: NOW - ago } })
    expect(at(SWARM_QUIET_MS - 1).quiet).toBeUndefined()
    expect(at(SWARM_QUIET_MS)).toMatchObject({ light: 'open', quiet: 10, count: '500 characters' })
    expect(at(47_900).quiet).toBe(47)
  })

  it('a piece of text newer than the clock of the panel counts as just now', () => {
    const line = lineOf({ state: 'working', startedAt: NOW - 5_000, call: { startedAt: NOW - 5_000, chars: 80, beatAt: NOW + 700 } })
    expect(line).toMatchObject({ light: 'live', words: 'Writing' })
    expect(line.quiet).toBeUndefined()
  })

  it('searches the web before its own call', () => {
    expect(lineOf({ state: 'working', startedAt: NOW - 2_000, searching: true })).toMatchObject({ light: 'live', words: 'Searching the web', seconds: 2 })
  })

  it('its answer is written and is being checked: the count of the checker is not shown as its own', () => {
    const line = lineOf({ state: 'checking', startedAt: NOW - 70_000, output: 'x', call: { startedAt: NOW - 3_000, chars: 44, beatAt: NOW - 100 } })
    expect(line).toMatchObject({ light: 'live', words: 'Answer written, being checked', seconds: 70 })
    expect(line.count).toBeUndefined()
  })

  it('is done: its score, and how long it took, which no longer moves', () => {
    const done = { state: 'done' as const, startedAt: NOW - 200_000, endedAt: NOW - 96_000, verdict: { score: 8, confident: [], issues: [] } }
    expect(lineOf(done)).toMatchObject({ light: 'done', words: 'Done, scored 8 of 10', seconds: 104 })
    expect(swarmView(run({ workers: [agent(done)] }), NOW + 60_000).agents[0].seconds).toBe(104)
    expect(lineOf({ ...done, cut: 'length' }).words).toBe('Done, scored 8 of 10, cut at the length limit')
    // An answer that took a second call keeps that on its line.
    expect(lineOf({ ...done, again: true }).words).toBe('Done, scored 8 of 10, on the second try')
  })

  it('failed: the reason is on the line', () => {
    expect(lineOf({ state: 'failed', startedAt: NOW - 30_000, endedAt: NOW - 10_000, error: 'the server said no' }))
      .toMatchObject({ light: 'failed', words: 'Failed: the server said no', seconds: 20 })
    expect(lineOf({ state: 'failed' }).words).toBe('Failed: no reason was given')
  })

  it('nobody works in a run that is over', () => {
    expect(lineOf({ state: 'working', startedAt: NOW - 5_000, call: { startedAt: NOW - 5_000, chars: 9, beatAt: NOW } }, { phase: 'stopped' }))
      .toMatchObject({ light: 'stopped', words: 'Not finished' })
    expect(lineOf({ state: 'checking' }, { phase: 'stopped' }).words).toBe('Not finished')
    expect(lineOf({ state: 'waiting' }, { phase: 'stopped' })).toMatchObject({ light: 'stopped', words: 'Not started' })
    // What it finished stays finished.
    expect(lineOf({ state: 'done' }, { phase: 'stopped' }).light).toBe('done')
  })
})

describe('the head of the panel', () => {
  it('planning: waits for the first word, then counts what the planner writes', () => {
    const waiting = swarmView(run({ phase: 'planning', call: { startedAt: NOW - 8_000, chars: 0 } }), NOW)
    expect(waiting.head).toMatchObject({ light: 'open', words: "Planning the split. Waiting for the model's first word" })
    const writing = swarmView(run({ phase: 'planning', call: { startedAt: NOW - 8_000, chars: 312, beatAt: NOW - 50 } }), NOW)
    expect(writing.head).toMatchObject({ light: 'live', words: 'Planning the split', count: '312 characters' })
  })

  it('planning and merging: a planner or a merger that says nothing says for how long, and when it is asked a second time', () => {
    const silent = swarmView(run({ phase: 'planning', call: { startedAt: NOW - 95_000, chars: 0 } }), NOW)
    expect(silent.head).toMatchObject({ light: 'open', words: "Planning the split. Waiting for the model's first word", quiet: 95 })
    expect(silent.head.again).toBeUndefined()
    const again = swarmView(run({ phase: 'merging', workers: [agent({ state: 'done' })], call: { startedAt: NOW - 15_000, chars: 0, again: true } }), NOW)
    expect(again.head).toMatchObject({ light: 'open', words: "Merging the answers. Waiting for the model's first word", quiet: 15, again: true })
  })

  it('working: how many agents are through, lit while any agent gets text', () => {
    const workers = [
      agent({ state: 'done', startedAt: NOW - 50_000, endedAt: NOW - 20_000 }),
      agent({ state: 'failed', error: 'x' }),
      agent({ state: 'working', startedAt: NOW - 9_000, call: { startedAt: NOW - 9_000, chars: 70, beatAt: NOW - 200 } }),
      agent({ state: 'waiting' }),
    ]
    const view = swarmView(run({ workers }), NOW)
    // The one that failed is through, and is not counted as finished.
    expect(view.head).toMatchObject({ light: 'live', words: '1 of 4 agents finished, 1 failed' })
    expect(swarmView(run({ workers: workers.filter((w) => w.state !== 'failed') }), NOW).head.words).toBe('1 of 3 agents finished')
    // The same run a minute later, with nothing new: the head is unlit too.
    expect(swarmView(run({ workers }), NOW + 60_000).head.light).toBe('open')
  })

  it('merging: says so, and counts what the merger writes', () => {
    const view = swarmView(run({ phase: 'merging', workers: [agent({ state: 'done' })], call: { startedAt: NOW - 4_000, chars: 2048, beatAt: NOW - 20_000 } }), NOW)
    expect(view.head).toMatchObject({ light: 'open', words: 'Merging the answers', count: '2,048 characters', quiet: 20 })
  })

  it('the ends', () => {
    expect(swarmView(run({ phase: 'done' }), NOW).head).toEqual({ light: 'done', words: 'Finished' })
    expect(swarmView(run({ phase: 'failed' }), NOW).head).toEqual({ light: 'failed', words: 'Failed' })
    expect(swarmView(run({ phase: 'stopped' }), NOW).head).toEqual({ light: 'stopped', words: 'Stopped' })
  })

  it('carries the notes of the run', () => {
    expect(swarmView(run({ notes: ['Planner failed (x), one agent took the whole goal.'] }), NOW).notes).toEqual(['Planner failed (x), one agent took the whole goal.'])
  })
})

describe('the steps of a run that are through', () => {
  const steps = (r: Partial<SwarmProgress>) => { const v = swarmView(run(r), NOW); return [v.done, v.total] }

  it('nothing is known while the plan is being made', () => {
    expect(steps({ phase: 'planning' })).toEqual([0, 0])
  })

  it('the plan is one step, an agent is two (its work, its check), the merge is the last', () => {
    const three = (states: SwarmWorker['state'][]) => states.map((state) => agent({ state }))
    expect(steps({ workers: three(['waiting', 'waiting', 'waiting']) })).toEqual([1, 8])
    expect(steps({ workers: three(['working', 'working', 'waiting']) })).toEqual([1, 8])
    expect(steps({ workers: three(['checking', 'working', 'waiting']) })).toEqual([2, 8])
    expect(steps({ workers: three(['done', 'checking', 'working']) })).toEqual([4, 8])
    // A failed agent is through as well: nobody waits for it.
    expect(steps({ workers: three(['done', 'failed', 'done']) })).toEqual([7, 8])
    expect(steps({ phase: 'merging', workers: three(['done', 'done', 'done']) })).toEqual([7, 8])
    expect(steps({ phase: 'done', workers: three(['done', 'done', 'done']) })).toEqual([8, 8])
  })
})

describe('the word for the status line under the transcript', () => {
  it('names the phase while the run goes, and nothing once it is over', () => {
    expect(swarmStatusWord(run({ phase: 'planning' }))).toBe('Planning the split')
    expect(swarmStatusWord(run({ phase: 'working' }))).toBe('Agents at work')
    expect(swarmStatusWord(run({ phase: 'merging' }))).toBe('Merging the answers')
    for (const phase of ['done', 'failed', 'stopped'] as const) expect(swarmStatusWord(run({ phase }))).toBeNull()
  })
})
