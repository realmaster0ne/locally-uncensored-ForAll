// @vitest-environment jsdom
/**
 * The live panel of a running swarm (fork addition, 2026-12-03). The owner:
 * "add something that shows there is progress when i engage swarm to show
 * they aren't idol because currently i cant tell if they quit or still
 * working".
 *
 * Each agent has a line with a light, what it does in words, how much it has
 * written and how long it has been at it. The light follows the text that
 * really arrives: it goes out by itself when nothing comes.
 *
 * Run: npx vitest run src/components/chat/__tests__/swarm-run-panel.test.tsx
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { SwarmRunPanel, SWARM_LIGHT_NAME } from '../SwarmRunPanel'
import { MessageBubble } from '../MessageBubble'
import { showSwarmRun, useSwarmRunStore } from '../../../stores/swarmRunStore'
import type { SwarmProgress, SwarmWorker } from '../../../lib/swarm/swarm'
import type { Message } from '../../../types/chat'

const NOW = Date.UTC(2026, 11, 3, 21, 0, 0)
const ID = 'reply-1'

const agent = (role: string, goal: string, over: Partial<SwarmWorker> = {}): SwarmWorker => ({
  sub: { role, goal, deliverable: 'd' }, model: 'openai::kimi-k2', state: 'waiting', output: '', ...over,
})

/** Four agents, one in each state a running swarm has. */
const working = (): SwarmProgress => ({
  phase: 'working', final: '', notes: [], startedAt: NOW - 120_000,
  workers: [
    agent('Scout', 'find the facts', { state: 'done', startedAt: NOW - 110_000, endedAt: NOW - 48_000, verdict: { score: 8, confident: [], issues: [] } }),
    agent('Writer', 'write the text', { state: 'working', startedAt: NOW - 52_000, call: { startedAt: NOW - 52_000, chars: 1204, thinking: false, beatAt: NOW - 200 } }),
    agent('Checker', 'check the numbers', { state: 'working', startedAt: NOW - 41_000, call: { startedAt: NOW - 41_000, chars: 0 } }),
    agent('Editor', 'tidy the wording'),
  ],
})

const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const rows = () => [...document.querySelectorAll('[data-testid="swarm-agent"]')] as HTMLElement[]
const wordsOf = (row: HTMLElement) => row.querySelector('[data-testid="swarm-agent-words"]')?.textContent

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(NOW)
  useSwarmRunStore.setState({ runs: {} })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the live panel of a running swarm', () => {
  it('is not there when no swarm runs into this reply', () => {
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(q('swarm-run-panel')).toBeNull()
    // A run into another reply is not this reply's panel.
    act(() => showSwarmRun('another-reply', working()))
    expect(q('swarm-run-panel')).toBeNull()
  })

  it('says how many agents are through, and gives every agent a line', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(q('swarm-run-panel')?.getAttribute('data-phase')).toBe('working')
    expect(q('swarm-run-head')?.textContent).toBe('1 of 4 agents finished')
    expect(rows().map((r) => r.getAttribute('data-light'))).toEqual(['done', 'live', 'open', 'queued'])
    expect(rows().map(wordsOf)).toEqual([
      'Done, scored 8 of 10',
      'Writing',
      "Waiting for the model's first word",
      'Waiting for its turn',
    ])
  })

  it('names each agent, its part and its model without the address of its backend', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    const writer = rows()[1]
    expect(writer.textContent).toContain('Writer: write the text')
    expect(writer.textContent).toContain('kimi-k2')
    expect(writer.textContent).not.toContain('openai::')
  })

  it('shows what a writing agent has written and how long each has been at it', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    const [scout, writer, checker, editor] = rows()
    expect(writer.textContent).toContain('1,204 characters')
    expect(writer.textContent).toContain('52s')
    expect(checker.textContent).toContain('41s')
    // What it took, not how long ago it was: 62 seconds.
    expect(scout.textContent).toContain('1m 02s')
    // Nobody counts the seconds of an agent that has not begun.
    expect(editor.querySelector('.lu-hud-num')).toBeNull()
  })

  it('every light has a name for a pointer and a screen reader', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    const names = rows().map((r) => r.querySelector('[role="img"]')?.getAttribute('aria-label'))
    expect(names).toEqual([SWARM_LIGHT_NAME.done, SWARM_LIGHT_NAME.live, SWARM_LIGHT_NAME.open, SWARM_LIGHT_NAME.queued])
    expect(SWARM_LIGHT_NAME).toEqual({
      queued: 'Waiting for its turn', live: 'Text is arriving', open: 'Waiting for the model',
      done: 'Done', failed: 'Failed', stopped: 'Stopped',
    })
  })

  it('a bar says how many steps of the run are through', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    const bar = q('swarm-run-bar')!
    // The plan and both steps of the scout, of ten: plan, four agents twice, merge.
    expect(bar.getAttribute('aria-valuenow')).toBe('3')
    expect(bar.getAttribute('aria-valuemax')).toBe('10')
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('30%')
  })
})

describe('the panel follows the time, not only the run', () => {
  it('the clocks run on without any news from the run', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(rows()[2].textContent).toContain('41s')
    act(() => { vi.advanceTimersByTime(3_000) })
    expect(rows()[2].textContent).toContain('44s')
    // A finished agent's time stands.
    expect(rows()[0].textContent).toContain('1m 02s')
  })

  it('the light of a writing agent goes out when nothing more arrives, and then the line says for how long', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    const writer = () => rows()[1]
    expect(writer().getAttribute('data-light')).toBe('live')
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(writer().getAttribute('data-light')).toBe('open')
    expect(writer().textContent).not.toContain('nothing new')
    act(() => { vi.advanceTimersByTime(20_000) })
    expect(writer().getAttribute('data-light')).toBe('open')
    expect(writer().textContent).toContain('nothing new for 25s')
    // The count stays: that much did arrive.
    expect(writer().textContent).toContain('1,204 characters')
  })

  it('an agent whose model has not said a word says for how long nothing has come', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    const checker = () => rows()[2]
    expect(wordsOf(checker())).toBe("Waiting for the model's first word")
    expect(checker().textContent).toContain('nothing new for 41s')
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(checker().textContent).toContain('nothing new for 1m 41s')
    expect(checker().getAttribute('data-light')).toBe('open')
  })

  it('a model that is asked a second time: the line says second try, and the silence counts anew', () => {
    const run = working()
    run.workers[2].call = { startedAt: NOW - 3_000, chars: 0, again: true }
    run.workers[2].startedAt = NOW - 303_000
    showSwarmRun(ID, run)
    render(createElement(SwarmRunPanel, { messageId: ID }))
    const checker = () => rows()[2]
    expect(wordsOf(checker())).toBe("Waiting for the model's first word")
    expect(checker().textContent).toContain('second try')
    expect(checker().textContent).not.toContain('nothing new')
    // Its own clock runs on: that is how long the agent has been at it in all.
    expect(checker().textContent).toContain('5m 03s')
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(checker().textContent).toContain('nothing new for 13s')
    // No other line says it.
    expect(rows().filter((r) => r.textContent?.includes('second try'))).toHaveLength(1)
  })

  it('a second try that went to another model shows that model, and says which one did not answer', () => {
    const run = working()
    run.workers[2] = agent('Checker', 'check the numbers', { state: 'working', model: 'openai::glm-5', silent: 'openai::kimi-k2', startedAt: NOW - 303_000, call: { startedAt: NOW - 3_000, chars: 0, again: true } })
    showSwarmRun(ID, run)
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(rows()[2].textContent).toContain('glm-5')
    expect(rows()[2].textContent).toContain('second try, kimi-k2 did not answer')
    expect(rows()[2].textContent).not.toContain('openai::')
  })

  it('new text lights it again', () => {
    showSwarmRun(ID, working())
    render(createElement(SwarmRunPanel, { messageId: ID }))
    act(() => { vi.advanceTimersByTime(25_000) })
    expect(rows()[1].getAttribute('data-light')).toBe('open')
    const next = working()
    next.workers[1].call = { startedAt: NOW - 52_000, chars: 1310, thinking: false, beatAt: Date.now() }
    act(() => showSwarmRun(ID, next))
    expect(rows()[1].getAttribute('data-light')).toBe('live')
    expect(rows()[1].textContent).toContain('1,310 characters')
    expect(rows()[1].textContent).not.toContain('nothing new')
  })
})

describe('the other phases', () => {
  it('planning: no agents are known, the head says what the planner does', () => {
    showSwarmRun(ID, { phase: 'planning', workers: [], final: '', notes: [], startedAt: NOW - 6_000, call: { startedAt: NOW - 6_000, chars: 0 } })
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(q('swarm-run-head')?.textContent).toBe("Planning the split. Waiting for the model's first word")
    expect(rows()).toHaveLength(0)
    expect(q('swarm-run-bar')?.getAttribute('aria-valuenow')).toBe('0')
  })

  it('planning: a planner that is asked a second time says so in the head', () => {
    showSwarmRun(ID, { phase: 'planning', workers: [], final: '', notes: [], startedAt: NOW - 320_000, call: { startedAt: NOW - 20_000, chars: 0, again: true } })
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(q('swarm-run-head')?.textContent).toBe("Planning the split. Waiting for the model's first word")
    expect(q('swarm-run-panel')?.textContent).toContain('second try')
    expect(q('swarm-run-panel')?.textContent).toContain('nothing new for 20s')
  })

  it('merging: every agent is through, the head counts what the merger writes', () => {
    const run = working()
    run.phase = 'merging'
    run.workers = run.workers.map((w) => ({ ...w, state: 'done', call: undefined, startedAt: NOW - 90_000, endedAt: NOW - 30_000 }))
    run.call = { startedAt: NOW - 9_000, chars: 2048, thinking: false, beatAt: NOW - 100 }
    showSwarmRun(ID, run)
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(q('swarm-run-head')?.textContent).toBe('Merging the answers')
    expect(q('swarm-run-panel')?.textContent).toContain('2,048 characters')
    expect(q('swarm-run-bar')?.getAttribute('aria-valuenow')).toBe('9')
  })

  it('a failed agent says why, and a note of the run stands under the list', () => {
    const run = working()
    run.workers[2] = agent('Checker', 'check the numbers', { state: 'failed', startedAt: NOW - 601_000, endedAt: NOW - 1_000, error: 'asked twice and got no answer: the model sent nothing for 5 minutes' })
    run.notes = ['The planner did not answer with a plan that could be read, so one agent took the whole goal.']
    showSwarmRun(ID, run)
    render(createElement(SwarmRunPanel, { messageId: ID }))
    expect(rows()[2].getAttribute('data-light')).toBe('failed')
    expect(wordsOf(rows()[2])).toBe('Failed: asked twice and got no answer: the model sent nothing for 5 minutes')
    expect(rows()[2].textContent).toContain('10m 00s')
    expect(q('swarm-run-panel')?.textContent).toContain('The planner did not answer with a plan that could be read')
  })
})

describe('in the reply', () => {
  const reply = (content: string): Message => ({ id: ID, role: 'assistant', content, timestamp: 1 }) as Message
  const bubble = (content: string) => render(createElement(MessageBubble, { message: reply(content), isStreaming: true, isLast: true }))

  it('the panel stands where the text will be while the swarm runs', () => {
    showSwarmRun(ID, working())
    const { container } = bubble('🛰️ **Swarm** · 1/4 agents finished\n\n- ● **Scout** (kimi-k2) · 8/10: find the facts')
    expect(q('swarm-run-panel')).not.toBeNull()
    // The same list twice, once as text and once live, would be one too many.
    expect(container.querySelector('.markdown-content')).toBeNull()
  })

  it('the text takes its place when the run is over', () => {
    showSwarmRun(ID, working())
    const { container, rerender } = bubble('🛰️ **Swarm** · 1/4 agents finished')
    act(() => showSwarmRun(ID, null))
    rerender(createElement(MessageBubble, { message: reply('THE MERGED ANSWER'), isStreaming: false, isLast: true }))
    expect(q('swarm-run-panel')).toBeNull()
    expect(container.querySelector('.markdown-content')?.textContent).toContain('THE MERGED ANSWER')
  })

  it('a reply no swarm runs into shows its text as ever', () => {
    const { container } = bubble('An ordinary answer.')
    expect(q('swarm-run-panel')).toBeNull()
    expect(container.querySelector('.markdown-content')?.textContent).toContain('An ordinary answer.')
  })
})
