// What Craft Anything's row shows of the running server (lib/plugins/
// craft.ts). Fork addition. A file of its own, holding the state and nothing
// else: the Plugins menu reads it for its dot, and must not pull the client
// and the registry in with it (lib/plugins/craft-runtime writes it).

import { create } from 'zustand'
import type { CraftAccess } from './craft-tools'

/** `missing`: switched on, and the program is not installed. */
export type CraftPhase = 'off' | 'starting' | 'on' | 'error' | 'missing'

export interface CraftRuntimeState {
  phase: CraftPhase
  /** How many tools Craft Anything gave the agents. */
  tools: number
  error: string | null
  /** The program that runs, or was looked for and found. */
  program: string | null
  /** The server's version, from its handshake. */
  version: string | null
  /** Whether the server works in Clean room; null while it has not said. */
  cleanRoom: boolean | null
  /** The level the running server was started at. */
  access: CraftAccess | null
}

export const CRAFT_OFF: CraftRuntimeState = { phase: 'off', tools: 0, error: null, program: null, version: null, cleanRoom: null, access: null }

export const useCraftRuntime = create<CraftRuntimeState>(() => ({ ...CRAFT_OFF }))

/** Whether the server runs or is on its way: what a light and a dot show. */
export function craftRuns(phase: CraftPhase): boolean {
  return phase === 'on' || phase === 'starting'
}
