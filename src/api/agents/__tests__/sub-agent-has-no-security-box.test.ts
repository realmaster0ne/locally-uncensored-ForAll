/**
 * A sub-agent and the security box (fork addition).
 *
 * The box asks the person on cards drawn under the calls of the chat itself.
 * A sub-agent's calls have no row there, and site_open has no time cap, so a
 * card of a delegated call would wait for ever. A sub-agent inherits its
 * parent's run, so the tools cannot tell it apart: it is refused by name, as
 * for the settings tools. Its catalog does not carry the four, and a call
 * that names one all the same never reaches the tool.
 *
 * Run: npx vitest run src/api/agents/__tests__/sub-agent-has-no-security-box.test.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const chatWithTools = vi.fn()
const toolExecute = vi.fn(async () => 'tool output')

const DEF = (name: string) => ({
  name,
  description: name,
  inputSchema: { type: 'object', properties: {}, required: [] },
  category: 'web',
  source: 'builtin',
})
const CATALOG = ['web_fetch', 'site_open', 'site_read', 'site_scroll', 'site_follow_link'].map(DEF)

vi.mock('../../../stores/modelStore', () => ({
  useModelStore: { getState: () => ({ activeModel: 'ollama::qwen' }) },
}))

vi.mock('../../providers', () => ({
  getProviderForModel: (name: string) => ({
    provider: { chatWithTools },
    modelId: name.includes('::') ? name.split('::')[1] : name,
  }),
}))

vi.mock('../../mcp/tool-registry', () => ({
  toolRegistry: {
    getAll: () => CATALOG,
    resolveExecutable: (name: string) => CATALOG.find((t) => t.name === name),
    execute: (...args: unknown[]) => toolExecute(...(args as [])),
    getPermissionLevelWithOverrides: () => 'auto',
  },
}))

vi.mock('../../../stores/permissionStore', () => ({
  usePermissionStore: {
    getState: () => ({ getEffectivePermissions: () => ({}), perToolOverrides: {} }),
  },
}))

vi.mock('../../../stores/toolAuditStore', () => ({
  useToolAuditStore: { getState: () => ({ record: () => 'audit-1', complete: () => {} }) },
}))

import { SUB_AGENT_BUDGET, defaultSubAgentRunner, _setDepth } from '../sub-agent'
import { AgentBudget } from '../budget'
import type { AgentRunContext } from '../../agent-context'
import type { ChatMessage } from '../../providers/types'
import { SITE_BOX_NOT_FOR_SUB_AGENTS, SITE_TOOL_NAMES } from '../../../lib/sitebox/sitebox'
import { useSiteBoxStore } from '../../../stores/siteBoxStore'

/** The parent's run, as the chat with tools opens it: it draws the cards. */
const parentRun: AgentRunContext = {
  token: 'run-test', chatId: null, conversationId: 'conv-1', workspace: null,
  artifactMode: false, readOnlyShellTurn: false, mode: null, artifacts: [], settingsCard: true,
}

const runSub = () => defaultSubAgentRunner('read my orders', '', { budget: new AgentBudget({ ...SUB_AGENT_BUDGET }), run: parentRun })

const offeredOnTurn = (n: number): string[] =>
  (chatWithTools.mock.calls[n][2] as { function: { name: string } }[]).map((t) => t.function.name)
const lastMessageOfTurn = (n: number): string => {
  const msgs = chatWithTools.mock.calls[n][1] as ChatMessage[]
  return String(msgs[msgs.length - 1]?.content ?? '')
}

describe('a sub-agent has no security box', { timeout: 15_000 }, () => {
  beforeEach(() => {
    _setDepth(0)
    chatWithTools.mockReset()
    toolExecute.mockReset()
    toolExecute.mockResolvedValue('tool output')
    useSiteBoxStore.setState({ queue: [] })
  })

  it('its catalog carries none of the four, and the rest stays', async () => {
    chatWithTools.mockResolvedValueOnce({ content: 'done', toolCalls: [] })
    expect(await runSub()).toBe('done')
    const offered = offeredOnTurn(0)
    for (const n of SITE_TOOL_NAMES) expect(offered, n).not.toContain(n)
    expect(offered).toContain('web_fetch')
  })

  it('a call that names one is answered at once: no tool runs and no card waits', async () => {
    for (const name of SITE_TOOL_NAMES) {
      chatWithTools.mockReset()
      chatWithTools
        .mockResolvedValueOnce({
          content: '',
          toolCalls: [{ id: 'tc1', function: { name, arguments: { url: 'https://example.com/orders', link: 'L1' } } }],
        })
        .mockResolvedValueOnce({ content: 'done', toolCalls: [] })
      expect(await runSub(), name).toBe('done')
      expect(lastMessageOfTurn(1), name).toBe(SITE_BOX_NOT_FOR_SUB_AGENTS)
    }
    expect(toolExecute).not.toHaveBeenCalled()
    expect(useSiteBoxStore.getState().queue).toEqual([])
  })

  it('another tool of the same turn still runs', async () => {
    chatWithTools
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          { id: 'tc1', function: { name: 'site_open', arguments: { url: 'https://example.com/orders' } } },
          { id: 'tc2', function: { name: 'web_fetch', arguments: { url: 'https://example.com/' } } },
        ],
      })
      .mockResolvedValueOnce({ content: 'done', toolCalls: [] })
    expect(await runSub()).toBe('done')
    expect(toolExecute).toHaveBeenCalledOnce()
    expect((toolExecute.mock.calls[0] as unknown[])[0]).toBe('web_fetch')
  })

  it('the refusal says where the box does work', () => {
    expect(SITE_BOX_NOT_FOR_SUB_AGENTS).toMatch(/^Error: a sub-agent cannot use the security box\./)
    expect(SITE_BOX_NOT_FOR_SUB_AGENTS).toContain('only in the chat itself')
    expect(SITE_BOX_NOT_FOR_SUB_AGENTS).toContain('Nothing was opened.')
  })
})
