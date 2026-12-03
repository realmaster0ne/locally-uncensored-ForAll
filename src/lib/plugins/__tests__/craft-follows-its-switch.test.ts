/**
 * Craft Anything running (fork addition, lib/plugins/craft-runtime.ts): its
 * switch starts and stops the server, the level beside it says what its tools
 * may run, and while it runs its tools are in the registry. Against the
 * stand-in of craft-fake.ts.
 *
 * Run: npx vitest run src/lib/plugins/__tests__/craft-follows-its-switch.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const guard = vi.fn<(args: unknown) => Promise<string | null>>(async () => null)
vi.mock('../rea', async (orig) => ({ ...(await orig<typeof import('../rea')>()), reaGuard: (args: unknown) => guard(args) }))

import { startCraft, stopCraft, syncCraftPlugin } from '../craft-runtime'
import { useCraftRuntime } from '../craft-state'
import { CRAFT_SERVER_ID, isCraftTool } from '../craft-tools'
import { CRAFT_LU_TARGET_REFUSAL } from '../craft-model'
import { toolRegistry } from '../../../api/mcp/tool-registry'
import { toolResultIsFailure } from '../../tool-result-failure'
import { FakeCraft, settle } from './craft-fake'

const craftTools = () => toolRegistry.getAll().filter((t) => t.serverId === CRAFT_SERVER_ID).map((t) => t.name)
const state = () => useCraftRuntime.getState()

beforeEach(() => { guard.mockReset(); guard.mockResolvedValue(null) })
afterEach(async () => { await stopCraft() })

describe('a start', () => {
  it('nothing starts where the program is not installed, and the row can say so', async () => {
    const fake = new FakeCraft()
    fake.found = false
    await startCraft('websites', fake)
    expect(state().phase).toBe('missing')
    expect(fake.started).toEqual([])
    expect(craftTools()).toEqual([])
  })

  it('outside the desktop app it says where it runs', async () => {
    await startCraft('websites')
    expect(state().phase).toBe('error')
    expect(state().error).toBe('Craft Anything runs in the desktop app.')
  })

  it('starts at the level, registers what a model is offered, and says what runs', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    await settle()
    expect(fake.started).toEqual(['websites'])
    expect(state()).toMatchObject({ phase: 'on', tools: 4, error: null, program: '/opt/craft/craft-anything-cli', version: '0.6.1', access: 'websites', cleanRoom: true })
    // settings_set is on the server's list and not in the registry.
    expect(craftTools()).toEqual(['list_toolsets', 'enable_toolset', 'core_session_show', 'web_site_open'])
    expect(isCraftTool('web_site_open')).toBe(true)
    expect(isCraftTool('settings_set')).toBe(false)
    const shown = toolRegistry.getAll().find((t) => t.name === 'web_site_open')
    expect(shown?.category).toBe('mcp')
    expect(shown?.serverName).toBe('Craft Anything')
    // The server's instructions ride along with the tool a turn starts from.
    expect(toolRegistry.getAll().find((t) => t.name === 'list_toolsets')?.description).toMatch(/How Craft Anything is used: Start with list_toolsets\./)
  })

  it('Deep mode, where the person set it in Craft Anything, shows as that', async () => {
    const fake = new FakeCraft()
    fake.cleanRoom = false
    await startCraft('everything', fake)
    await settle()
    expect(state().cleanRoom).toBe(false)
    expect(state().access).toBe('everything')
  })

  it('a start that fails says why in the row and leaves nothing registered', async () => {
    const fake = new FakeCraft()
    fake.startFails = 'Craft Anything did not start: access is denied.'
    await startCraft('websites', fake)
    expect(state().phase).toBe('error')
    expect(state().error).toBe('Craft Anything did not start: access is denied.')
    expect(craftTools()).toEqual([])
  })
})

describe('a call', () => {
  it('goes to the server and comes back as the model reads it', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    const out = await toolRegistry.execute('web_site_open', { url: 'https://example.com' })
    expect(JSON.parse(out)).toEqual({ result: { tool: 'web_site_open', args: { url: 'https://example.com' } } })
  })

  it('a call LU does not pass on never reaches the server', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    const before = fake.requests('tools/call').length
    const out = await toolRegistry.execute('enable_toolset', { toolset: 'all' })
    expect(out).toMatch(/one at a time in LU/)
    expect(fake.requests('tools/call').length).toBe(before)
  })

  it('LU itself is not a target, in Craft Anything\'s own sentence', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    guard.mockResolvedValue('REA is not pointed at LU.')
    const before = fake.requests('tools/call').length
    const out = await toolRegistry.execute('web_site_open', { url: 'https://lu-labs.ai' })
    expect(out).toBe(CRAFT_LU_TARGET_REFUSAL)
    expect(guard).toHaveBeenCalledWith({ url: 'https://lu-labs.ai' })
    expect(fake.requests('tools/call').length).toBe(before)
  })

  it('a refusal of Craft Anything\'s gets LU\'s word on who can lift it, at this level', async () => {
    const fake = new FakeCraft()
    await startCraft('none', fake)
    fake.onCall = () => ({ text: JSON.stringify({ error: { code: 'consent_required', details: { tool: 'web_site_open' } } }) })
    const out = await toolRegistry.execute('web_site_open', { url: 'https://example.com' })
    expect(out).toMatch(/\[LU: Craft Anything is set to run nothing here\./)
  })

  it('a call the server fails is not run a second time, whatever its words, and reads as a failure', async () => {
    const fake = new FakeCraft()
    await startCraft('everything', fake)
    fake.send = async (run, line) => {
      const message = JSON.parse(line) as Record<string, unknown>
      fake.sent.push(message)
      if (message.method === 'tools/call') fake.emit({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'the browser timed out while starting' } }, run)
    }
    const out = await toolRegistry.execute('web_site_open', { url: 'https://example.com' })
    expect(out).toBe('Craft Anything failed: the browser timed out while starting')
    expect(toolResultIsFailure(out)).toBe(true)
    // The registry tries a call again whose error says "timed out".
    const opens = fake.requests('tools/call').filter((r) => (r.params as { name?: string }).name === 'web_site_open')
    expect(opens.length).toBe(1)
  })

  it('the run\'s Stop reaches the server', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    fake.onCall = () => undefined
    const stop = new AbortController()
    const call = toolRegistry.execute('web_site_open', { url: 'https://example.com' }, 1, undefined, stop.signal)
    await settle()
    stop.abort()
    await call.catch(() => {})
    expect(fake.notes('notifications/cancelled').length).toBe(1)
  })

  it('a toolset a model enabled is in the registry when its call returns', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    expect(craftTools()).not.toContain('web_page_show')
    await toolRegistry.execute('enable_toolset', { toolset: 'browser' })
    expect(craftTools()).toContain('web_page_show')
    expect(isCraftTool('web_page_show')).toBe(true)
    expect(state().tools).toBe(5)
  })

  it('a toolset that left the server\'s list takes its tools along', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    await toolRegistry.execute('enable_toolset', { toolset: 'browser' })
    fake.tools = fake.tools.filter((t) => t.name !== 'web_page_show')
    fake.emit({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    await settle(40)
    expect(craftTools()).not.toContain('web_page_show')
    expect(isCraftTool('web_page_show')).toBe(false)
  })
})

describe('the switch and the level', () => {
  it('off stops the server and takes its tools out', async () => {
    const fake = new FakeCraft()
    await syncCraftPlugin(true, 'websites', fake)
    expect(craftTools().length).toBe(4)
    await syncCraftPlugin(false, 'websites', fake)
    expect(state()).toMatchObject({ phase: 'off', tools: 0, error: null, version: null })
    expect(craftTools()).toEqual([])
    expect(isCraftTool('web_site_open')).toBe(false)
    expect(fake.stopped).toEqual([1])
    expect(fake.listeners).toBe(0)
  })

  it('a changed level starts the server again at the new one, and the old one is stopped first', async () => {
    const fake = new FakeCraft()
    await syncCraftPlugin(true, 'websites', fake)
    await syncCraftPlugin(true, 'everything', fake)
    expect(fake.started).toEqual(['websites', 'everything'])
    expect(fake.stopped).toEqual([1])
    expect(state()).toMatchObject({ phase: 'on', access: 'everything' })
    expect(craftTools().length).toBe(4)
  })

  it('off while a start is under way wins: the late start stops itself and registers nothing', async () => {
    const fake = new FakeCraft()
    const start = startCraft('websites', fake)
    await settle(2)
    await stopCraft()
    await start
    await settle()
    expect(state().phase).toBe('off')
    expect(craftTools()).toEqual([])
    expect(fake.run).toBeNull()
    expect(fake.listeners).toBe(0)
  })

  it('a server that ends on its own leaves no tools behind and the row says what to do', async () => {
    const fake = new FakeCraft()
    await startCraft('websites', fake)
    fake.exit(1, 'out of memory')
    expect(state().phase).toBe('error')
    expect(state().error).toBe('Craft Anything stopped (exit code 1). It said: out of memory Switch it off and on to start it again.')
    expect(craftTools()).toEqual([])
    expect(isCraftTool('web_site_open')).toBe(false)
  })
})
