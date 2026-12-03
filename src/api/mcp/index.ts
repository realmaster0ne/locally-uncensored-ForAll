// MCP Tool System — entry point

export { toolRegistry, ToolRegistry } from './tool-registry'
export { registerBuiltinTools } from './builtin-tools'
export type { MCPToolDefinition, ToolCategory, PermissionLevel, PermissionMap, MCPServerConfig } from './types'
export { DEFAULT_PERMISSIONS } from './types'

// Initialize: register all built-in tools on import
import { toolRegistry } from './tool-registry'
import { registerBuiltinTools } from './builtin-tools'

registerBuiltinTools(toolRegistry)

// Computer control is off unless the user turns it on, and a tool that is off
// is not in the catalog at all: not in a prompt, not in a request, not in a
// sub-agent's list. The store decides, now and on every change.
import { useComputerStore } from '../../stores/computerStore'
import { syncComputerUseTool } from './computer-use-registration'

syncComputerUseTool(toolRegistry, useComputerStore.getState().enabled)
useComputerStore.subscribe((state, before) => {
  if (state.enabled !== before.enabled) syncComputerUseTool(toolRegistry, state.enabled)
})

// REA (lib/plugins/rea.ts): its server runs while its switch under Plugins is
// on, from the start of the app and on every change of the switch.
// Loaded in the desktop app only, where there is a process to start.
import { useSettingsStore } from '../../stores/settingsStore'
import { isTauri } from '../backend'

const syncRea = (on: boolean) =>
  void import('../../lib/plugins/rea-runtime').then((m) => m.syncReaPlugin(on))
if (isTauri()) {
  if (useSettingsStore.getState().settings.reaPluginEnabled) syncRea(true)
  useSettingsStore.subscribe((state, before) => {
    const on = state.settings.reaPluginEnabled === true
    if (on !== (before.settings.reaPluginEnabled === true)) syncRea(on)
  })
}

// Craft Anything (lib/plugins/craft.ts, fork addition): its server runs while
// its switch under Plugins is on, at the level beside the switch, from the
// start of the app and on every change of either. A changed level starts the
// server again at the new one. On a computer only: a phone has no program
// to start.
// From the leaf: a test that stands in for api/backend need not know phones.
import { isMobile } from '../../lib/device-kind'
import { craftSetting, type CraftAccess } from '../../lib/plugins/craft-tools'

const syncCraft = (on: boolean, access: CraftAccess) =>
  void import('../../lib/plugins/craft-runtime').then((m) => m.syncCraftPlugin(on, access))
if (isTauri() && !isMobile()) {
  const first = craftSetting(useSettingsStore.getState().settings)
  if (first.on) syncCraft(true, first.access)
  useSettingsStore.subscribe((state, before) => {
    const now = craftSetting(state.settings)
    const was = craftSetting(before.settings)
    if (now.on !== was.on || (now.on && now.access !== was.access)) syncCraft(now.on, now.access)
  })
}

// The security box (lib/sitebox, fork addition): the connected sites are asked
// for once at the start, so a turn that names one is offered the box's tools
// before its list was ever opened. The same call clears away the sign-ins of
// sites that are gone. Where the box does not exist, nothing is asked.
import { siteBoxExistsHere } from '../../lib/sitebox/sitebox'
import { useSiteBoxStore } from '../../stores/siteBoxStore'

if (siteBoxExistsHere()) void useSiteBoxStore.getState().refresh()
