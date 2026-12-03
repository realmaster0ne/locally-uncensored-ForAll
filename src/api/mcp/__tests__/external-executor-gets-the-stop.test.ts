/**
 * The run's Stop reaches the executor of an external MCP server (fork
 * addition). The agent loop already handed its AbortSignal to the registry,
 * and the registry to its built-in tools; an external executor got the name
 * and the arguments only. A client that waits minutes for one call
 * (lib/plugins/craft-client) needs the signal to tell its server that the
 * call is off. Executors that take the name and the arguments, or the
 * arguments alone, are called as before.
 *
 * Run: npx vitest run src/api/mcp/__tests__/external-executor-gets-the-stop.test.ts
 */
import { describe, it, expect, vi } from 'vitest'
import { ToolRegistry } from '../tool-registry'
import type { MCPToolDefinition, ToolArgs } from '../types'

const tool = (name: string): MCPToolDefinition => ({
  name, description: name, inputSchema: { type: 'object', properties: {}, required: [] }, category: 'mcp', source: 'external',
})

describe('an external executor and the run\'s Stop', () => {
  it('gets the signal as its third argument when the call belongs to a run', async () => {
    const registry = new ToolRegistry()
    const seen: unknown[][] = []
    registry.registerExternal('srv', [tool('capture')], async (name: string, args: ToolArgs, signal?: AbortSignal) => {
      seen.push([name, args, signal])
      return 'ok'
    })
    const stop = new AbortController()
    expect(await registry.execute('capture', { url: 'x' }, 1, undefined, stop.signal)).toBe('ok')
    expect(seen).toEqual([['capture', { url: 'x' }, stop.signal]])
  })

  it('is called with two arguments, as before, when there is no signal', async () => {
    const registry = new ToolRegistry()
    const executor = vi.fn(async (_name: string, _args: ToolArgs) => 'ok')
    registry.registerExternal('srv', [tool('capture')], executor)
    await registry.execute('capture', { url: 'x' })
    expect(executor.mock.calls).toEqual([['capture', { url: 'x' }]])
  })

  it('an executor that takes the arguments alone still gets only those', async () => {
    const registry = new ToolRegistry()
    const legacy = vi.fn(async (_args: ToolArgs) => 'ok')
    registry.registerExternal('srv', [tool('capture')], legacy)
    await registry.execute('capture', { url: 'x' }, 1, undefined, new AbortController().signal)
    expect(legacy.mock.calls).toEqual([[{ url: 'x' }]])
  })

  it('a call that is stopped before it starts never reaches the executor', async () => {
    const registry = new ToolRegistry()
    const executor = vi.fn(async (_name: string, _args: ToolArgs) => 'ok')
    registry.registerExternal('srv', [tool('capture')], executor)
    const stop = new AbortController()
    stop.abort()
    expect(await registry.execute('capture', {}, 1, undefined, stop.signal)).toMatch(/cancelled by the user/)
    expect(executor).not.toHaveBeenCalled()
  })

  it('the secret floor stays in front of the executor, signal or not', async () => {
    const registry = new ToolRegistry()
    const executor = vi.fn(async (_name: string, _args: ToolArgs, _signal?: AbortSignal) => 'ok')
    registry.registerExternal('srv', [tool('read_any')], executor)
    const out = await registry.execute('read_any', { path: '~/.ssh/id_rsa' }, 1, undefined, new AbortController().signal)
    expect(executor).not.toHaveBeenCalled()
    expect(out).not.toBe('ok')
  })
})
