/**
 * A build of this fork does not update itself (lib/self-updates.ts).
 *
 * The updater follows the releases of the original project and accepts only
 * files signed with the original's key. The one update it could install is
 * the original app, over this build and everything it adds. So a build asks
 * nobody, offers nothing and installs nothing unless it was built with
 * VITE_SELF_UPDATES=on. The tests of the updater itself run with it on
 * (vitest.config.ts); this file holds the off state, and one control case.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('../../api/backend', () => ({
  isTauri: () => false, // the dev path: a countable fetch instead of the plugin
  isLinux: () => false,
  isMacOS: () => false,
  backendCall: vi.fn(),
  openExternal: vi.fn(),
}))
vi.mock('../../../package.json', () => ({ version: '3.1.3' }))

let fetchSpy: ReturnType<typeof vi.fn>

function installLocalStorage(seed?: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(seed ?? {}))
  const ls = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)) },
    removeItem: (k: string) => { map.delete(k) },
    clear: () => { map.clear() },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size },
  }
  vi.stubGlobal('localStorage', ls)
  vi.stubGlobal('window', { localStorage: ls })
}

async function freshStore() {
  vi.resetModules()
  return await import('../updateStore')
}

/** What an earlier build left behind: the original's next release, on offer. */
const OFFER = { latestVersion: '3.1.4', updateAvailable: true, releaseNotes: 'notes of the original', lastChecked: 1, autoDownload: true, dismissed: null }

beforeEach(() => {
  fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ tag_name: 'v3.1.4', body: 'notes', html_url: '' }) }))
  vi.stubGlobal('fetch', fetchSpy)
  installLocalStorage()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('self-updates off', () => {
  beforeEach(() => { vi.stubEnv('VITE_SELF_UPDATES', '') })

  it('is what a build gets when nothing asks for more', async () => {
    const { selfUpdatesEnabled } = await import('../../lib/self-updates')
    expect(selfUpdatesEnabled()).toBe(false)
    vi.stubEnv('VITE_SELF_UPDATES', 'off')
    expect(selfUpdatesEnabled()).toBe(false)
    vi.stubEnv('VITE_SELF_UPDATES', 'on')
    expect(selfUpdatesEnabled()).toBe(true)
  })

  it('a check asks nobody, forced or not, and leaves no offer standing', async () => {
    const { useUpdateStore } = await freshStore()
    useUpdateStore.setState({ ...OFFER, lastChecked: null, isChecking: false, lastCheckFailed: true })
    await useUpdateStore.getState().checkForUpdate()
    await useUpdateStore.getState().checkForUpdate(true)
    expect(fetchSpy).not.toHaveBeenCalled()
    const s = useUpdateStore.getState()
    expect(s.updateAvailable).toBe(false)
    expect(s.latestVersion).toBeNull()
    expect(s.releaseNotes).toBeNull()
    expect(s.isChecking).toBe(false)
    // No "could not check" either: nothing was tried.
    expect(s.lastCheckFailed).toBe(false)
    expect(s.downloadStatus).toBe('idle')
  })

  it('the start-up check and its timer ask nobody', async () => {
    vi.useFakeTimers()
    try {
      const mod = await freshStore()
      mod.initUpdateChecker()
      await vi.advanceTimersByTimeAsync(13 * 60 * 60 * 1000)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('download and install do nothing, and say nothing went wrong', async () => {
    const { useUpdateStore } = await freshStore()
    useUpdateStore.setState({ ...OFFER })
    await useUpdateStore.getState().downloadUpdate()
    await useUpdateStore.getState().installAndRestart()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(useUpdateStore.getState().downloadStatus).toBe('idle')
    expect(useUpdateStore.getState().errorMessage).toBeNull()
  })

  it('an offer an earlier build saved is not shown again after a start', async () => {
    installLocalStorage({ 'lu-update-checker-v2': JSON.stringify({ state: OFFER, version: 0 }) })
    const { useUpdateStore } = await freshStore()
    const s = useUpdateStore.getState()
    expect(s.updateAvailable).toBe(false)
    expect(s.latestVersion).toBeNull()
    expect(s.releaseNotes).toBeNull()
  })

  it('Settings says so and offers no check', () => {
    const src = readFileSync(join(process.cwd(), 'src/components/settings/SettingsPage.tsx'), 'utf8')
    const at = src.indexOf('if (!selfUpdatesEnabled()) {')
    expect(at).toBeGreaterThan(-1)
    const branch = src.slice(at, src.indexOf('  return (', at + 40 + src.slice(at + 40).indexOf('  }\n\n  return (')))
    expect(branch).toContain('This build does not update itself.')
    expect(branch).toContain('data-testid="self-updates-off"')
    expect(branch).not.toContain('checkForUpdate')
    expect(branch).not.toContain('downloadUpdate')
  })
})

describe('self-updates on (a build with a feed and a key of its own)', () => {
  beforeEach(() => { vi.stubEnv('VITE_SELF_UPDATES', 'on') })

  it('control: the same check does ask, so the cases above test the switch', async () => {
    const { useUpdateStore } = await freshStore()
    useUpdateStore.setState({ lastChecked: null, isChecking: false })
    await useUpdateStore.getState().checkForUpdate(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(useUpdateStore.getState().updateAvailable).toBe(true)
    expect(useUpdateStore.getState().latestVersion).toBe('3.1.4')
  })

  it('control: a saved offer survives a start', async () => {
    installLocalStorage({ 'lu-update-checker-v2': JSON.stringify({ state: OFFER, version: 0 }) })
    const { useUpdateStore } = await freshStore()
    expect(useUpdateStore.getState().updateAvailable).toBe(true)
    expect(useUpdateStore.getState().latestVersion).toBe('3.1.4')
  })
})
