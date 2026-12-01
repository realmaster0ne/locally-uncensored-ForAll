import { describe, expect, it, vi } from 'vitest'
import { applyProfile, profileMap, profileOf } from '../permission-profiles'
import { DEFAULT_PERMISSIONS, type PermissionMap } from '../../api/mcp/types'

describe('permission profiles', () => {
  it('Ask is the shipped defaults, Full asks nothing, Limited keeps terminal and desktop asking', () => {
    expect(profileMap('ask')).toEqual(DEFAULT_PERMISSIONS)
    expect(Object.values(profileMap('full')).every((l) => l === 'auto')).toBe(true)
    const lim = profileMap('limited')
    expect(lim.terminal).toBe('confirm')
    expect(lim.desktop).toBe('confirm')
    expect(lim.filesystem).toBe('auto')
    expect(lim.mcp).toBe('auto')
  })

  it('reads a map back as its profile, and a mix as custom', () => {
    expect(profileOf({ ...DEFAULT_PERMISSIONS })).toBe('ask')
    expect(profileOf(profileMap('limited'))).toBe('limited')
    expect(profileOf({ ...profileMap('full'), web: 'blocked' } as PermissionMap)).toBeNull()
  })

  it('applies categories and the Code mode; Full lifts per-tool asks but never per-tool blocks', () => {
    const map: Partial<PermissionMap> = {}
    const cleared: string[] = []
    const mode = vi.fn()
    applyProfile('full', {
      setGlobalPermission: (c, l) => { map[c] = l },
      perToolOverrides: { a: 'confirm', b: 'blocked' },
      clearToolOverride: (t) => cleared.push(t),
      setCodexDefaultMode: mode,
    })
    expect(profileOf(map as PermissionMap)).toBe('full')
    expect(cleared).toEqual(['a'])
    expect(mode).toHaveBeenCalledWith('bypass')
    applyProfile('ask', { setGlobalPermission: (c, l) => { map[c] = l }, perToolOverrides: {}, clearToolOverride: () => {}, setCodexDefaultMode: mode })
    expect(mode).toHaveBeenLastCalledWith('ask')
  })
})
