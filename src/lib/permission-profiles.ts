// Permission profiles (fork addition): one switch with three levels instead of
// nine category rows the user has to get right.
//
//   Ask           every tool that changes something asks first (the shipped
//                 defaults: web search and app-internal tools run, the rest asks).
//   Limited auto  files, images, video, workflows and MCP tools such as REA run
//                 without asking; the terminal and desktop control still ask.
//   Full control  nothing asks. The Code tab starts in Bypass too.
//
// A profile writes the categories (and the Code tab's start mode) once. The
// rows below it stay editable; a change there shows the profile as Custom.
// Blocked stays blocked: a tool the user blocked by name is never opened up
// by a profile, and computer control keeps its per-app consent.

import type { PermissionLevel, PermissionMap, ToolCategory } from '../api/mcp/types'
import { DEFAULT_PERMISSIONS } from '../api/mcp/types'

export type PermissionProfile = 'ask' | 'limited' | 'full'

export const PERMISSION_PROFILES: { id: PermissionProfile; label: string; line: string }[] = [
  { id: 'ask', label: 'Ask', line: 'Asks before anything that changes your computer.' },
  { id: 'limited', label: 'Limited auto', line: 'Files, media, workflows and MCP tools run on their own. Terminal and desktop control still ask.' },
  { id: 'full', label: 'Full control', line: 'Nothing asks. Only use this with models and tasks you trust.' },
]

const ALL: ToolCategory[] = ['filesystem', 'terminal', 'desktop', 'web', 'system', 'image', 'video', 'workflow', 'mcp']

export function profileMap(p: PermissionProfile): PermissionMap {
  if (p === 'ask') return { ...DEFAULT_PERMISSIONS }
  const map = Object.fromEntries(ALL.map((c) => [c, 'auto' as PermissionLevel])) as PermissionMap
  if (p === 'limited') {
    map.terminal = 'confirm'
    map.desktop = 'confirm'
  }
  return map
}

/** Which profile the categories match, or null for a custom mix. */
export function profileOf(map: PermissionMap): PermissionProfile | null {
  for (const p of ['ask', 'limited', 'full'] as const) {
    const want = profileMap(p)
    if (ALL.every((c) => map[c] === want[c])) return p
  }
  return null
}

export interface ProfileTargets {
  setGlobalPermission: (c: ToolCategory, l: PermissionLevel) => void
  perToolOverrides: Record<string, PermissionLevel>
  clearToolOverride: (tool: string) => void
  setCodexDefaultMode: (m: 'ask' | 'bypass') => void
}

/** Apply a profile. Per-tool "ask first" rules go under Full control, per-tool
 *  blocks never do. */
export function applyProfile(p: PermissionProfile, t: ProfileTargets): void {
  const map = profileMap(p)
  for (const c of ALL) t.setGlobalPermission(c, map[c])
  if (p === 'full') {
    for (const [tool, level] of Object.entries(t.perToolOverrides)) {
      if (level === 'confirm') t.clearToolOverride(tool)
    }
  }
  t.setCodexDefaultMode(p === 'full' ? 'bypass' : 'ask')
}
