/**
 * @vitest-environment jsdom
 *
 * The Import projects row under Plugins (fork addition). Its switch opens
 * the window; nothing is set and nothing is remembered. The row is in every
 * surface of the desktop app on a computer, because it is no tool of a model
 * and so does not depend on Agent, and it is on while the window is open or
 * an import runs. A run behind a closed window shows as a dot on the Plugins
 * button, and the row brings the window back.
 *
 * Run: npx vitest run src/components/chat/__tests__/plugins-menu-has-import.test.tsx
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const device = vi.hoisted(() => ({ phone: false, desktop: true }))
vi.mock('../../../api/backend', async (orig) => ({
  ...(await orig<typeof import('../../../api/backend')>()),
  isTauri: () => device.desktop,
}))
vi.mock('../../../lib/device-kind', async (orig) => ({
  ...(await orig<typeof import('../../../lib/device-kind')>()),
  isMobile: () => device.phone,
}))

import { ImportPluginRow, IMPORT_RUNNING_LINE, IMPORT_RUNNING_TITLE, IMPORT_SWITCH_TITLE } from '../ImportPluginRow'
import { PluginsDropdown, importInPlugins } from '../PluginsDropdown'
import { useProjectImport } from '../../../stores/projectImportStore'
import { useSettingsStore } from '../../../stores/settingsStore'
import { useChatStore } from '../../../stores/chatStore'
import { EMPTY_LIST, addZips, patchRow, type ImportList } from '../../../lib/project-import/project-import'
import { BUILT_IN_PERSONAS, DEFAULT_SETTINGS } from '../../../lib/constants'

const SURFACES: { name: string; props: { openUpward?: boolean; iconOnly?: boolean; agentTools?: boolean } }[] = [
  { name: 'Chat', props: { openUpward: true } },
  { name: 'Agent', props: { openUpward: true, agentTools: true } },
  { name: 'Code', props: { iconOnly: true, agentTools: true } },
]

/** A list with one zip in the given state. */
const listWith = (state: 'ready' | 'queued' | 'running' | 'done'): ImportList => {
  const list = addZips(EMPTY_LIST, [{
    source: '/dl/shop.zip', name: 'shop', mark: null, problem: null,
    sizes: { files: 3, bytes: 4096, leftOut: [], links: 0, capped: false },
  }], 'z1')
  return patchRow(list, list.rows[0].id, { state })
}

beforeEach(() => {
  device.phone = false
  device.desktop = true
  localStorage.clear()
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, appMode: 'local', reaPluginEnabled: false }, personas: [...BUILT_IN_PERSONAS] })
  useChatStore.setState({ conversations: [], activeConversationId: null })
  // gitInstalled is set, so opening the window asks the desktop app nothing.
  useProjectImport.setState({
    open: false, list: EMPTY_LIST, busy: null, error: null, address: '', gitInstalled: true, job: null, stopping: false,
  })
})
afterEach(() => cleanup())

const openMenu = (props: object = { openUpward: true }) => {
  const r = render(<PluginsDropdown {...props} />)
  fireEvent.click(screen.getByRole('button', { name: /Plugins/ }))
  return r
}

describe('where the row is', () => {
  it('on a computer in the desktop app, whatever the surface', () => {
    expect(importInPlugins(true, false)).toBe(true)
    expect(importInPlugins(true, true)).toBe(false)
    expect(importInPlugins(false, false)).toBe(false)
  })

  for (const s of SURFACES) {
    it(`${s.name}: the row is there, off, with its line`, async () => {
      openMenu(s.props)
      const row = await screen.findByTestId('plugins-import')
      expect(row.textContent).toContain('Import projects')
      expect(row.textContent).toContain('for Code')
      const sw = screen.getByTestId('plugins-import-switch')
      expect(sw.getAttribute('aria-pressed')).toBe('false')
      expect(sw.getAttribute('title')).toBe(IMPORT_SWITCH_TITLE)
      expect(screen.queryByTestId('plugins-import-body')).toBeNull()
      // The row looks like the others: hairlines from the menu, no box.
      expect(row.className).not.toMatch(/\bborder\b|rounded|shadow/)
    })
  }

  it('not on a phone and not in a browser', async () => {
    // Once on a computer, so the row's code is loaded: from here on a row
    // that is shown stands there at once, and one that is absent is absent.
    openMenu({ openUpward: true, agentTools: true })
    await screen.findByTestId('plugins-import')
    cleanup()

    device.phone = true
    openMenu({ openUpward: true, agentTools: true })
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByTestId('plugins-import')).toBeNull()
    cleanup()

    device.phone = false
    openMenu({ openUpward: true, agentTools: true })
    expect(screen.getByTestId('plugins-import')).toBeTruthy()
    cleanup()

    device.desktop = false
    openMenu({ openUpward: true, agentTools: true })
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByTestId('plugins-import')).toBeNull()
  })
})

describe('what the switch does', () => {
  it('opens the window and closes the menu', async () => {
    openMenu()
    fireEvent.click(await screen.findByTestId('plugins-import-switch'))
    expect(useProjectImport.getState().open).toBe(true)
    expect(screen.queryByTestId('plugins-import')).toBeNull()
    // Nothing was written into the settings.
    expect(useSettingsStore.getState().settings).toEqual({ ...DEFAULT_SETTINGS, appMode: 'local', reaPluginEnabled: false })
  })

  it('is on while the window is open, and closes it', () => {
    useProjectImport.setState({ open: true })
    render(<ImportPluginRow />)
    const sw = screen.getByTestId('plugins-import-switch')
    expect(sw.getAttribute('aria-pressed')).toBe('true')
    // Open and nothing running: no body under the row.
    expect(screen.queryByTestId('plugins-import-body')).toBeNull()
    fireEvent.click(sw)
    expect(useProjectImport.getState().open).toBe(false)
  })
})

describe('an import that runs behind a closed window', () => {
  beforeEach(() => useProjectImport.setState({ list: listWith('running') }))

  it('keeps the row on, says so, and brings the window back by the switch or by Open', async () => {
    openMenu()
    const row = await screen.findByTestId('plugins-import')
    expect(row.textContent).toContain('1 running')
    const sw = screen.getByTestId('plugins-import-switch')
    expect(sw.getAttribute('aria-pressed')).toBe('true')
    expect(sw.getAttribute('title')).toBe(IMPORT_RUNNING_TITLE)
    expect(screen.getByTestId('plugins-import-line').textContent).toBe(IMPORT_RUNNING_LINE)
    fireEvent.click(screen.getByTestId('plugins-import-open'))
    expect(useProjectImport.getState().open).toBe(true)
    expect(screen.queryByTestId('plugins-import')).toBeNull()

    useProjectImport.setState({ open: false })
    fireEvent.click(screen.getByRole('button', { name: /Plugins/ }))
    fireEvent.click(await screen.findByTestId('plugins-import-switch'))
    expect(useProjectImport.getState().open).toBe(true)
  })

  it('shows as a dot on the Plugins button, and the button says that a plugin is active', () => {
    render(<PluginsDropdown openUpward />)
    expect(screen.getByTestId('plugins-dot-import')).toBeTruthy()
    cleanup()
    render(<PluginsDropdown iconOnly agentTools />)
    expect(screen.getByTestId('plugins-trigger-icon').getAttribute('data-active')).toBe('true')
  })

  it('a row that waits counts as running too', () => {
    useProjectImport.setState({ list: listWith('queued') })
    render(<PluginsDropdown openUpward />)
    expect(screen.getByTestId('plugins-dot-import')).toBeTruthy()
  })
})

describe('nothing lights up for a list that only stands there', () => {
  for (const state of ['ready', 'done'] as const) {
    it(`a ${state} row: no dot, the row off`, async () => {
      useProjectImport.setState({ list: listWith(state) })
      render(<PluginsDropdown openUpward />)
      expect(screen.queryByTestId('plugins-dot-import')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /Plugins/ }))
      expect((await screen.findByTestId('plugins-import-switch')).getAttribute('aria-pressed')).toBe('false')
    })
  }

  it('no dot on a phone, where the row is not', () => {
    device.phone = true
    useProjectImport.setState({ list: listWith('running') })
    render(<PluginsDropdown openUpward />)
    expect(screen.queryByTestId('plugins-dot-import')).toBeNull()
  })
})
