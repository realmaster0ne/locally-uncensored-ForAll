// The client for Craft Anything's MCP server (lib/plugins/craft.ts). Fork
// addition.
//
// Its own client and not api/mcp/external-client: that one starts a process
// through the shell plugin, and this server is started by the Rust process,
// which hands its lines over as events (commands/plugin_craft.rs). It also
// does three things the general client has no need for:
//
// - it tells a notification and a request of the server's from an answer,
//   because this server sends both (its tool list changes while it runs);
// - it reads the tool list again when the server says it changed, and before
//   the call that changed it returns, so a toolset a model enabled is there
//   in its next step;
// - it waits minutes for one call, and when the wait is over or the run is
//   stopped it tells the server, which then ends the work.

import type { MCPToolDefinition, ToolArgs } from '../../api/mcp/types'
import { parseJsonRpcResponse, toolResultText, toolsFromListResult } from '../../api/mcp/external-client'
import { APP_VERSION } from '../app-version'
import { log } from '../logger'
import { asString, errorText, isRecord, prop } from '../../types/json-guards'
import { CRAFT_PLUGIN, type CraftBridge } from './craft'
import { craftCallWaitMs, type CraftAccess } from './craft-tools'

/** The protocol revision LU's MCP clients speak (api/mcp/external-client). */
const PROTOCOL_VERSION = '2024-11-05'
/** How long the handshake and a tool list may take. The program is native
 *  and answers at once; a minute covers a first start behind a virus scan. */
export const CRAFT_REQUEST_WAIT_MS = 60_000
/** A tool list in more pages than this is no list LU reads to its end. */
const MAX_LIST_PAGES = 20
/** Lines kept while the run number is on its way back from the Rust side. */
const EARLY_MAX = 256

const NOT_RUNNING = 'Craft Anything is not running. Switch it on under Plugins.'
const SWITCHED_OFF = 'Craft Anything was switched off.'

export interface CraftCallResult {
  /** What the model reads (api/mcp/external-client toolResultText). */
  text: string
  /** The server marked the result as a failure of the tool. */
  isError: boolean
}

export interface CraftClientOptions {
  /** The server ended on its own, after a start that had succeeded. */
  onExit?: (code: number | null, stderr: string) => void
  /** The server's tool list changed while it ran. */
  onTools?: (tools: MCPToolDefinition[]) => void
  /** Instead of CRAFT_REQUEST_WAIT_MS. */
  requestWaitMs?: number
}

interface Pending {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  /** Takes the Stop listener off again. */
  release: () => void
}

/** What the row says when the server ended without being asked to. */
export function craftExitText(code: number | null, stderr: string): string {
  const said = stderr.trim().split(/\r?\n/).slice(-3).join(' ').trim()
  return `Craft Anything stopped${code === null ? '' : ` (exit code ${code})`}.${said ? ` It said: ${said}` : ''}`
}

/** The run's Stop reached a call. Named so the registry reads it as one
 *  (api/mcp/tool-registry: an abort is never tried again). */
function stopped(): Error {
  const error = new Error('Stopped before Craft Anything answered.')
  error.name = 'AbortError'
  return error
}

/**
 * The wait is over. Worded without the phrases the registry takes for a
 * passing fault and answers with a second try: this call ran for minutes, and
 * a second one would run for as long again.
 */
function noAnswer(method: string, params: unknown, waitMs: number): string {
  if (method !== 'tools/call') return `Craft Anything did not answer ${method} within ${Math.round(waitMs / 1000)} seconds.`
  const minutes = Math.max(1, Math.round(waitMs / 60_000))
  return `Craft Anything did not answer ${asString(prop(params, 'name')) ?? 'the call'} within ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, so LU called it off.`
}

export class CraftClient {
  /** The program that was started. */
  program = ''
  /** The server's version, from its handshake. */
  version: string | null = null
  /** The server's instructions for its client, from its handshake. */
  instructions = ''

  private run: number | null = null
  private early: [number, string][] = []
  private earlyExit: [number, number | null, string] | null = null
  private nextId = 0
  private pending = new Map<number, Pending>()
  private unlisten: (() => void)[] = []
  private closed = false
  private refreshing: Promise<void> | null = null
  private refreshAgain = false

  private readonly bridge: CraftBridge
  private readonly access: CraftAccess
  private readonly opts: CraftClientOptions

  constructor(bridge: CraftBridge, access: CraftAccess, opts: CraftClientOptions = {}) {
    this.bridge = bridge
    this.access = access
    this.opts = opts
  }

  /** Start the server, shake hands, and return its tools. On any failure the
   *  server is stopped again and the error says why. */
  async connect(): Promise<MCPToolDefinition[]> {
    try {
      // Listening first: the server's first line can be on its way before
      // the answer to the start is.
      this.unlisten.push(await this.bridge.onLine((run, line) => this.onLine(run, line)))
      this.unlisten.push(await this.bridge.onExit((run, code, stderr) => this.onExit(run, code, stderr)))
      const started = await this.bridge.start(this.access)
      this.run = started.run
      this.program = started.program
      if (this.closed) throw new Error(SWITCHED_OFF)
      const early = this.early
      this.early = []
      for (const [run, line] of early) this.onLine(run, line)
      if (this.earlyExit) this.onExit(...this.earlyExit)
      const wait = this.opts.requestWaitMs ?? CRAFT_REQUEST_WAIT_MS
      const hello = await this.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'locally-uncensored', version: APP_VERSION },
      }, wait)
      this.version = asString(prop(prop(hello, 'serverInfo'), 'version')) ?? null
      this.instructions = asString(prop(hello, 'instructions')) ?? ''
      await this.notify('notifications/initialized')
      return await this.listTools()
    } catch (err) {
      await this.disconnect()
      throw err instanceof Error ? err : new Error(errorText(err))
    }
  }

  /** The server's whole tool list, as the registry takes it. */
  async listTools(): Promise<MCPToolDefinition[]> {
    const wait = this.opts.requestWaitMs ?? CRAFT_REQUEST_WAIT_MS
    const tools: MCPToolDefinition[] = []
    let cursor: string | undefined
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}, wait)
      tools.push(...toolsFromListResult(result, { id: CRAFT_PLUGIN.serverId, name: CRAFT_PLUGIN.name }))
      cursor = asString(prop(result, 'nextCursor')) || undefined
      if (!cursor) break
    }
    return tools
  }

  /** One tool call. `signal` is the run's Stop. */
  async callTool(name: string, args: ToolArgs, signal?: AbortSignal): Promise<CraftCallResult> {
    const result = await this.request('tools/call', { name, arguments: args }, craftCallWaitMs(args), signal)
    const isError = prop(result, 'isError') === true
    // The new tools are there from the model's next step, not the one after.
    if (name === 'enable_toolset' && !isError) await this.refresh()
    return { text: toolResultText(result), isError }
  }

  /** Stop the server this client started, and no other. */
  async disconnect(): Promise<void> {
    this.closed = true
    this.failAll(SWITCHED_OFF)
    for (const off of this.unlisten.splice(0)) off()
    const run = this.run
    this.run = null
    if (run !== null) await this.bridge.stop(run).catch(() => {})
  }

  // ── Private ─────────────────────────────────────────────────

  private onLine(run: number, line: string): void {
    if (this.closed) return
    if (this.run === null) {
      if (this.early.length < EARLY_MAX) this.early.push([run, line])
      return
    }
    if (run !== this.run) return
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return // A line that is no JSON is no message.
    }
    if (!isRecord(message)) return
    const method = asString(message.method)
    if (method !== undefined) {
      if (typeof message.id === 'number' || typeof message.id === 'string') this.answer(message.id, method)
      else if (method === 'notifications/tools/list_changed') void this.refresh()
      return
    }
    const response = parseJsonRpcResponse(message)
    if (!response || response.id === undefined) return
    const entry = this.take(response.id)
    if (!entry) return
    if (response.error) entry.reject(new Error(response.error.message))
    else entry.resolve(response.result)
  }

  private onExit(run: number, code: number | null, stderr: string): void {
    if (this.closed) return
    if (this.run === null) {
      this.earlyExit = [run, code, stderr]
      return
    }
    if (run !== this.run) return
    this.closed = true
    this.run = null
    this.failAll(craftExitText(code, stderr))
    for (const off of this.unlisten.splice(0)) off()
    this.opts.onExit?.(code, stderr)
  }

  /** The server asked its client something. LU answers a ping and declines
   *  the rest, so the server is not left waiting. */
  private answer(id: number | string, method: string): void {
    const reply = method === 'ping'
      ? { jsonrpc: '2.0', id, result: {} }
      : { jsonrpc: '2.0', id, error: { code: -32601, message: `LU does not answer ${method}.` } }
    void this.write(JSON.stringify(reply)).catch(() => {})
  }

  /** Read the tool list again and hand it on. One at a time: a second ask
   *  while one is under way makes that one read once more at its end. */
  private refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true
      return this.refreshing
    }
    this.refreshing = (async () => {
      try {
        do {
          this.refreshAgain = false
          const tools = await this.listTools()
          if (this.closed) return
          this.opts.onTools?.(tools)
        } while (this.refreshAgain)
      } catch (err) {
        if (!this.closed) log.warn('[Craft Anything] its changed tool list could not be read', { err: errorText(err) })
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  private request(method: string, params: unknown, waitMs: number, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.closed || this.run === null) {
        reject(new Error(NOT_RUNNING))
        return
      }
      if (signal?.aborted) {
        reject(stopped())
        return
      }
      const id = ++this.nextId
      const giveUp = (error: Error, tellServer: boolean) => {
        if (!this.take(id)) return
        // The server ends the work of a call that was called off.
        if (tellServer && method === 'tools/call') {
          void this.notify('notifications/cancelled', { requestId: id, reason: error.message }).catch(() => {})
        }
        reject(error)
      }
      const onStop = () => giveUp(stopped(), true)
      signal?.addEventListener('abort', onStop, { once: true })
      this.pending.set(id, {
        resolve,
        reject,
        timer: setTimeout(() => giveUp(new Error(noAnswer(method, params, waitMs)), true), waitMs),
        release: () => signal?.removeEventListener('abort', onStop),
      })
      this.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
        .catch((err: unknown) => giveUp(new Error(errorText(err) || NOT_RUNNING), false))
    })
  }

  private notify(method: string, params?: unknown): Promise<void> {
    return this.write(JSON.stringify(params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params }))
  }

  private write(line: string): Promise<void> {
    const run = this.run
    if (run === null) return Promise.reject(new Error(NOT_RUNNING))
    return this.bridge.send(run, line)
  }

  /** Take a waiting request off the list, with its timer and Stop listener. */
  private take(id: number): Pending | undefined {
    const entry = this.pending.get(id)
    if (!entry) return undefined
    this.pending.delete(id)
    clearTimeout(entry.timer)
    entry.release()
    return entry
  }

  private failAll(reason: string): void {
    for (const id of [...this.pending.keys()]) this.take(id)?.reject(new Error(reason))
  }
}
