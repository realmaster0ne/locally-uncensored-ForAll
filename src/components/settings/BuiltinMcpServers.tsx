// The MCP servers LU brings along, at the top of Settings, Agent, MCP
// Servers. Fork addition. REA and Craft Anything are MCP servers like the
// ones a person adds below, but LU starts them itself, and until now they
// showed under Plugins in the composer only: on this page it looked as if
// neither was there. Each gets the light every server here has, its line,
// and the switch it has under Plugins. One setting, shown in two places.
//
// Loaded in the desktop app only and in a chunk of its own, like the rows
// under Plugins.

import type { ReactNode } from 'react'
import { useSettingsStore } from '../../stores/settingsStore'
import { useReaRuntime } from '../../lib/plugins/rea-runtime'
import { REA_PLUGIN } from '../../lib/plugins/rea'
import { CRAFT_PLUGIN } from '../../lib/plugins/craft'
import { useCraftRuntime } from '../../lib/plugins/craft-state'
import { craftSetting } from '../../lib/plugins/craft-tools'
import { HINWEIS_TEXT } from '../../lib/hinweis'
import { PluginSwitch } from '../chat/PluginRow'
import { reaPhaseLine } from '../chat/ReaPluginRow'
import { CRAFT_SWITCH_TITLE, CraftPluginBody } from '../chat/CraftPluginRow'
import { ConnectionLight, ServerLine, ServerName, ToolCount, type LightState } from './ConnectionLight'

/** What both rows say under a switch that is off. */
export const BUILTIN_OFF_LINE = 'Switched off. Its tools are not offered to a model.'

/** Where else the switches are, under the heading. */
export const BUILTIN_NOTE = 'LU starts these itself while their switch is on. The same switches are under Plugins in the composer.'

function BuiltinRow({ id, name, tagline, state, tools, on, onToggle, switchTitle, children }: {
  id: string
  name: string
  /** The short line under the name, where an added server shows its command. */
  tagline: string
  state: LightState
  tools: number
  on: boolean
  onToggle: () => void
  switchTitle: string
  children?: ReactNode
}) {
  return (
    <div
      data-testid={`mcp-builtin-${id}`}
      className={`px-3 py-2 rounded-lg border transition-colors ${
        state === 'connected' ? 'bg-green-500/[0.03] border-green-500/20' : 'bg-white/[0.02] border-white/[0.06]'
      }`}
    >
      <div className="flex items-center gap-2">
        <ConnectionLight state={state} testId={`mcp-builtin-light-${id}`} />
        <div className="flex-1 min-w-0">
          <ServerName name={name} state={state} wordTestId={`mcp-builtin-word-${id}`} />
          <ServerLine>{tagline}</ServerLine>
        </div>
        {state === 'connected' && tools > 0 && <ToolCount count={tools} />}
        <PluginSwitch on={on} onToggle={onToggle} label={name} title={switchTitle} testId={`mcp-builtin-switch-${id}`} />
      </div>
      {children != null && <div className="mt-1.5 pt-1.5 border-t border-white/5">{children}</div>}
    </div>
  )
}

function ReaServerRow() {
  const enabled = useSettingsStore((s) => s.settings.reaPluginEnabled === true)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const { phase, tools, error } = useReaRuntime()
  const state: LightState = !enabled ? 'off' : phase === 'on' ? 'connected' : phase === 'fetching' || phase === 'starting' ? 'connecting' : 'off'
  const line = enabled ? reaPhaseLine(phase, tools, error) : BUILTIN_OFF_LINE
  return (
    <BuiltinRow
      id="rea"
      name={REA_PLUGIN.name}
      tagline={`Reverse Engineer Anything ${REA_PLUGIN.version} · takes apart apps and files`}
      state={state}
      tools={tools}
      on={enabled}
      onToggle={() => updateSettings({ reaPluginEnabled: !enabled })}
      switchTitle={enabled ? 'Stop REA' : 'Start REA'}
    >
      {line ? (
        <p
          data-testid="mcp-builtin-line-rea"
          className={`t-micro leading-snug break-words ${enabled && phase === 'error' ? HINWEIS_TEXT.fehler : HINWEIS_TEXT.ruhig}`}
        >
          {line}
        </p>
      ) : null}
    </BuiltinRow>
  )
}

function CraftServerRow() {
  const enabled = useSettingsStore((s) => craftSetting(s.settings).on)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const { phase, tools } = useCraftRuntime()
  const state: LightState = !enabled ? 'off' : phase === 'on' ? 'connected' : phase === 'starting' ? 'connecting' : 'off'
  return (
    <BuiltinRow
      id="craft"
      name={CRAFT_PLUGIN.name}
      tagline="shows how a website or an app works and helps rebuild it"
      state={state}
      tools={tools}
      on={enabled}
      onToggle={() => updateSettings({ craftPluginEnabled: !enabled })}
      switchTitle={enabled ? 'Stop Craft Anything' : CRAFT_SWITCH_TITLE}
    >
      {enabled
        ? <CraftPluginBody testId="mcp-builtin-craft" />
        : <p data-testid="mcp-builtin-line-craft" className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{BUILTIN_OFF_LINE}</p>}
    </BuiltinRow>
  )
}

export function BuiltinMcpServers() {
  return (
    <div data-testid="mcp-builtin" className="space-y-2">
      <div>
        <p className="t-micro font-medium text-gray-400">Built in</p>
        <p className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{BUILTIN_NOTE}</p>
      </div>
      <ReaServerRow />
      <CraftServerRow />
    </div>
  )
}
