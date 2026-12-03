/**
 * @vitest-environment jsdom
 *
 * Craft Anything (fork addition) starts with the app while its switch is on,
 * at the level beside the switch, and follows both afterwards: a changed
 * level starts the server again at the new one, off stops it. On a computer
 * only: a browser and a phone have no program to start.
 *
 * Run: npx vitest run src/api/mcp/__tests__/craft-starts-with-the-app.test.ts
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const device = vi.hoisted(() => ({ desktop: true, phone: false }))
const sync = vi.hoisted(() => ({ craft: [] as [boolean, string][], rea: [] as boolean[] }))

vi.mock('../../backend', async (orig) => ({ ...(await orig<typeof import('../../backend')>()), isTauri: () => device.desktop }))
vi.mock('../../../lib/device-kind', async (orig) => ({ ...(await orig<typeof import('../../../lib/device-kind')>()), isMobile: () => device.phone }))
vi.mock('../../../lib/plugins/craft-runtime', () => ({
  syncCraftPlugin: async (on: boolean, access: string) => { sync.craft.push([on, access]) },
}))
vi.mock('../../../lib/plugins/rea-runtime', () => ({
  syncReaPlugin: async (on: boolean) => { sync.rea.push(on) },
}))

const KEY = 'chat-settings'

/** Load the module again, as an app start does, over this stored profile. */
async function startApp(stored?: Record<string, unknown>) {
  vi.resetModules()
  window.localStorage.removeItem(KEY)
  const { DEFAULT_SETTINGS } = await import('../../../lib/constants')
  if (stored) {
    window.localStorage.setItem(KEY, JSON.stringify({
      state: { settings: { ...DEFAULT_SETTINGS, reaPluginEnabled: false, ...stored }, personas: [], activePersonaId: 'unrestricted', _version: 23 },
      version: 23,
    }))
  }
  await import('../index')
  const { useSettingsStore } = await import('../../../stores/settingsStore')
  if (!stored) useSettingsStore.getState().updateSettings({ reaPluginEnabled: false })
  await settle()
  return useSettingsStore
}

const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  device.desktop = true
  device.phone = false
  sync.craft.length = 0
  sync.rea.length = 0
})

describe('Craft Anything and the start of the app', () => {
  it('a fresh profile on a computer starts it at the level Websites', async () => {
    await startApp()
    expect(sync.craft).toEqual([[true, 'websites']])
  })

  it('a profile that switched it off starts nothing', async () => {
    await startApp({ craftPluginEnabled: false, craftPluginAccess: 'everything' })
    expect(sync.craft).toEqual([])
  })

  it('a stored level is the one it starts at', async () => {
    await startApp({ craftPluginEnabled: true, craftPluginAccess: 'none' })
    expect(sync.craft).toEqual([[true, 'none']])
  })

  it('the switch and the level are followed; another setting changes nothing', async () => {
    const store = await startApp({ craftPluginEnabled: false, craftPluginAccess: 'websites' })
    store.getState().updateSettings({ craftPluginEnabled: true })
    await settle()
    expect(sync.craft).toEqual([[true, 'websites']])
    store.getState().updateSettings({ temperature: 0.3 })
    await settle()
    expect(sync.craft.length).toBe(1)
    // A new level starts the server again at that level.
    store.getState().updateSettings({ craftPluginAccess: 'everything' })
    await settle()
    expect(sync.craft).toEqual([[true, 'websites'], [true, 'everything']])
    store.getState().updateSettings({ craftPluginEnabled: false })
    await settle()
    expect(sync.craft.at(-1)).toEqual([false, 'everything'])
    // While it is off a new level starts nothing.
    store.getState().updateSettings({ craftPluginAccess: 'none' })
    await settle()
    expect(sync.craft.length).toBe(3)
  })

  it('a phone starts nothing, whatever the switch says', async () => {
    device.phone = true
    const store = await startApp({ craftPluginEnabled: true, craftPluginAccess: 'websites' })
    store.getState().updateSettings({ craftPluginAccess: 'everything' })
    await settle()
    expect(sync.craft).toEqual([])
  })

  it('a browser starts nothing', async () => {
    device.desktop = false
    await startApp()
    expect(sync.craft).toEqual([])
    expect(sync.rea).toEqual([])
  })
})
