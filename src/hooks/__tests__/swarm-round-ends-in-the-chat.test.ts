/**
 * @vitest-environment jsdom
 *
 * Fork, 2026-12-03. The owner: "i cant tell if they quit or still working".
 *
 * A Swarm round had never written its last state into the chat. The merged
 * answer, "stopped" and "failed" were each handed to an animation frame, and
 * the end of the run closed the frames in the same breath, which drops a
 * frame that is pending. The reply stood at "3/3 agents finished" for good,
 * with the run over and its answer gone. While the run went, the reply also
 * showed the first of every two state changes that came together, so agents
 * at work stood there as waiting.
 *
 * Driven through the real `useChat()` with only the network replaced: what is
 * asserted is what the chat holds, what the live panel is given while the run
 * goes, and that nothing of it is left when the run is over.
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
interface Call { kind: Kind; role: string; model: string }
/** One piece of an answer: text, or a wait that a test ends. */
type Piece = string | Promise<void>
/** `drop`: the stream closes without the end mark, the way a dropped connection does. */
interface Reply { pieces: Piece[]; status?: number; finish?: string; drop?: boolean }

let calls: Call[] = []
/** What each call answers. A test replaces what it needs. */
let answers: Record<Kind, (call: Call) => Reply>

const PLAN = JSON.stringify({ subtasks: [
  { role: 'scout', goal: 'find the facts', deliverable: 'a list' },
  { role: 'writer', goal: 'write the text', deliverable: 'a draft' },
  { role: 'checker', goal: 'check the numbers', deliverable: 'a table' },
] })

function gate(): { open: () => void; wait: Promise<void> } {
  let open!: () => void
  const wait = new Promise<void>((resolve) => { open = resolve })
  return { open, wait }
}

function kindOf(system: string): { kind: Kind; role: string } {
  if (system.startsWith('You are the planner')) return { kind: 'plan', role: '' }
  if (system.startsWith('You are a verification agent')) return { kind: 'critic', role: '' }
  if (system.startsWith('You are the final compiler')) return { kind: 'merge', role: '' }
  return { kind: 'work', role: /^You are '([^']+)'/.exec(system)?.[1] ?? '' }
}

beforeEach(() => {
  calls = []
  answers = {
    plan: () => ({ pieces: [PLAN] }),
    work: (c) => ({ pieces: [`the work of ${c.role}`] }),
    critic: () => ({ pieces: ['{"score": 8, "confident": [], "issues": []}'] }),
    merge: () => ({ pieces: ['THE MERGED ANSWER'] }),
  }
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
    const call: Call = { ...kindOf(system), model: body.model }
    calls.push(call)
    const reply = answers[call.kind](call)
    if (reply.status) return new Response('{"error":{"message":"the server said no"}}', { status: reply.status })
    const signal = (init as RequestInit).signal
    const enc = new TextEncoder()
    const stream = new ReadableStream({
      async start(c) {
        let gone = false
        signal?.addEventListener('abort', () => {
          gone = true
          try { c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })) } catch { /* already closed */ }
        })
        for (const piece of reply.pieces) {
          if (typeof piece !== 'string') { await piece; continue }
          if (gone) return
          c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`))
        }
        if (gone) return
        if (reply.drop) { c.close(); return }
        if (reply.finish) c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reply.finish }] })}\n\n`))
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

async function withChat<T>(fn: (chat: ReturnType<typeof useChat>) => Promise<T>): Promise<T> {
  const { result } = renderHook(() => useChat())
  let out!: T
  await act(async () => { out = await fn(result.current) })
  return out
}

describe('a Swarm round ends in the chat', () => {
  it('the merged answer is in the reply when the run is over', async () => {
    const id = openSwarm()
    await withChat((c) => c.sendMessage('go'))

    const text = reply(id).content
    expect(text.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(text).toContain('How the swarm split the work')
    // Every agent with its score: the list under the answer is the record of the run.
    for (const role of ['scout', 'writer', 'checker']) expect(text).toMatch(new RegExp(`● \\*\\*${role}\\*\\* \\(.*\\) · 8/10`))
    expect(text).not.toContain('agents finished')
    // One plan, three workers, three critics, one merge.
    expect(calls.map((c) => c.kind).sort()).toEqual(['critic', 'critic', 'critic', 'merge', 'plan', 'work', 'work', 'work'])
  })

  it('nothing of the run is left once it is over: no live panel, no status word, not generating', async () => {
    const id = openSwarm()
    await withChat((c) => c.sendMessage('go'))
    expect(useSwarmRunStore.getState().runs).toEqual({})
    expect(useRunActivityStore.getState().activity[id]).toBeUndefined()
    expect(useGenerationStore.getState().generating[id]).toBeFalsy()
  })

  it('a stopped round says that it stopped, and which agents it left unfinished', async () => {
    const id = openSwarm()
    const never = gate()
    // The scout answers, the other two write a little and then hang.
    answers.work = (c) => (c.role === 'scout' ? { pieces: ['the work of scout'] } : { pieces: ['half an ans', never.wait] })
    const { result } = renderHook(() => useChat())
    let sent!: Promise<unknown>
    await act(async () => { sent = result.current.sendMessage('go') })
    await vi.waitFor(() => {
      const run = liveRun(id)
      expect(run?.workers.find((w) => w.sub.role === 'scout')?.state).toBe('done')
      expect(run?.workers.find((w) => w.sub.role === 'writer')?.call?.chars).toBeGreaterThan(0)
    })
    await act(async () => {
      useGenerationStore.getState().abortConversation(id)
      await sent
    })

    const text = reply(id).content
    expect(text).toContain('**Swarm** · stopped')
    expect(text).toMatch(/● \*\*scout\*\*/)
    expect(text).toMatch(/○ \*\*writer\*\* \(.*\) · not finished/)
    expect(text).toMatch(/○ \*\*checker\*\* \(.*\) · not finished/)
    expect(useSwarmRunStore.getState().runs).toEqual({})
    expect(useRunActivityStore.getState().activity[id]).toBeUndefined()
  })

  it('a round in which every agent failed says so, with each reason', async () => {
    const id = openSwarm()
    answers.work = () => ({ pieces: [], status: 500 })
    await withChat((c) => c.sendMessage('go'))

    const text = reply(id).content
    expect(text).toContain('**Swarm** · failed')
    expect(text).toContain('Every agent failed, so there is nothing to merge.')
    expect(text.match(/✕ \*\*/g)).toHaveLength(3)
    expect(calls.some((c) => c.kind === 'merge')).toBe(false)
    expect(useSwarmRunStore.getState().runs).toEqual({})
  })
})

describe('while a Swarm round runs, it shows that it is alive', () => {
  it('agents at work are shown as working, with what each has written, and the status line names the phase', async () => {
    const id = openSwarm()
    const hold = gate()
    answers.work = (c) => ({ pieces: [`${c.role} has begun, `, hold.wait, `and ${c.role} is through`] })
    const { result } = renderHook(() => useChat())
    let sent!: Promise<unknown>
    await act(async () => { sent = result.current.sendMessage('go') })

    await vi.waitFor(() => {
      const run = liveRun(id)
      expect(run?.phase).toBe('working')
      // All three run at once on a cloud lane, and each one's text is counted.
      expect(run.workers.map((w) => w.state)).toEqual(['working', 'working', 'working'])
      for (const w of run.workers) {
        expect(w.call?.chars).toBe(`${w.sub.role} has begun, `.length)
        expect(w.call?.beatAt).toBeGreaterThanOrEqual(w.call!.startedAt)
        expect(w.startedAt).toBeGreaterThan(0)
      }
    })
    expect(useRunActivityStore.getState().activity[id]).toEqual({ label: 'Agents at work', kind: 'delegating' })

    await act(async () => {
      hold.open()
      await sent
    })
    expect(reply(id).content.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(useSwarmRunStore.getState().runs).toEqual({})
  })

  it('an answer cut at the length limit is kept and marked, in the agent list and under a cut merge', async () => {
    const id = openSwarm()
    answers.work = (c) => (c.role === 'writer' ? { pieces: ['a draft that ends in the mid'], finish: 'length' } : { pieces: [`the work of ${c.role}`] })
    answers.merge = () => ({ pieces: ['A MERGED ANSWER THAT ENDS IN THE MID'], finish: 'length' })
    await withChat((c) => c.sendMessage('go'))

    const text = reply(id).content
    expect(text.startsWith('A MERGED ANSWER THAT ENDS IN THE MID')).toBe(true)
    expect(text).toMatch(/● \*\*writer\*\* \(.*\) · 8\/10.* · cut at the length limit/)
    expect(text).toContain('> The merged answer was cut at the length limit.')
  })

  it('an agent whose model sends nothing is asked a second time, with the next model, and that answer counts', async () => {
    const id = openSwarm()
    // The checker's model closes the stream without a word and without its end mark. The other model answers.
    answers.work = (c) => (c.role === 'checker' && c.model === 'lead' ? { pieces: [], drop: true } : { pieces: [`the work of ${c.role}`] })
    await withChat((c) => c.sendMessage('go'))

    const text = reply(id).content
    expect(text.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(calls.filter((c) => c.kind === 'work' && c.role === 'checker').map((c) => c.model)).toEqual(['lead', 'second'])
    expect(text).toMatch(/● \*\*checker\*\* \(second\) · 8\/10.* · second try, lead did not answer: check the numbers/)
    // Nobody else was asked twice.
    expect(calls.filter((c) => c.kind === 'work')).toHaveLength(4)
    expect(text.match(/second try/g)).toHaveLength(1)
  })

  it('an agent that gets no answer from either model fails with the reason, and the others still merge', async () => {
    const id = openSwarm()
    answers.work = (c) => (c.role === 'checker' ? { pieces: [], drop: true } : { pieces: [`the work of ${c.role}`] })
    await withChat((c) => c.sendMessage('go'))

    const text = reply(id).content
    expect(text.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(calls.filter((c) => c.kind === 'work' && c.role === 'checker').map((c) => c.model)).toEqual(['lead', 'second'])
    expect(text).toMatch(/✕ \*\*checker\*\* \(second\).* · asked lead, then second, and got no answer: the model went silent or the connection dropped: check the numbers/)
    expect(text).toMatch(/● \*\*scout\*\*/)
    expect(text).toMatch(/● \*\*writer\*\*/)
  })

  it('a swarm with one model asks that model again', async () => {
    const id = openSwarm([LEAD])
    let asked = 0
    answers.work = (c) => (c.role === 'checker' && ++asked === 1 ? { pieces: [], drop: true } : { pieces: [`the work of ${c.role}`] })
    await withChat((c) => c.sendMessage('go'))

    const text = reply(id).content
    expect(text.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(calls.filter((c) => c.kind === 'work' && c.role === 'checker').map((c) => c.model)).toEqual(['lead', 'lead'])
    expect(text).toMatch(/● \*\*checker\*\* \(lead\) · 8\/10.* · second try: check the numbers/)
  })

  it('a planner that answers no plan is said, not hidden behind a single agent', async () => {
    const id = openSwarm()
    answers.plan = () => ({ pieces: ['I would rather talk about something else.'] })
    await withChat((c) => c.sendMessage('go'))

    const text = reply(id).content
    expect(text.startsWith('THE MERGED ANSWER')).toBe(true)
    expect(text).toContain('> The planner did not answer with a plan that could be read, so one agent took the whole goal.')
    expect(calls.filter((c) => c.kind === 'work')).toHaveLength(1)
  })
})
