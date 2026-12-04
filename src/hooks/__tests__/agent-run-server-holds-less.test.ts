/**
 * @vitest-environment jsdom
 *
 * Fork, 04.12.2026: the owner's Agent run on a model whose server was loaded
 * with 8,192 tokens ended on "request (8956 tokens) exceeds the available
 * context size (8192 tokens)". The step now goes out again, shortened to what
 * the server holds, and the run goes on. Harness copied from the 15.11 test.
 *
 * The case of 15.11.2026 (LU-Admin Wecker, web-1 metadata only, no chat
 * content): a desktop agent on direct/deepseek-v4.1-flash ran 70 minutes,
 * 535 requests, 524 of them ending in tool calls, 8 finished answers, about
 * 125k input per request (peak 298k), ~729k credits. LU Cloud cut two steps
 * for repeating (chat.loop_stopped), and the work went on after both.
 *
 * Driven through the real `useAgentChat().sendAgentMessage`, only the network
 * replaced. Every call honestly differs (another page each time), so the
 * near-copy detector has nothing to catch: what has to hold is the send cap,
 * the cost brake, the server's loop stop and /loop.
 *
 * Run: npx vitest run src/hooks/__tests__/the-15-11-agent-run-stops.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('../../api/cloud/supabase', () => ({ getAccessToken: async () => 'session-token-abc' }))
vi.mock('../../api/rag', () => ({
  retrieveContext: async () => ({ context: { chunks: [], query: '', documentIds: [] }, scoredChunks: [] }),
  generateEmbeddings: async () => [[0.1, 0.2]],
}))
vi.mock('../../lib/ttsBridge', () => ({ autoSpeak: () => {} }))
vi.mock('../../api/vram-handoff', () => ({ requestGenerationCancel: () => {} }))
vi.mock('../useMemory', () => ({
  useMemory: () => ({ extractAndSave: async () => {} }),
  extractMemoriesFromPair: async () => {},
}))

/** A long page every time, different each time: ~40k characters. */
const page = (url: string) => `${url}\n` + Array.from({ length: 500 }, (_, i) => `Line ${i} of ${url}: build log entry with a path and a number ${i * 7}.`).join('\n')

vi.mock('../../api/backend', async () => {
  const actual = await vi.importActual<typeof import('../../api/backend')>('../../api/backend')
  return {
    ...actual,
    backendCall: vi.fn(async (cmd: string, args?: unknown) => {
      if (cmd === 'web_fetch') {
        const url = (args as { url: string }).url
        return { url, status: 200, title: 'Log', text: page(url) }
      }
      return actual.backendCall(cmd as never, args as never)
    }),
  }
})

import { useAgentChat } from '../useAgentChat'
import { useChatStore } from '../../stores/chatStore'
import { useModelStore } from '../../stores/modelStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useProviderStore } from '../../stores/providerStore'
import { useAgentModeStore } from '../../stores/agentModeStore'
import { useAgentTaskStore } from '../../stores/agentTaskStore'
import { useAgentLoopStore } from '../../stores/agentLoopStore'
import { useGenerationStore } from '../../stores/generationStore'
import { useTodoStore } from '../../stores/todoStore'
import { useToolAuditStore } from '../../stores/toolAuditStore'
import { DEFAULT_SETTINGS } from '../../lib/constants'
import { __resetRunStopsForTests } from '../../lib/run-stop'
import { _resetCreditLedger } from '../../lib/agent-core/credit-ledger'
import { __resetHeldWindowsForTests, heldWindow } from '../../lib/agent-core/held-window'
import { toolRegistry, registerBuiltinTools } from '../../api/mcp'

const MODEL = 'lu-cloud::direct/deepseek-v4.1-flash'

let requests = 0
let sentChars: number[] = []
/** The server refuses every request whose messages are longer than this. */
let holds = 30_000

const sse = (chunks: unknown[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n', {
    status: 200, headers: { 'content-type': 'text/event-stream' },
  })

const toolCall = () => sse([
  { choices: [{ delta: { role: 'assistant', content: 'Reading the log.', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'web_fetch', arguments: JSON.stringify({ url: 'https://ci.example.org/nightly/1' }) } }] } }] },
  { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  { choices: [], usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 } },
])
const answer = () => sse([
  { choices: [{ delta: { role: 'assistant', content: 'The nightly build fails on a stale cache key.' } }] },
  { choices: [{ delta: {}, finish_reason: 'stop' }] },
  { choices: [], usage: { prompt_tokens: 7000, completion_tokens: 20, total_tokens: 7020 } },
])
const refusal = () => new Response(JSON.stringify({ error: { code: 400, message: 'request (14956 tokens) exceeds the available context size (8192 tokens), try increasing it', type: 'exceed_context_size_error', n_prompt_tokens: 14956, n_ctx: 8192 } }), {
  status: 400, headers: { 'content-type': 'application/json' },
})

beforeEach(() => {
  requests = 0
  sentChars = []
  holds = 30_000
  _resetCreditLedger()
  __resetHeldWindowsForTests()
  registerBuiltinTools(toolRegistry)
  __resetRunStopsForTests()
  useChatStore.setState({ conversations: [], activeConversationId: null })
  useAgentTaskStore.setState({ byConv: {} })
  useAgentLoopStore.setState({ loops: {} })
  useGenerationStore.setState({ generating: {}, aborters: {}, runs: {} })
  useAgentModeStore.setState({ agentModeActive: {}, workspaces: {}, workspaceSlugs: {} })
  useTodoStore.setState({ byConversation: {}, updatedAt: {} })
  useToolAuditStore.setState({ entries: {} })
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, appMode: 'cloud', cavemanMode: 'off', webStrictUrls: false } })
  useProviderStore.setState((s) => ({ providers: { ...s.providers, 'lu-cloud': { ...s.providers['lu-cloud'], enabled: true } } }))
  useModelStore.setState({ models: [{ name: MODEL } as never], activeModel: MODEL })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/chat/completions')) {
      requests++
      if (requests > 10) throw new Error('the run did not stop')
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: unknown[] }
      sentChars.push(JSON.stringify(body.messages ?? []).length)
      // The provider itself sends a refused request once more without some
      // optional fields; a server that holds less refuses that one too.
      if (sentChars.at(-1)! > holds) return refusal()
      if (requests === 1) return toolCall()
      return answer()
    }
    return new Response('<html><body>log</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

async function run() {
  const convId = useChatStore.getState().createConversation(MODEL, '')
  useChatStore.getState().setActiveConversation(convId)
  const { result } = renderHook(() => useAgentChat())
  await act(async () => {
    await result.current.sendAgentMessage('Find why the nightly build fails.', undefined, { curatedTools: ['web_fetch'], chatToolsMode: true })
  })
  const conv = useChatStore.getState().conversations.find((c) => c.id === convId)!
  const answerMsg = conv.messages.filter((m) => m.role === 'assistant').at(-1)!
  const notes = (answerMsg.agentBlocks ?? []).filter((b) => b.phase === 'reflection').map((b) => b.content)
  return { answerMsg, notes }
}

describe('a server that holds less than the app planned with', () => {
  it('the refused step goes out again, shorter, and the run ends with its answer', { timeout: 60_000 }, async () => {
    const { answerMsg, notes } = await run()
    // 1 the call; then the refused step and the provider's own tries without
    // optional fields, all the same size; then the step once more, shorter.
    const refused = sentChars.slice(1, -1)
    expect(refused.length).toBeGreaterThan(0)
    expect(refused.every((n) => n > holds)).toBe(true)
    expect(sentChars.at(-1)!).toBeLessThanOrEqual(holds)
    expect(notes.some((n) => /^↻ Context full \(the model holds 8192 tokens\)/.test(n))).toBe(true)
    expect(answerMsg.content).toContain('stale cache key')
    // Every later step of this model is built for that window.
    expect(heldWindow(MODEL, 32_000)).toBe(8192)
  })

  it('a step it cannot shorten still ends the run with the refusal', { timeout: 60_000 }, async () => {
    holds = 100
    const { answerMsg } = await run()
    // The first request is small already: nothing to shorten, so it is not
    // sent again by the run (only the provider's own tries, same size).
    expect(new Set(sentChars).size).toBe(1)
    expect(answerMsg.content).not.toContain('stale cache key')
  })
})
