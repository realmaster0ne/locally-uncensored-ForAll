/**
 * @vitest-environment jsdom
 *
 * Settings, Agent, MCP Servers (fork addition, on the owner's wish): every
 * server shows a light, green while it is connected and red while it is not,
 * with the word for it beside its name. The servers LU brings along, REA and
 * Craft Anything, head the list with the same light and the switch they have
 * under Plugins; before this they were not on the page at all.
 *
 * Run: npx vitest run src/components/settings/__tests__/mcp-servers-show-their-light.test.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement } from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import type { MCPServerConfig, MCPToolDefinition } from '../../../api/mcp/types'

// A browser while the modules load (api/mcp starts nothing then), the
// desktop app once a test says so.
const device = vi.hoisted(() => ({ desktop: false, phone: false }))
vi.mock('../../../api/backend', async (orig) => ({
  ...(await orig<typeof import('../../../api/backend')>()),
  isTauri: () => device.desktop,
}))
vi.mock('../../../lib/device-kind', async (orig) => ({
  ...(await orig<typeof import('../../../lib/device-kind')>()),
  isMobile: () => device.phone,
}))

/** The connect of the server under test: held open until the test lets it go. */
const gate = vi.hoisted(() => ({ release: null as null | ((fail?: string) => void) }))
vi.mock('../../../api/mcp/external-client', () => ({
  MCPExternalClient: class {
    private config: MCPServerConfig
    constructor(config: MCPServerConfig) { this.config = config }
    connect(): Promise<MCPToolDefinition[]> {
      return new Promise((resolve, reject) => {
        gate.release = (fail) => {
          if (fail) reject(new Error(`Failed to connect to MCP server "${this.config.name}": ${fail}`))
          else resolve([{
            name: 'fs_read', description: 'read', inputSchema: { type: 'object', properties: {}, required: [] },
            category: 'mcp', source: 'external', serverId: this.config.id,
          }])
        }
      })
    }
    async disconnect() {}
    async callTool() { return '' }
  },
}))

const { MCPServerSettings, builtinServersShown } = await import('../MCPServerSettings')
const { LIGHT_TITLE, LIGHT_WORD, lightState } = await import('../ConnectionLight')
const { BUILTIN_NOTE, BUILTIN_OFF_LINE } = await import('../BuiltinMcpServers')
const { useMCPStore } = await import('../../../stores/mcpStore')
const { useSettingsStore } = await import('../../../stores/settingsStore')
const { useReaRuntime } = await import('../../../lib/plugins/rea-runtime')
const { CRAFT_OFF, useCraftRuntime } = await import('../../../lib/plugins/craft-state')
const { toolRegistry } = await import('../../../api/mcp')
const { DEFAULT_SETTINGS } = await import('../../../lib/constants')

// A new id for every test: the panel keeps its live clients by server id for
// as long as the module lives, and a test may leave one connected.
let serverNo = 0
let serverId = ''

beforeEach(() => {
  device.desktop = false
  device.phone = false
  gate.release = null
  serverId = `srv-${++serverNo}`
  const server: MCPServerConfig = { id: serverId, name: 'Files', command: 'npx', args: ['-y', 'files-server'], enabled: true }
  useMCPStore.setState({ servers: [server], connectedServers: [], serverTools: {}, serverErrors: {} })
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, reaPluginEnabled: false } })
  useReaRuntime.setState({ phase: 'off', tools: 0, error: null })
  useCraftRuntime.setState({ ...CRAFT_OFF })
})
afterEach(() => {
  cleanup()
  toolRegistry.unregisterServer(serverId)
})

const light = () => screen.getByTestId('mcp-status-dot')
const word = () => screen.getByTestId('mcp-status-word')
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

describe('the light of a server a person added', () => {
  it('is red and says Not connected while the server is off', () => {
    render(createElement(MCPServerSettings))
    expect(light().getAttribute('data-light')).toBe('red')
    expect(light().getAttribute('title')).toBe('Not connected')
    expect(light().getAttribute('aria-label')).toBe('Not connected')
    expect(light().className).toMatch(/bg-red-500/)
    expect(word().textContent).toBe('Not connected')
    expect(word().className).toMatch(/text-red-/)
  })

  it('stays red while it connects, with the word for that, and turns green once it is connected', async () => {
    render(createElement(MCPServerSettings))
    fireEvent.click(screen.getByTitle('Connect'))
    await settle()
    expect(light().getAttribute('data-light')).toBe('red')
    expect(light().getAttribute('title')).toBe('Connecting')
    expect(word().textContent).toBe('Connecting…')
    await act(async () => { gate.release?.() })
    await settle()
    expect(light().getAttribute('data-light')).toBe('green')
    expect(light().getAttribute('title')).toBe('Connected')
    expect(light().className).toMatch(/bg-green-500/)
    expect(word().textContent).toBe('Connected')
    expect(word().className).toMatch(/text-green-/)
    expect(screen.getByText('1 tools')).toBeTruthy()
  })

  it('goes back to red when it is disconnected', async () => {
    render(createElement(MCPServerSettings))
    fireEvent.click(screen.getByTitle('Connect'))
    await settle()
    await act(async () => { gate.release?.() })
    await settle()
    fireEvent.click(screen.getByTitle('Disconnect'))
    await settle()
    expect(light().getAttribute('data-light')).toBe('red')
    expect(word().textContent).toBe('Not connected')
  })

  it('a connect that failed is red, and the row says why', async () => {
    render(createElement(MCPServerSettings))
    fireEvent.click(screen.getByTitle('Connect'))
    await settle()
    await act(async () => { gate.release?.('the server did not answer') })
    await settle()
    expect(light().getAttribute('data-light')).toBe('red')
    expect(light().getAttribute('title')).toBe('Not connected')
    expect(screen.getByTestId('mcp-row-error').textContent).toBe('the server did not answer')
  })

  it('two colours and no third', () => {
    expect(lightState(true, false)).toBe('connected')
    expect(lightState(true, true)).toBe('connected')
    expect(lightState(false, true)).toBe('connecting')
    expect(lightState(false, false)).toBe('off')
    expect(Object.keys(LIGHT_WORD)).toEqual(['connected', 'connecting', 'off'])
    expect(LIGHT_TITLE.off).toBe('Not connected')
  })
})

describe('the servers LU brings along', () => {
  it('are on the page in the desktop app on a computer, and nowhere else', () => {
    expect(builtinServersShown(true, false)).toBe(true)
    expect(builtinServersShown(true, true)).toBe(false)
    expect(builtinServersShown(false, false)).toBe(false)
  })

  it('a browser shows the added servers alone', async () => {
    render(createElement(MCPServerSettings))
    await settle()
    expect(screen.queryByTestId('mcp-builtin')).toBeNull()
    expect(screen.queryByTestId('mcp-added-heading')).toBeNull()
  })

  it('REA and Craft Anything head the list, each with its light, and say where else their switch is', async () => {
    device.desktop = true
    render(createElement(MCPServerSettings))
    const block = await screen.findByTestId('mcp-builtin')
    expect(block.textContent).toContain('Built in')
    expect(block.textContent).toContain(BUILTIN_NOTE)
    expect(screen.getByTestId('mcp-builtin-rea').textContent).toContain('REA')
    expect(screen.getByTestId('mcp-builtin-craft').textContent).toContain('Craft Anything')
    expect(screen.getByTestId('mcp-added-heading').textContent).toBe('Added by you')
    // The added server keeps its own light: one of each on the page.
    expect(screen.getAllByTestId('mcp-status-dot').length).toBe(1)
    // The block comes before the added servers.
    const order = block.compareDocumentPosition(light())
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('without an added server there is no second heading', async () => {
    device.desktop = true
    useMCPStore.setState({ servers: [] })
    render(createElement(MCPServerSettings))
    await screen.findByTestId('mcp-builtin')
    expect(screen.queryByTestId('mcp-added-heading')).toBeNull()
  })

  it('REA: red while off or starting, green while it runs, and its switch is the one under Plugins', async () => {
    device.desktop = true
    render(createElement(MCPServerSettings))
    const lamp = await screen.findByTestId('mcp-builtin-light-rea')
    expect(lamp.getAttribute('data-light')).toBe('red')
    expect(screen.getByTestId('mcp-builtin-word-rea').textContent).toBe('Not connected')
    expect(screen.getByTestId('mcp-builtin-line-rea').textContent).toBe(BUILTIN_OFF_LINE)
    fireEvent.click(screen.getByTestId('mcp-builtin-switch-rea'))
    expect(useSettingsStore.getState().settings.reaPluginEnabled).toBe(true)
    act(() => { useReaRuntime.setState({ phase: 'starting' }) })
    expect(lamp.getAttribute('data-light')).toBe('red')
    expect(screen.getByTestId('mcp-builtin-word-rea').textContent).toBe('Connecting…')
    act(() => { useReaRuntime.setState({ phase: 'on', tools: 207 }) })
    expect(lamp.getAttribute('data-light')).toBe('green')
    expect(screen.getByTestId('mcp-builtin-word-rea').textContent).toBe('Connected')
    expect(screen.getByTestId('mcp-builtin-rea').textContent).toContain('207 tools')
    act(() => { useReaRuntime.setState({ phase: 'error', tools: 0, error: 'REA needs Node.js 22.19 or newer' }) })
    expect(lamp.getAttribute('data-light')).toBe('red')
    const line = screen.getByTestId('mcp-builtin-line-rea')
    expect(line.textContent).toBe('REA needs Node.js 22.19 or newer')
    expect(line.className).toMatch(/text-red-/)
    fireEvent.click(screen.getByTestId('mcp-builtin-switch-rea'))
    expect(useSettingsStore.getState().settings.reaPluginEnabled).toBe(false)
  })

  it('Craft Anything: its light follows the server, and the level is chosen here as under Plugins', async () => {
    device.desktop = true
    render(createElement(MCPServerSettings))
    const lamp = await screen.findByTestId('mcp-builtin-light-craft')
    // Switched on from the first start; nothing runs so far.
    expect(screen.getByTestId('mcp-builtin-switch-craft').getAttribute('aria-pressed')).toBe('true')
    expect(lamp.getAttribute('data-light')).toBe('red')
    act(() => { useCraftRuntime.setState({ phase: 'missing' }) })
    expect(lamp.getAttribute('data-light')).toBe('red')
    expect(screen.getByTestId('mcp-builtin-word-craft').textContent).toBe('Not connected')
    expect(screen.getByTestId('mcp-builtin-craft-line').textContent).toMatch(/is not installed on this computer/)
    act(() => { useCraftRuntime.setState({ phase: 'starting' }) })
    expect(screen.getByTestId('mcp-builtin-word-craft').textContent).toBe('Connecting…')
    act(() => { useCraftRuntime.setState({ phase: 'on', tools: 28, version: '0.6.1', cleanRoom: true }) })
    expect(lamp.getAttribute('data-light')).toBe('green')
    expect(screen.getByTestId('mcp-builtin-craft').textContent).toContain('28 tools')
    expect(screen.getByTestId('mcp-builtin-craft-mode').textContent).toMatch(/^Clean room/)
    fireEvent.click(screen.getByTestId('mcp-builtin-craft-level-none'))
    expect(useSettingsStore.getState().settings.craftPluginAccess).toBe('none')
    fireEvent.click(screen.getByTestId('mcp-builtin-switch-craft'))
    expect(useSettingsStore.getState().settings.craftPluginEnabled).toBe(false)
    expect(screen.getByTestId('mcp-builtin-line-craft').textContent).toBe(BUILTIN_OFF_LINE)
    // Off is not connected, whatever the server last said.
    expect(lamp.getAttribute('data-light')).toBe('red')
  })
})
