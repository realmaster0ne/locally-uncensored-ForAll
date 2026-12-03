// The light of one MCP server under Settings, Agent, MCP Servers. Fork
// addition, on the owner's wish: a green light for connected, a red light
// for not connected.
//
// Two colours and no third, as lib/hinweis.ts holds it for the whole app.
// That rule keeps the dot of a server nobody started gray. On this page the
// owner asked for the plainer reading: a server that is not connected shows
// red whatever the reason, and the line under its row says which reason. A
// server on its way shows the red light breathing, beside the word for it.

import type { ReactNode } from 'react'

export type LightState = 'connected' | 'connecting' | 'off'

/** The word beside the light. */
export const LIGHT_WORD: Record<LightState, string> = {
  connected: 'Connected',
  connecting: 'Connecting…',
  off: 'Not connected',
}

/** The light's own name, for a pointer that rests on it and a screen reader. */
export const LIGHT_TITLE: Record<LightState, string> = {
  connected: 'Connected',
  connecting: 'Connecting',
  off: 'Not connected',
}

/** The glow around the lamp, in the lamp's own colour. */
const GLOW = {
  green: '0 0 0 2px rgb(34 197 94 / 0.16), 0 0 8px rgb(34 197 94 / 0.8)',
  red: '0 0 0 2px rgb(239 68 68 / 0.16), 0 0 8px rgb(239 68 68 / 0.75)',
} as const

/** What a row knows of its server, as the state of its light. */
export function lightState(connected: boolean, connecting: boolean): LightState {
  return connected ? 'connected' : connecting ? 'connecting' : 'off'
}

export function ConnectionLight({ state, testId = 'mcp-status-dot' }: { state: LightState; testId?: string }) {
  const green = state === 'connected'
  return (
    <span
      role="img"
      aria-label={LIGHT_TITLE[state]}
      title={LIGHT_TITLE[state]}
      data-testid={testId}
      data-light={green ? 'green' : 'red'}
      className={`inline-block shrink-0 w-2.5 h-2.5 rounded-full ${green ? 'bg-green-500' : 'bg-red-500'}${state === 'connecting' ? ' motion-safe:animate-pulse' : ''}`}
      style={{ boxShadow: green ? GLOW.green : GLOW.red }}
    />
  )
}

/** The word for the light, in its colour. */
export function ConnectionWord({ state, testId }: { state: LightState; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={`shrink-0 t-micro font-medium ${state === 'connected' ? 'text-green-400' : 'text-red-400'}`}
    >
      {LIGHT_WORD[state]}
    </span>
  )
}

// The head of a server row. A server a person added and one LU brings along
// show the same three parts, so they are written once: the name with the word
// for its light, the line under the name, and the count of its tools.

export function ServerName({ name, state, wordTestId }: { name: string; state: LightState; wordTestId?: string }) {
  return (
    <p className="flex items-center gap-2 text-[0.7rem] text-gray-300 font-medium">
      <span className="truncate">{name}</span>
      <ConnectionWord state={state} testId={wordTestId} />
    </p>
  )
}

/** The line under the name: the command or address of an added server (`mono`),
 *  or what a built-in one is for. */
export function ServerLine({ mono = false, children }: { mono?: boolean; children: ReactNode }) {
  return <p className={`text-[0.55rem] text-gray-600 truncate${mono ? ' font-mono' : ''}`}>{children}</p>
}

export function ToolCount({ count }: { count: number }) {
  return <span className="shrink-0 text-[0.55rem] text-green-400 font-medium">{count} tools</span>
}
