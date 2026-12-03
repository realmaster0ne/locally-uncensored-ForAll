// Craft Anything (github.com/storytold/craft-anything, by the ArtCraft team,
// MIT OR Apache-2.0) as a plugin of the agents. Fork addition.
//
// Craft Anything shows how a website, an app or a file works, with the
// evidence for it, and helps rebuild it. It is a native program its person
// installs; LU ships none of it and fetches none of it. While its switch is
// on, the Rust process starts its MCP server and carries the lines
// (commands/plugin_craft.rs): the MCP Servers tab starts npx and uvx packages
// only, and this is neither. Its tools reach Agent and Code beside the
// built-in ones, each behind the same approval as any MCP tool.
//
// The server reads the person's own Craft Anything settings, so Clean room or
// Deep mode is the one set there.

import { asBoolean, asNumber, asString, errorText, prop } from '../../types/json-guards'
import { CRAFT_SERVER_ID, type CraftAccess } from './craft-tools'

export const CRAFT_PLUGIN = {
  id: 'craft',
  serverId: CRAFT_SERVER_ID,
  name: 'Craft Anything',
  license: 'MIT OR Apache-2.0',
  homepage: 'https://github.com/storytold/craft-anything',
  releases: 'https://github.com/storytold/craft-anything/releases',
} as const

/** The three levels as the row shows them (craft-tools CRAFT_ACCESS_LEVELS). */
export const CRAFT_LEVELS: readonly { id: CraftAccess; label: string; desc: string; title: string }[] = [
  {
    id: 'none',
    label: 'Nothing runs',
    desc: 'notes and records only',
    title: 'Its tools keep notes and read what is already recorded. A tool that runs code or changes a device is refused.',
  },
  {
    id: 'websites',
    label: 'Websites',
    desc: 'open and capture sites',
    title: 'Websites open and are captured in a fresh browser without your sign-ins. Every other tool that acts on this computer stays off.',
  },
  {
    id: 'everything',
    label: 'Everything',
    desc: 'programs, phone, builds',
    title: 'Every tool runs when a model calls it: programs, a connected phone, build commands. LU still asks before each call while MCP tools are on Ask First.',
  },
]

/** What the row says when the program is not installed. */
export const CRAFT_MISSING_LINE = 'Craft Anything is not installed on this computer. Install it, then switch this on again.'

/** What a person has to say for its tools to come along (craft-tools craftTurn). */
export const CRAFT_USE_NOTE
  = 'Name Craft Anything in your message, or ask to clone a website, and its tools come along for that conversation.'

/** What the row needs of the runtime's state (craft-runtime useCraftRuntime). */
export interface CraftRowState {
  phase: string
  tools: number
  error: string | null
  version: string | null
}

/** The line under the switch for the step a start is at, or null. */
export function craftPhaseLine(s: CraftRowState): string | null {
  switch (s.phase) {
    case 'starting': return 'Starting Craft Anything…'
    case 'missing': return CRAFT_MISSING_LINE
    case 'on': return `Craft Anything${s.version ? ` ${s.version}` : ''} is running: ${s.tools} tools for Agent and Code. ${CRAFT_USE_NOTE}`
    case 'error': return s.error || 'Craft Anything did not start.'
    default: return null
  }
}

/** Clean room or Deep mode, once the running server said which. Craft
 *  Anything's own words for the two (its README, "Clean room or Deep"). */
export function craftModeLine(cleanRoom: boolean | null): string | null {
  if (cleanRoom === null) return null
  return cleanRoom
    ? 'Clean room: it works from what a visitor sees and reads no code. Deep mode is switched on in Craft Anything itself; switch this plugin off and on afterwards.'
    : 'Deep mode, as set in Craft Anything: it also reads code and files. Use it on software you own or are allowed to examine.'
}

/** The answer of `plugin_craft_status`. */
export interface CraftStatus {
  found: boolean
  /** The program's full path, where it was found. */
  program: string | null
  running: boolean
}

/**
 * The Rust side as the client and the runtime use it. An interface, so both
 * run in a test against a server that is a few lines of TypeScript.
 */
export interface CraftBridge {
  status(): Promise<CraftStatus>
  /** Start the server at one level. Every later line carries `run`. */
  start(access: CraftAccess): Promise<{ run: number; program: string }>
  send(run: number, line: string): Promise<void>
  /** Stop that run, and only that one. */
  stop(run: number): Promise<void>
  onLine(handler: (run: number, line: string) => void): Promise<() => void>
  onExit(handler: (run: number, code: number | null, stderr: string) => void): Promise<() => void>
}

/** The events of commands/plugin_craft.rs. */
export const CRAFT_LINE_EVENT = 'plugin-craft-line'
export const CRAFT_EXIT_EVENT = 'plugin-craft-exit'

/** A command of the Rust side. Its refusals arrive as bare strings. */
async function command(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    return await invoke(name, args)
  } catch (err) {
    throw new Error(errorText(err) || `${name} failed`)
  }
}

async function on(event: string, handler: (payload: unknown) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event')
  return listen(event, (e) => handler(e.payload))
}

/** The bridge of the desktop app. */
export function tauriCraftBridge(): CraftBridge {
  return {
    async status() {
      const v = await command('plugin_craft_status')
      return { found: asBoolean(prop(v, 'found')) === true, program: asString(prop(v, 'program')) ?? null, running: asBoolean(prop(v, 'running')) === true }
    },
    async start(access) {
      const v = await command('plugin_craft_start', { access })
      const run = asNumber(prop(v, 'run'))
      if (run === undefined) throw new Error('Craft Anything started without a run number.')
      return { run, program: asString(prop(v, 'program')) ?? '' }
    },
    async send(run, line) {
      await command('plugin_craft_send', { run, line })
    },
    async stop(run) {
      await command('plugin_craft_stop', { run })
    },
    onLine: (handler) => on(CRAFT_LINE_EVENT, (p) => {
      const run = asNumber(prop(p, 'run'))
      const line = asString(prop(p, 'line'))
      if (run !== undefined && line !== undefined) handler(run, line)
    }),
    onExit: (handler) => on(CRAFT_EXIT_EVENT, (p) => {
      const run = asNumber(prop(p, 'run'))
      if (run !== undefined) handler(run, asNumber(prop(p, 'code')) ?? null, asString(prop(p, 'stderr')) ?? '')
    }),
  }
}
