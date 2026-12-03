/**
 * @vitest-environment jsdom
 *
 * Craft Anything (fork addition) is on from the first start at the level
 * Websites. A profile at the current store version comes back as it was
 * stored, so one from before the plugin holds neither of its two settings:
 * it gets what a fresh profile gets. Only a real `false` is off, and a level
 * LU does not know becomes the narrowest one, never a wider one.
 *
 * Run: npx vitest run src/stores/__tests__/craft-plugin-on-for-an-older-profile.test.ts
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { useSettingsStore } from '../settingsStore'
import { DEFAULT_SETTINGS } from '../../lib/constants'

const KEY = 'chat-settings'

function seed(settings: Record<string, unknown>, version = 23) {
  window.localStorage.setItem(KEY, JSON.stringify({
    state: { settings, personas: [], activePersonaId: 'unrestricted', _version: version },
    version,
  }))
}

function before(): Record<string, unknown> {
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  delete s.craftPluginEnabled
  delete s.craftPluginAccess
  return s
}

beforeEach(() => window.localStorage.removeItem(KEY))

describe('Craft Anything in a stored profile', () => {
  it('a fresh profile has it on, at the level Websites', () => {
    expect(DEFAULT_SETTINGS.craftPluginEnabled).toBe(true)
    expect(DEFAULT_SETTINGS.craftPluginAccess).toBe('websites')
  })

  it('a profile from before the plugin comes back with it on, at the level Websites', async () => {
    seed(before())
    await useSettingsStore.persist.rehydrate()
    const s = useSettingsStore.getState().settings
    expect(s.craftPluginEnabled).toBe(true)
    expect(s.craftPluginAccess).toBe('websites')
  })

  it('the same holds for an older store version that runs the migrate', async () => {
    seed(before(), 20)
    await useSettingsStore.persist.rehydrate()
    const s = useSettingsStore.getState().settings
    expect(s.craftPluginEnabled).toBe(true)
    expect(s.craftPluginAccess).toBe('websites')
  })

  it('switched off stays off, and the level it had is kept', async () => {
    seed({ ...before(), craftPluginEnabled: false, craftPluginAccess: 'everything' })
    await useSettingsStore.persist.rehydrate()
    const s = useSettingsStore.getState().settings
    expect(s.craftPluginEnabled).toBe(false)
    expect(s.craftPluginAccess).toBe('everything')
  })

  it('a level LU does not know is the narrowest one', async () => {
    seed({ ...before(), craftPluginEnabled: true, craftPluginAccess: 'all-tools' })
    await useSettingsStore.persist.rehydrate()
    expect(useSettingsStore.getState().settings.craftPluginAccess).toBe('none')
  })

  it('a reset of the settings puts both back to what a fresh profile has', () => {
    useSettingsStore.getState().updateSettings({ craftPluginEnabled: false, craftPluginAccess: 'everything' })
    useSettingsStore.getState().resetSettingsKeys(['craftPluginEnabled', 'craftPluginAccess'])
    const s = useSettingsStore.getState().settings
    expect(s.craftPluginEnabled).toBe(true)
    expect(s.craftPluginAccess).toBe('websites')
  })
})
