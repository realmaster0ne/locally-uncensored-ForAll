/**
 * The client for Craft Anything's MCP server (fork addition, lib/plugins/
 * craft-client.ts), against a stand-in for the Rust side that speaks what the
 * real server speaks (craft-fake.ts). The same client runs against the real
 * program in craft-client-against-the-real-program.test.ts.
 *
 * What the general MCP client has no need for and this one does: it tells a
 * notification and a request of the server's from an answer, it reads the
 * tool list again when the server says it changed (before the call that
 * changed it returns), and it waits minutes for one call, telling the server
 * when the wait is over or the run is stopped.
 *
 * Run: npx vitest run src/lib/plugins/__tests__/craft-client-speaks-to-the-server.test.ts
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { CraftClient, craftExitText } from '../craft-client'
import { CRAFT_SERVER_ID } from '../craft-tools'
import { FakeCraft, settle } from './craft-fake'

afterEach(() => vi.useRealTimers())

describe('a start', () => {
  it('shakes hands, says who it is, and returns the server\'s tools as the registry takes them', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    const tools = await client.connect()
    expect(fake.started).toEqual(['websites'])
    expect(client.program).toBe('/opt/craft/craft-anything-cli')
    expect(client.version).toBe('0.6.1')
    expect(client.instructions).toBe('Start with list_toolsets.')
    const hello = fake.requests('initialize')[0].params as { protocolVersion: string; clientInfo: { name: string } }
    expect(hello.protocolVersion).toBe('2024-11-05')
    expect(hello.clientInfo.name).toBe('locally-uncensored')
    // The server takes requests after this note and not before.
    const order = fake.sent.map((m) => m.method)
    expect(order.indexOf('notifications/initialized')).toBeGreaterThan(order.indexOf('initialize'))
    expect(order.indexOf('tools/list')).toBeGreaterThan(order.indexOf('notifications/initialized'))
    expect(tools.map((t) => t.name)).toEqual(['list_toolsets', 'enable_toolset', 'core_session_show', 'settings_set', 'web_site_open'])
    for (const t of tools) {
      expect(t.serverId).toBe(CRAFT_SERVER_ID)
      expect(t.category).toBe('mcp')
      expect(t.source).toBe('external')
    }
    await client.disconnect()
  })

  it('reads a tool list that comes in pages to its end', async () => {
    const fake = new FakeCraft()
    fake.pageSize = 2
    const client = new CraftClient(fake, 'none')
    const tools = await client.connect()
    expect(tools.length).toBe(5)
    expect(fake.listCalls).toBe(3)
    await client.disconnect()
  })

  it('keeps the lines the server wrote before the start had answered', async () => {
    const fake = new FakeCraft()
    const seen: number[] = []
    fake.earlyLines = [{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }]
    const client = new CraftClient(fake, 'websites', { onTools: (tools) => seen.push(tools.length) })
    await client.connect()
    await settle()
    // The early note made the client read the list once more.
    expect(seen).toEqual([5])
    await client.disconnect()
  })

  it('a start that fails stops what it started and says why', async () => {
    const fake = new FakeCraft()
    fake.startFails = 'Craft Anything is not installed on this computer.'
    const client = new CraftClient(fake, 'websites')
    await expect(client.connect()).rejects.toThrow('Craft Anything is not installed on this computer.')
    expect(fake.listeners).toBe(0)
  })

  it('a server that ends during the handshake fails the start with its own last words', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    const start = client.connect()
    await settle(2)
    fake.exit(2, 'error: unexpected argument --allow-web\n')
    await expect(start).rejects.toThrow('Craft Anything stopped (exit code 2). It said: error: unexpected argument --allow-web')
    expect(fake.listeners).toBe(0)
  })

  it('a handshake nobody answers ends after its wait, and the server is stopped', async () => {
    vi.useFakeTimers()
    const fake = new FakeCraft()
    fake.send = async (_run, line) => { fake.sent.push(JSON.parse(line) as Record<string, unknown>) }
    const client = new CraftClient(fake, 'websites', { requestWaitMs: 5_000 })
    const start = client.connect()
    const failed = expect(start).rejects.toThrow('Craft Anything did not answer initialize within 5 seconds.')
    await vi.advanceTimersByTimeAsync(5_001)
    await failed
    expect(fake.stopped).toEqual([1])
  })
})

describe('what the server writes', () => {
  it('a line that is no JSON, an answer nobody waits for and a line of another run are all let go', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    fake.emitRaw('warming up…')
    fake.emit({ jsonrpc: '2.0', id: 9999, result: {} })
    fake.emit({ jsonrpc: '2.0', id: 1, result: { tools: [] } }, 77)
    const { text } = await client.callTool('web_site_open', { url: 'https://example.com' })
    expect(JSON.parse(text)).toEqual({ result: { tool: 'web_site_open', args: { url: 'https://example.com' } } })
    await client.disconnect()
  })

  it('a ping of the server is answered, any other request of its is declined, neither is taken for an answer', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    fake.emit({ jsonrpc: '2.0', id: 'srv-1', method: 'ping' })
    fake.emit({ jsonrpc: '2.0', id: 'srv-2', method: 'sampling/createMessage', params: {} })
    await settle()
    expect(fake.sent).toContainEqual({ jsonrpc: '2.0', id: 'srv-1', result: {} })
    expect(fake.sent).toContainEqual({ jsonrpc: '2.0', id: 'srv-2', error: { code: -32601, message: 'LU does not answer sampling/createMessage.' } })
    await client.disconnect()
  })

  it('an error of the server fails the call with the server\'s words', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    fake.send = async (run, line) => {
      const message = JSON.parse(line) as { id?: number; method?: string }
      if (message.method === 'tools/call') fake.emit({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'Unknown tool: nope' } }, run)
    }
    await expect(client.callTool('nope', {})).rejects.toThrow('Unknown tool: nope')
    await client.disconnect()
  })

  it('a result the tool marked as its failure comes back as one, not as a thrown error', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    const got = await client.callTool('enable_toolset', { toolset: 'nowhere' })
    expect(got.isError).toBe(true)
    expect(got.text).toMatch(/no such toolset/)
    await client.disconnect()
  })
})

describe('a tool list that changes while the server runs', () => {
  it('a toolset a model enabled is there before the call that enabled it returns', async () => {
    const fake = new FakeCraft()
    const lists: string[][] = []
    const client = new CraftClient(fake, 'websites', { onTools: (tools) => lists.push(tools.map((t) => t.name)) })
    await client.connect()
    const got = await client.callTool('enable_toolset', { toolset: 'browser' })
    expect(got.isError).toBe(false)
    // Handed on before the call returned: the model's next step has them.
    expect(lists.length).toBeGreaterThanOrEqual(1)
    expect(lists.at(-1)).toContain('web_page_show')
    await client.disconnect()
  })

  it('the server\'s own note reads the list again, one read at a time', async () => {
    const fake = new FakeCraft()
    const lists: number[] = []
    const client = new CraftClient(fake, 'websites', { onTools: (tools) => lists.push(tools.length) })
    await client.connect()
    const before = fake.listCalls
    fake.tools.push({ name: 'core_note_add' })
    for (let i = 0; i < 5; i++) fake.emit({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    await settle(40)
    // Five notes at once: one read under way and one more at its end.
    expect(fake.listCalls - before).toBe(2)
    expect(lists.at(-1)).toBe(6)
    await client.disconnect()
  })

  it('an enable that failed reads nothing again', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    const before = fake.listCalls
    await client.callTool('enable_toolset', { toolset: 'nowhere' })
    expect(fake.listCalls).toBe(before)
    await client.disconnect()
  })
})

describe('a call that is called off', () => {
  it('waits eleven minutes, then tells the server and fails without the words that buy a second try', async () => {
    vi.useFakeTimers()
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    fake.onCall = () => undefined
    const call = client.callTool('web_site_capture', { url: 'https://example.com' })
    const failed = expect(call).rejects.toThrow('Craft Anything did not answer web_site_capture within 11 minutes, so LU called it off.')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(fake.notes('notifications/cancelled')).toEqual([])
    await vi.advanceTimersByTimeAsync(60_001)
    await failed
    const id = fake.requests('tools/call')[0].id
    expect(fake.notes('notifications/cancelled').map((n) => (n.params as { requestId: number }).requestId)).toEqual([id])
    // The registry tries a call again whose error has one of these in it.
    const message = await call.catch((e: Error) => e.message)
    expect(message).not.toMatch(/timed out|ECONNREFUSED|fetch failed/)
    await client.disconnect()
  })

  it('a call with its own limit waits that long and a minute', async () => {
    vi.useFakeTimers()
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'everything')
    await client.connect()
    fake.onCall = () => undefined
    const call = client.callTool('build_command_run', { command: 'cargo build', timeout_secs: 1800 })
    const failed = expect(call).rejects.toThrow('within 31 minutes')
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(fake.notes('notifications/cancelled')).toEqual([])
    await vi.advanceTimersByTimeAsync(60_001)
    await failed
    await client.disconnect()
  })

  it('the run\'s Stop ends the call at once, tells the server, and is an abort the registry does not try again', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    fake.onCall = () => undefined
    const stop = new AbortController()
    const call = client.callTool('web_site_capture', {}, stop.signal)
    await settle()
    stop.abort()
    const error = await call.catch((e: Error) => e)
    expect((error as Error).name).toBe('AbortError')
    expect(fake.notes('notifications/cancelled').length).toBe(1)
    await client.disconnect()
  })

  it('a Stop that came before the call never reaches the server', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    const stop = new AbortController()
    stop.abort()
    const error = await client.callTool('web_site_capture', {}, stop.signal).catch((e: Error) => e)
    expect((error as Error).name).toBe('AbortError')
    expect(fake.requests('tools/call')).toEqual([])
    await client.disconnect()
  })

  it('an answer that arrives after all is let go', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    fake.onCall = () => undefined
    const stop = new AbortController()
    const call = client.callTool('web_site_capture', {}, stop.signal).catch((e: Error) => e.name)
    await settle()
    stop.abort()
    expect(await call).toBe('AbortError')
    fake.emit({ jsonrpc: '2.0', id: fake.requests('tools/call')[0].id, result: { content: [{ type: 'text', text: 'late' }] } })
    fake.onCall = null
    const next = await client.callTool('core_session_show', {})
    expect(next.text).toMatch(/clean_room/)
    await client.disconnect()
  })
})

describe('the end of a server', () => {
  it('switching off stops the run this client started, and only that one', async () => {
    const fake = new FakeCraft()
    const first = new CraftClient(fake, 'websites')
    await first.connect()
    const second = new CraftClient(fake, 'everything')
    await second.connect()
    await first.disconnect()
    expect(fake.stopped).toEqual([1])
    expect(fake.run).toBe(2)
    await second.disconnect()
    expect(fake.stopped).toEqual([1, 2])
    expect(fake.listeners).toBe(0)
  })

  it('a call that waits when the switch goes off fails with that, and later calls say where the switch is', async () => {
    const fake = new FakeCraft()
    const client = new CraftClient(fake, 'websites')
    await client.connect()
    fake.onCall = () => undefined
    const call = client.callTool('web_site_capture', {}).catch((e: Error) => e.message)
    await settle()
    await client.disconnect()
    expect(await call).toBe('Craft Anything was switched off.')
    await expect(client.callTool('web_site_open', {})).rejects.toThrow('Craft Anything is not running. Switch it on under Plugins.')
  })

  it('a server that ends on its own fails what waits and says so once', async () => {
    const fake = new FakeCraft()
    const exits: [number | null, string][] = []
    const client = new CraftClient(fake, 'websites', { onExit: (code, stderr) => exits.push([code, stderr]) })
    await client.connect()
    fake.onCall = () => undefined
    const call = client.callTool('web_site_capture', {}).catch((e: Error) => e.message)
    await settle()
    fake.exit(101, 'thread main panicked\nat src/main.rs:1\n')
    expect(await call).toBe('Craft Anything stopped (exit code 101). It said: thread main panicked at src/main.rs:1')
    expect(exits).toEqual([[101, 'thread main panicked\nat src/main.rs:1\n']])
    expect(fake.listeners).toBe(0)
    // Switching off afterwards has nothing left to stop.
    await client.disconnect()
    expect(fake.stopped).toEqual([])
  })

  it('the row\'s sentence for it, with and without an exit code and last words', () => {
    expect(craftExitText(null, '')).toBe('Craft Anything stopped.')
    expect(craftExitText(1, '')).toBe('Craft Anything stopped (exit code 1).')
    expect(craftExitText(1, 'a\nb\nc\nd\n')).toBe('Craft Anything stopped (exit code 1). It said: b c d')
  })
})
