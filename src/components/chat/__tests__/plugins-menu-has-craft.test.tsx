/**
 * @vitest-environment jsdom
 *
 * The Craft Anything row under Plugins (fork addition): a switch that writes
 * settings.craftPluginEnabled, the choice of what its tools may run
 * (settings.craftPluginAccess; lib/plugins/craft-runtime follows both), and a
 * line for the step a start is at. It is where REA is: the desktop app on a
 * computer, Agent and Code. Its switch is on from the first start, also
 * where the program is not installed, so the dot on the Plugins button
 * follows the running server and not the switch.
 *
 * Run: npx vitest run src/components/chat/__tests__/plugins-menu-has-craft.test.tsx
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react'

const device = vi.hoisted(() => ({ phone: false, opened: [] as string[] }))
vi.mock('../../../api/backend', async (orig) => ({
  ...(await orig<typeof import('../../../api/backend')>()),
  isTauri: () => true,
  openExternal: async (url: string) => { device.opened.push(url) },
}))
vi.mock('../../../lib/device-kind', async (orig) => ({
  ...(await orig<typeof import('../../../lib/device-kind')>()),
  isMobile: () => device.phone,
}))

import { CraftPluginRow } from '../CraftPluginRow'
import { PluginsDropdown, craftInPlugins } from '../PluginsDropdown'
import { useSettingsStore } from '../../../stores/settingsStore'
import { useChatStore } from '../../../stores/chatStore'
import { CRAFT_OFF, useCraftRuntime } from '../../../lib/plugins/craft-state'
import { CRAFT_LEVELS, CRAFT_MISSING_LINE, CRAFT_PLUGIN, CRAFT_USE_NOTE, craftModeLine, craftPhaseLine } from '../../../lib/plugins/craft'
import { BUILT_IN_PERSONAS, DEFAULT_SETTINGS } from '../../../lib/constants'

beforeEach(() => {
  device.phone = false
  device.opened.length = 0
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, appMode: 'local', reaPluginEnabled: false }, personas: [...BUILT_IN_PERSONAS] })
  useChatStore.setState({ conversations: [], activeConversationId: null })
  useCraftRuntime.setState({ ...CRAFT_OFF })
})
afterEach(() => cleanup())

const settings = () => useSettingsStore.getState().settings

describe('the Craft Anything row', () => {
  it('is on from the first start at the level Websites, and its switch turns it off and on', () => {
    render(<CraftPluginRow />)
    const sw = screen.getByTestId('plugins-craft-switch')
    expect(sw.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('plugins-craft-level-websites').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(sw)
    expect(settings().craftPluginEnabled).toBe(false)
    expect(screen.queryByTestId('plugins-craft-body')).toBeNull()
    fireEvent.click(sw)
    expect(settings().craftPluginEnabled).toBe(true)
    expect(screen.getByTestId('plugins-craft-body')).toBeTruthy()
  })

  it('a profile from before the plugin, which holds neither setting, shows the same', () => {
    const { craftPluginEnabled: _on, craftPluginAccess: _level, ...older } = DEFAULT_SETTINGS
    useSettingsStore.setState({ settings: older as typeof DEFAULT_SETTINGS })
    render(<CraftPluginRow />)
    expect(screen.getByTestId('plugins-craft-switch').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('plugins-craft-level-websites').getAttribute('aria-pressed')).toBe('true')
  })

  it('the three levels: one is pressed, a click picks another, and its sentence says what it allows', () => {
    render(<CraftPluginRow />)
    expect(CRAFT_LEVELS.map((l) => l.id)).toEqual(['none', 'websites', 'everything'])
    expect(screen.getByTestId('plugins-craft-level-line').textContent).toBe(CRAFT_LEVELS[1].title)
    fireEvent.click(screen.getByTestId('plugins-craft-level-everything'))
    expect(settings().craftPluginAccess).toBe('everything')
    expect(screen.getByTestId('plugins-craft-level-everything').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('plugins-craft-level-websites').getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByTestId('plugins-craft-level-line').textContent).toMatch(/LU still asks before each call while MCP tools are on Ask First/)
    fireEvent.click(screen.getByTestId('plugins-craft-level-none'))
    expect(settings().craftPluginAccess).toBe('none')
    expect(screen.getByTestId('plugins-craft-level-line').textContent).toMatch(/A tool that runs code or changes a device is refused/)
  })

  it('says the step a start is at, an error as it came, and what runs', () => {
    render(<CraftPluginRow />)
    expect(screen.queryByTestId('plugins-craft-line')).toBeNull()
    act(() => { useCraftRuntime.setState({ phase: 'starting' }) })
    expect(screen.getByTestId('plugins-craft-line').textContent).toBe('Starting Craft Anything…')
    act(() => { useCraftRuntime.setState({ phase: 'error', error: 'Craft Anything stopped (exit code 2).' }) })
    const failed = screen.getByTestId('plugins-craft-line')
    expect(failed.textContent).toBe('Craft Anything stopped (exit code 2).')
    expect(failed.className).toMatch(/text-red-/)
    act(() => { useCraftRuntime.setState({ phase: 'on', tools: 28, error: null, version: '0.6.1', program: '/opt/craft/craft-anything-cli', cleanRoom: true }) })
    const line = screen.getByTestId('plugins-craft-line')
    expect(line.textContent).toBe(`Craft Anything 0.6.1 is running: 28 tools for Agent and Code. ${CRAFT_USE_NOTE}`)
    expect(line.className).not.toMatch(/text-red-/)
    // Which program runs, for the pointer that rests on the line.
    expect(line.getAttribute('title')).toBe('/opt/craft/craft-anything-cli')
    expect(screen.getByTestId('plugins-craft-mode').textContent).toMatch(/^Clean room: it works from what a visitor sees and reads no code\./)
    act(() => { useCraftRuntime.setState({ cleanRoom: false }) })
    expect(screen.getByTestId('plugins-craft-mode').textContent).toMatch(/^Deep mode, as set in Craft Anything/)
  })

  it('where the program is not installed it says so and offers where to get it', () => {
    render(<CraftPluginRow />)
    act(() => { useCraftRuntime.setState({ phase: 'missing' }) })
    expect(screen.getByTestId('plugins-craft-line').textContent).toBe(`${CRAFT_MISSING_LINE} Get Craft Anything`)
    fireEvent.click(screen.getByTestId('plugins-craft-get'))
    expect(device.opened).toEqual([CRAFT_PLUGIN.releases])
    expect(CRAFT_PLUGIN.releases).toBe('https://github.com/storytold/craft-anything/releases')
  })

  it('the sentences, each on its own', () => {
    expect(craftPhaseLine({ phase: 'off', tools: 0, error: null, version: null })).toBeNull()
    expect(craftPhaseLine({ phase: 'on', tools: 30, error: null, version: null })).toMatch(/^Craft Anything is running: 30 tools/)
    expect(craftPhaseLine({ phase: 'error', tools: 0, error: null, version: null })).toBe('Craft Anything did not start.')
    expect(craftModeLine(null)).toBeNull()
    // Deep mode is the person's own setting in Craft Anything, and the row says where.
    expect(craftModeLine(true)).toMatch(/Deep mode is switched on in Craft Anything itself; switch this plugin off and on afterwards\.$/)
  })
})

describe('Craft Anything in the Plugins menu', () => {
  it('is offered in the desktop app on a computer, on an agent surface', () => {
    expect(craftInPlugins(true, false, true)).toBe(true)
    expect(craftInPlugins(true, false, false)).toBe(false)
    expect(craftInPlugins(true, true, true)).toBe(false)
    expect(craftInPlugins(false, false, true)).toBe(false)
  })

  it('plain chat: no row and no dot', async () => {
    useCraftRuntime.setState({ phase: 'on', tools: 28 })
    render(<PluginsDropdown openUpward />)
    expect(screen.queryByTestId('plugins-dot-craft')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Plugins/ }))
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('plugins-craft')).toBeNull()
  })

  it('Agent and Code: the row is there', async () => {
    const first = render(<PluginsDropdown openUpward agentTools />)
    fireEvent.click(screen.getByRole('button', { name: /Plugins/ }))
    expect(await screen.findByTestId('plugins-craft')).toBeTruthy()
    first.unmount()
    render(<PluginsDropdown iconOnly agentTools />)
    fireEvent.click(screen.getByRole('button', { name: /Plugins/ }))
    expect(await screen.findByTestId('plugins-craft')).toBeTruthy()
  })

  it('a phone has no program to start: no row', async () => {
    device.phone = true
    render(<PluginsDropdown openUpward agentTools />)
    fireEvent.click(screen.getByRole('button', { name: /Plugins/ }))
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('plugins-craft')).toBeNull()
  })

  it('the dot follows the server: none while nothing runs, although the switch is on', () => {
    render(<PluginsDropdown openUpward agentTools />)
    expect(settings().craftPluginEnabled).toBe(true)
    expect(screen.queryByTestId('plugins-dot-craft')).toBeNull()
    act(() => { useCraftRuntime.setState({ phase: 'missing' }) })
    expect(screen.queryByTestId('plugins-dot-craft')).toBeNull()
    act(() => { useCraftRuntime.setState({ phase: 'starting' }) })
    expect(screen.getByTestId('plugins-dot-craft')).toBeTruthy()
    act(() => { useCraftRuntime.setState({ phase: 'on', tools: 28 }) })
    expect(screen.getByTestId('plugins-dot-craft')).toBeTruthy()
    act(() => { useCraftRuntime.setState({ phase: 'error', error: 'stopped' }) })
    expect(screen.queryByTestId('plugins-dot-craft')).toBeNull()
  })

  it('and none once it is switched off', () => {
    useCraftRuntime.setState({ phase: 'on', tools: 28 })
    useSettingsStore.getState().updateSettings({ craftPluginEnabled: false })
    render(<PluginsDropdown openUpward agentTools />)
    expect(screen.queryByTestId('plugins-dot-craft')).toBeNull()
  })
})
