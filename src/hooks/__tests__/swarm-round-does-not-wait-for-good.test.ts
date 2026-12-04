/**
 * @vitest-environment jsdom
 *
 * Fork, 2026-12-03. The owner: "it fell asleep way before that".
 *
 * Two kinds of waiting had no end in a Swarm round. A request sent straight
 * to a cloud address that never gets its first line back: `fetch` has no
 * limit of its own, and the stream reader's limit only starts with the
 * response. And a response that keeps sending keep-alive lines and no text:
 * the reader counts bytes (api/stream-idle.ts), so it is content for ever.
 * One such call held its agent, and the round, until Stop.
 *
 * Driven through the real `useChat()`, the real model call and the real
 * provider, with the network replaced. The only other thing replaced is the
 * LENGTH of the limit, so that five minutes do not have to pass: what is
 * asserted is that the round ends by itself, that the open request is called
 * off, and what the chat then holds.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('../../api/cloud/supabase', () => ({ getAccessToken: async () => 'session-token-abc' }))
vi.mock('../../lib/ttsBridge', () => ({ autoSpeak: () => {} }))
vi.mock('../../api/vram-handoff', () => ({ requestGenerationCancel: () => {} }))
vi.mock('../useMemory', () => ({
  useMemory: () => ({ extractAndSave: async () => {} }),
  extractMemoriesFromPair: async () => {},
}))
vi.mock('../../lib/run-lane-of-model', () => ({
  laneOf: () => 'cloud',
  currentLaneFacts: () => ({ openaiSlotIsLocal: true, ollamaBaseIsLocal: true }),
}))
/** Short enough for a test, long enough that an answer which comes at once is never taken for silence. */
const LIMIT_MS = 400
const limit = vi.hoisted(() => ({ of: (_model: string): number => 0 }))
vi.mock('../../api/swarm-run', async (original) => ({
  ...(await original<typeof import('../../api/swarm-run')>()),
  swarmQuietMs: (model: string) => limit.of(model),
}))

import { useChat } from '../useChat'
import { useChatStore } from '../../stores/chatStore'
import { useModelStore } from '../../stores/modelStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useProviderStore } from '../../stores/providerStore'
import { useGenerationStore } from '../../stores/generationStore'
import { useRunActivityStore } from '../../stores/runActivityStore'
import { useSwarmRunStore } from '../../stores/swarmRunStore'
import { __resetRunLanesForTests } from '../../lib/run-lanes'
import { DEFAULT_SETTINGS, BUILT_IN_PERSONAS } from '../../lib/constants'

const LEAD = 'openai::lead'
const SECOND = 'openai::second'

type Kind = 'plan' | 'work' | 'critic' | 'merge'
interface Call { kind: Kind; role: string; model: string; signal?: AbortSignal | null }
/** How a call answers: with this text, or not at all in one of the two ways that had no limit. */
type Reply = string | 'no first line' | 'keep-alives only'

let calls: Call[] = []
let answer: (call: Call) => Reply
/** Something a call waits for before its server does anything at all. */
let hold: (call: Call) => Promise<void> | undefined

const PLAN = JSON.stringify({ subtasks: [
  { role: 'scout', goal: 'find the facts', deliverable: 'a list' },
  { role: 'writer', goal: 'write the text', deliverable: 'a draft' },
  { role: 'checker', goal: 'check the numbers', deliverable: 'a table' },
] })

function kindOf(system: string): { kind: Kind; role: string } {
  if (system.startsWith('You are the planner')) return { kind: 'plan', role: '' }
  if (system.startsWith('You are a verification agent')) return { kind: 'critic', role: '' }
  if (system.startsWith('You are the final compiler')) return { kind: 'merge', role: '' }
  return { kind: 'work', role: /^You are '([^']+)'/.exec(system)?.[1] ?? '' }
}

const ANSWERS: Record<Kind, (c: Call) => string> = {
  plan: () => PLAN,
  work: (c) => `the work of ${c.role}`,
  critic: () => '{"score": 8, "confident": [], "issues": []}',
  merge: () => 'THE MERGED ANSWER',
}

const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' })

beforeEach(() => {
  calls = []
  answer = (c) => ANSWERS[c.kind](c)
  hold = () => undefined
  limit.of = () => LIMIT_MS
  __resetRunLanesForTests()
  useChatStore.setState({ conversations: [], activeConversationId: null })
  useGenerationStore.setState({ generating: {}, aborters: {}, runs: {} })
  useSwarmRunStore.setState({ runs: {} })
  useRunActivityStore.setState({ activity: {} })
  useModelStore.setState({ models: [], activeModel: LEAD })
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, appMode: 'local', cavemanMode: 'off' },
    personas: [...BUILT_IN_PERSONAS],
  })
  useProviderStore.setState((s) => ({
    providers: { ...s.providers, openai: { ...s.providers.openai, enabled: true } },
  }))
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (!String(input).includes('/chat/completions')) return new Response('{}', { status: 200 })
    const body = JSON.parse(String((init as RequestInit).body)) as { model: string; messages: { role: string; content: string }[] }
    const system = body.messages.find((m) => m.role === 'system')?.content ?? ''
    const signal = (init as RequestInit).signal
    const call: Call = { ...kindOf(system), model: body.model, signal }
    calls.push(call)
    await hold(call)
    const reply = answer(call)
    const enc = new TextEncoder()
    if (reply === 'no first line') {
      // The server took the request and says nothing: no status line, no headers. Only a call-off ends it.
      return new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(aborted()), { once: true })
      })
    }
    const stream = new ReadableStream({
      async start(c) {
        let gone = false
        signal?.addEventListener('abort', () => {
          gone = true
          try { c.error(aborted()) } catch { /* already closed */ }
        })
        if (reply === 'keep-alives only') {
          // A gateway that holds the line open with comment lines while nothing is generated.
          while (!gone) {
            c.enqueue(enc.encode(': keep-alive\n\n'))
            await new Promise((r) => setTimeout(r, 25))
          }
          return
        }
        c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`))
        c.enqueue(enc.encode('data: [DONE]\n\n'))
        c.close()
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  })
})
afterEach(() => vi.restoreAllMocks())

function openSwarm(models = [LEAD, SECOND]): string {
  const convId = useChatStore.getState().createConversation(LEAD, '')
  useChatStore.getState().setActiveConversation(convId)
  useChatStore.getState().setSwarm(convId, { models, agents: 3, mission: 'general' })
  return convId
}

const conv = (id: string) => useChatStore.getState().conversations.find((c) => c.id === id)!
const reply = (id: string) => conv(id).messages.filter((m) => m.role === 'assistant').at(-1)!
const liveRun = (id: string) => useSwarmRunStore.getState().runs[reply(id).id]
const checkerCalls = () => calls.filter((c) => c.kind === 'work' && c.role === 'checker')

async function send(): Promise<void> {
  const { result } = renderHook(() => useChat())
  await act(async () => { await result.current.sendMessage('go') })
}

describe.each<Reply>(['no first line', 'keep-alives only'])('a model that answers with %s', (silence) => {
  it('does not hold the round: its request is called off, the next model is asked, and the answer lands', async () => {
    const id = openSwarm()
    answer = (c) => (c.kind === 'work' && c.role === 'checker' && c.model === 'lead' ? silence : ANSWERS[c.kind](c))
    await send()

    const text = reply(id).content
    expect(text.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(checkerCalls().map((c) => c.model)).toEqual(['lead', 'second'])
    // The app closed the request nobody answered.
    expect(checkerCalls()[0].signal?.aborted).toBe(true)
    expect(checkerCalls()[1].signal?.aborted).toBe(false)
    expect(text).toMatch(/● \*\*checker\*\* \(second\) · 8\/10.* · second try, lead did not answer: check the numbers/)
    // Nothing of the run is left behind.
    expect(useSwarmRunStore.getState().runs).toEqual({})
    expect(useRunActivityStore.getState().activity[id]).toBeUndefined()
    expect(useGenerationStore.getState().generating[id]).toBeFalsy()
  })

  it('from every model: the agent fails with the reason and both names, and the others still merge', async () => {
    const id = openSwarm()
    answer = (c) => (c.kind === 'work' && c.role === 'checker' ? silence : ANSWERS[c.kind](c))
    await send()

    const text = reply(id).content
    expect(text.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(checkerCalls().map((c) => c.model)).toEqual(['lead', 'second'])
    expect(checkerCalls().every((c) => c.signal?.aborted)).toBe(true)
    expect(text).toMatch(/✕ \*\*checker\*\* \(second\).* · asked lead, then second, and got no answer: the model sent nothing for .*: check the numbers/)
    expect(text).toMatch(/● \*\*scout\*\*/)
    expect(text).toMatch(/● \*\*writer\*\*/)
  })
})

describe('while the second call is open', () => {
  it('the live panel is given the model that is asked now, the one that did not answer, and that it is a second try', async () => {
    const id = openSwarm()
    let open!: () => void
    const held = new Promise<void>((r) => { open = r })
    answer = (c) => (c.kind === 'work' && c.role === 'checker' && c.model === 'lead' ? 'no first line' : ANSWERS[c.kind](c))
    // The second model takes its time, so the state in between can be looked at. Nothing
    // limits it here: this is about what is shown, and a slow machine must not turn it red.
    hold = (c) => (c.kind === 'work' && c.role === 'checker' && c.model === 'second' ? held : undefined)
    limit.of = (model) => (model === SECOND ? 0 : LIMIT_MS)
    const { result } = renderHook(() => useChat())
    let sent!: Promise<unknown>
    await act(async () => { sent = result.current.sendMessage('go') })
    await vi.waitFor(() => {
      const checker = liveRun(id)?.workers.find((w) => w.sub.role === 'checker')
      expect(checker).toMatchObject({ state: 'working', model: SECOND, silent: LEAD })
      expect(checker?.call).toMatchObject({ chars: 0, again: true })
    }, { timeout: 3_000 })
    await act(async () => {
      open()
      await sent
    })
    expect(reply(id).content.startsWith('THE MERGED ANSWER')).toBe(true)
  })
})

describe('Stop while a model says nothing', () => {
  it('ends the round at once and closes the open request, and nothing is asked again', async () => {
    const id = openSwarm()
    answer = (c) => (c.kind === 'work' && c.role === 'checker' ? 'no first line' : ANSWERS[c.kind](c))
    const { result } = renderHook(() => useChat())
    let sent!: Promise<unknown>
    await act(async () => { sent = result.current.sendMessage('go') })
    await vi.waitFor(() => {
      expect(liveRun(id)?.workers.find((w) => w.sub.role === 'scout')?.state).toBe('done')
      expect(checkerCalls()).toHaveLength(1)
    })
    await act(async () => {
      useGenerationStore.getState().abortConversation(id)
      await sent
    })
    expect(reply(id).content).toContain('**Swarm** · stopped')
    expect(checkerCalls()).toHaveLength(1)
    expect(checkerCalls()[0].signal?.aborted).toBe(true)
    await new Promise((r) => setTimeout(r, LIMIT_MS + 100))
    expect(checkerCalls()).toHaveLength(1)
  })
})
