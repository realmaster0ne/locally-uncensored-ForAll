/**
 * The client for Craft Anything (fork addition, lib/plugins/craft-client.ts)
 * against the real program, where one is at hand. The stand-in of
 * craft-fake.ts says what LU expects of the server; this says the server
 * agrees. Skipped without the program.
 *
 * Run (the program runs in a scratch home, so the settings of a Craft
 * Anything installed on this computer are neither read nor changed):
 *   LU_TEST_CRAFT_CLI=/path/to/craft-anything-cli \
 *     npx vitest run src/lib/plugins/__tests__/craft-client-against-the-real-program.test.ts
 *
 * Last run against 0.6.1 for Linux x86-64.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { CraftBridge } from '../craft'
import { CraftClient } from '../craft-client'
import { CRAFT_HIDDEN_TOOLS, craftOffered, craftResultForModel } from '../craft-model'
import { CRAFT_ACCESS_LEVELS, CRAFT_TOOLS_BUDGET, craftToolSize, craftToolsFor, type CraftAccess } from '../craft-tools'

const CLI = process.env.LU_TEST_CRAFT_CLI ?? ''
const has = CLI !== '' && existsSync(CLI)

/** What commands/plugin_craft.rs (`mcp_args`) starts the server with. */
const ARGS: Record<CraftAccess, string[]> = {
  none: ['mcp'],
  websites: ['mcp', '--restricted', '--allow-web', '--allow-capture', '--allow-run'],
  everything: ['mcp', '--allow-run'],
}

interface NodeBridge extends CraftBridge {
  /** Every process still running. */
  live(): number
  /** End a run the way a crash does, without telling the client. */
  kill(run: number): void
  cleanup(): void
}

/** The Rust side in a few lines of Node: start the program, carry the lines. */
function nodeBridge(): NodeBridge {
  const home = mkdtempSync(join(tmpdir(), 'lu-craft-test-'))
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CACHE_HOME: join(home, '.cache'),
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    CRAFT_ANYTHING_MCP_MAX_RESPONSE_BYTES: '81920',
  }
  const runs = new Map<number, ChildProcessWithoutNullStreams>()
  const lineHandlers = new Set<(run: number, line: string) => void>()
  const exitHandlers = new Set<(run: number, code: number | null, stderr: string) => void>()
  let next = 1
  return {
    async status() {
      return { found: has, program: has ? CLI : null, running: runs.size > 0 }
    },
    async start(access) {
      const run = next++
      const child = spawn(CLI, ARGS[access], { env, cwd: home, stdio: ['pipe', 'pipe', 'pipe'] })
      runs.set(run, child)
      let stderr = ''
      child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-4000) })
      createInterface({ input: child.stdout }).on('line', (line) => { for (const h of [...lineHandlers]) h(run, line) })
      child.on('exit', (code) => {
        if (!runs.delete(run)) return
        for (const h of [...exitHandlers]) h(run, code, stderr)
      })
      return { run, program: CLI }
    },
    async send(run, line) {
      const child = runs.get(run)
      if (!child) throw new Error('Craft Anything is not running.')
      child.stdin.write(`${line}\n`)
    },
    async stop(run) {
      const child = runs.get(run)
      if (!child) return
      runs.delete(run)
      // The server ends when its input closes; the kill is for one that does not.
      child.stdin.end()
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); resolve() }, 3000)
        child.once('exit', () => { clearTimeout(timer); resolve() })
      })
    },
    async onLine(handler) {
      lineHandlers.add(handler)
      return () => { lineHandlers.delete(handler) }
    },
    async onExit(handler) {
      exitHandlers.add(handler)
      return () => { exitHandlers.delete(handler) }
    },
    live: () => runs.size,
    kill: (run) => { runs.get(run)?.kill('SIGKILL') },
    cleanup() {
      for (const child of runs.values()) child.kill('SIGKILL')
      runs.clear()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

describe('the arguments this test starts the server with', () => {
  it('are the ones the Rust side starts it with', () => {
    const rust = readFileSync(join(__dirname, '../../../../src-tauri/src/commands/plugin_craft.rs'), 'utf8')
    for (const level of CRAFT_ACCESS_LEVELS) {
      const args = ARGS[level].map((a) => `"${a}"`).join(', ')
      expect(rust, level).toContain(`"${level}" => Some(&[${args}])`)
    }
  })
})

describe.skipIf(!has)('the client against the real Craft Anything', () => {
  let bridge: NodeBridge | null = null
  const open = () => (bridge = nodeBridge())
  afterEach(() => { bridge?.cleanup(); bridge = null })

  it('shakes hands at every level and gets a tool list that fits a turn', async () => {
    for (const level of CRAFT_ACCESS_LEVELS) {
      const b = open()
      const client = new CraftClient(b, level)
      const tools = await client.connect()
      expect(client.version, level).toMatch(/^\d+\.\d+\.\d+/)
      expect(client.instructions.length, level).toBeGreaterThan(20)
      const names = tools.map((t) => t.name)
      for (const must of ['list_toolsets', 'enable_toolset', 'core_session_show']) expect(names, `${level}: ${must}`).toContain(must)
      const offered = craftOffered(tools, client.instructions)
      // What LU hides is on the server's list: the list hides something real.
      expect(names.filter((n) => CRAFT_HIDDEN_TOOLS.has(n)).length, level).toBeGreaterThan(0)
      expect(offered.some((t) => CRAFT_HIDDEN_TOOLS.has(t.name)), level).toBe(false)
      // The tools it starts with fit a turn whole.
      expect(offered.reduce((sum, t) => sum + craftToolSize(t), 0), level).toBeLessThanOrEqual(CRAFT_TOOLS_BUDGET)
      expect(craftToolsFor('use craft anything on this site', offered), level).toEqual(offered.map((t) => t.name))
      await client.disconnect()
      expect(b.live(), level).toBe(0)
      b.cleanup()
    }
    bridge = null
  }, 60_000)

  it('says whether it works in Clean room, in the words the row reads', async () => {
    const client = new CraftClient(open(), 'websites')
    await client.connect()
    const { text, isError } = await client.callTool('core_session_show', {})
    expect(isError).toBe(false)
    const result = (JSON.parse(text.split('\n', 1)[0]) as { result: { clean_room: unknown } }).result
    // A scratch home has Craft Anything's own default.
    expect(result.clean_room).toBe(true)
    await client.disconnect()
  }, 30_000)

  it('a toolset a model enabled is on the list before its call returns', async () => {
    const lists: string[][] = []
    const client = new CraftClient(open(), 'none', { onTools: (tools) => lists.push(tools.map((t) => t.name)) })
    const before = (await client.connect()).map((t) => t.name)
    expect(before).not.toContain('web_site_open')
    const got = await client.callTool('enable_toolset', { toolset: 'browser' })
    expect(got.isError).toBe(false)
    expect(lists.length).toBeGreaterThanOrEqual(1)
    expect(lists.at(-1)).toContain('web_site_open')
    expect(lists.at(-1)!.length).toBeGreaterThan(before.length)
    await client.disconnect()
  }, 30_000)

  it('at the level that runs nothing a site is not opened, and LU says who can change that', async () => {
    const client = new CraftClient(open(), 'none')
    await client.connect()
    await client.callTool('enable_toolset', { toolset: 'browser' })
    const { text } = await client.callTool('web_site_open', { url: 'https://example.com' })
    expect(text).toContain('consent_required')
    expect(craftResultForModel(text, 'none')).toMatch(/\[LU: Craft Anything is set to run nothing here\./)
    await client.disconnect()
  }, 30_000)

  it('a call that was stopped leaves the server answering the next one', async () => {
    const client = new CraftClient(open(), 'websites')
    await client.connect()
    const stop = new AbortController()
    const call = client.callTool('list_toolsets', {}, stop.signal).catch((e: Error) => e.name)
    stop.abort()
    expect(await call).toBe('AbortError')
    const next = await client.callTool('list_toolsets', {})
    expect(next.isError).toBe(false)
    expect(next.text.length).toBeGreaterThan(20)
    await client.disconnect()
  }, 30_000)

  it('a server that ends on its own is noticed, and a later call says where the switch is', async () => {
    const b = open()
    const exits: (number | null)[] = []
    const client = new CraftClient(b, 'websites', { onExit: (code) => exits.push(code) })
    await client.connect()
    const ended = new Promise<void>((resolve) => { void b.onExit(() => resolve()) })
    b.kill(1)
    await ended
    expect(exits.length).toBe(1)
    await expect(client.callTool('list_toolsets', {})).rejects.toThrow('Craft Anything is not running. Switch it on under Plugins.')
  }, 30_000)
})
