// A stand-in for the Rust side of Craft Anything and the server behind it
// (commands/plugin_craft.rs), for the tests of the client and the runtime.
// It speaks what the real server speaks: one JSON-RPC message per line, an
// answer for every request, and notifications of its own in between.

import type { CraftBridge, CraftStatus } from '../craft'
import type { CraftAccess } from '../craft-tools'

export interface FakeTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

/** What one `tools/call` gives back. `undefined`: the server never answers. */
export type FakeCallResult = { text: string; isError?: boolean } | undefined

export const FAKE_TOOLS: FakeTool[] = [
  { name: 'list_toolsets', description: 'List the toolsets.' },
  { name: 'enable_toolset', description: 'Enable one toolset.', inputSchema: { type: 'object', properties: { toolset: { type: 'string', enum: ['browser', 'projects', 'all'] } }, required: ['toolset'] } },
  { name: 'core_session_show', description: 'Show the session.' },
  { name: 'settings_set', description: 'Set a setting.' },
  { name: 'web_site_open', description: 'Open a website.' },
]

export class FakeCraft implements CraftBridge {
  found = true
  program = '/opt/craft/craft-anything-cli'
  version = '0.6.1'
  instructions = 'Start with list_toolsets.'
  tools: FakeTool[] = FAKE_TOOLS.map((t) => ({ ...t }))
  /** Tools a successful enable_toolset adds, by toolset. */
  toolsets: Record<string, FakeTool[]> = { browser: [{ name: 'web_page_show', description: 'Show a page.' }] }
  /** How many tools one page of tools/list holds; 0 is all in one. */
  pageSize = 0
  /** Whether the server works in Clean room, as core_session_show says it. */
  cleanRoom = true
  /** A start that fails with these words. */
  startFails: string | null = null
  /** Lines the server writes before the start command has answered. */
  earlyLines: unknown[] = []
  /** Answers one tools/call; the default covers what the real server does. */
  onCall: ((name: string, args: Record<string, unknown>) => FakeCallResult | Promise<FakeCallResult>) | null = null

  run: number | null = null
  started: CraftAccess[] = []
  stopped: number[] = []
  /** Every message LU wrote, parsed. */
  sent: Record<string, unknown>[] = []
  listCalls = 0
  private nextRun = 1
  private lineHandlers = new Set<(run: number, line: string) => void>()
  private exitHandlers = new Set<(run: number, code: number | null, stderr: string) => void>()

  async status(): Promise<CraftStatus> {
    return { found: this.found, program: this.found ? this.program : null, running: this.run !== null }
  }

  async start(access: CraftAccess): Promise<{ run: number; program: string }> {
    if (this.startFails) throw new Error(this.startFails)
    const run = this.nextRun++
    this.started.push(access)
    // The server's first lines can be under way before the start has answered.
    for (const message of this.earlyLines) this.write(run, message)
    this.run = run
    return { run, program: this.program }
  }

  async send(run: number, line: string): Promise<void> {
    if (run !== this.run) throw new Error('Craft Anything is not running.')
    const message = JSON.parse(line) as Record<string, unknown>
    this.sent.push(message)
    void this.handle(run, message)
  }

  async stop(run: number): Promise<void> {
    this.stopped.push(run)
    if (run === this.run) this.run = null
  }

  async onLine(handler: (run: number, line: string) => void): Promise<() => void> {
    this.lineHandlers.add(handler)
    return () => { this.lineHandlers.delete(handler) }
  }

  async onExit(handler: (run: number, code: number | null, stderr: string) => void): Promise<() => void> {
    this.exitHandlers.add(handler)
    return () => { this.exitHandlers.delete(handler) }
  }

  /** How many listeners are attached right now. */
  get listeners(): number {
    return this.lineHandlers.size + this.exitHandlers.size
  }

  /** The server writes one message. */
  emit(message: unknown, run: number | null = this.run): void {
    if (run !== null) this.write(run, message)
  }

  /** The server writes a line that is no JSON. */
  emitRaw(line: string): void {
    if (this.run !== null) for (const h of [...this.lineHandlers]) h(this.run, line)
  }

  /** The process ends on its own. */
  exit(code: number | null, stderr = ''): void {
    const run = this.run
    if (run === null) return
    this.run = null
    for (const h of [...this.exitHandlers]) h(run, code, stderr)
  }

  /** The requests LU wrote for one method. */
  requests(method: string): Record<string, unknown>[] {
    return this.sent.filter((m) => m.method === method && m.id !== undefined)
  }

  /** The notifications LU wrote for one method. */
  notes(method: string): Record<string, unknown>[] {
    return this.sent.filter((m) => m.method === method && m.id === undefined)
  }

  private write(run: number, message: unknown): void {
    const line = JSON.stringify(message)
    for (const h of [...this.lineHandlers]) h(run, line)
  }

  private async handle(run: number, message: Record<string, unknown>): Promise<void> {
    const id = message.id
    const method = message.method
    if (id === undefined || typeof method !== 'string') return
    const params = (message.params ?? {}) as Record<string, unknown>
    // One turn of the loop later, as an event from the Rust side arrives.
    await Promise.resolve()
    const reply = (result: unknown) => { if (this.run === run) this.write(run, { jsonrpc: '2.0', id, result }) }
    if (method === 'initialize') {
      reply({ protocolVersion: '2024-11-05', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'craft-anything', version: this.version }, instructions: this.instructions })
      return
    }
    if (method === 'tools/list') {
      this.listCalls++
      const all = this.tools.map((t) => ({ description: '', inputSchema: { type: 'object', properties: {} }, ...t }))
      if (this.pageSize <= 0) {
        reply({ tools: all })
        return
      }
      const from = Number(params.cursor ?? 0)
      const to = from + this.pageSize
      reply({ tools: all.slice(from, to), ...(to < all.length ? { nextCursor: String(to) } : {}) })
      return
    }
    if (method === 'tools/call') {
      const name = String(params.name)
      const args = (params.arguments ?? {}) as Record<string, unknown>
      const result = this.onCall ? await this.onCall(name, args) : this.defaultCall(run, name, args)
      if (result === undefined) return
      reply({ content: [{ type: 'text', text: result.text }], isError: result.isError === true })
      return
    }
    if (this.run === run) this.write(run, { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
  }

  private defaultCall(run: number, name: string, args: Record<string, unknown>): FakeCallResult {
    if (name === 'core_session_show') {
      return { text: JSON.stringify({ result: { analysis_mode: this.cleanRoom ? 'clean-room' : 'deep', clean_room: this.cleanRoom, server: { name: 'craft-anything', version: this.version } } }) }
    }
    if (name === 'enable_toolset') {
      const more = this.toolsets[String(args.toolset)]
      if (!more) return { text: JSON.stringify({ error: { code: 'bad_input', message: 'no such toolset' } }), isError: true }
      this.tools = [...this.tools, ...more]
      // The real server says so first, then answers the call.
      this.write(run, { jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
      return { text: JSON.stringify({ result: { enabled: [args.toolset], visible_tools: this.tools.length } }) }
    }
    return { text: JSON.stringify({ result: { tool: name, args } }) }
  }
}

/** Let everything that is queued run: the fake answers a turn of the loop later. */
export async function settle(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}
