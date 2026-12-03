// Craft Anything running (lib/plugins/craft.ts). Fork addition. The switch
// under Plugins (settings.craftPluginEnabled) starts and stops its MCP server,
// the level beside it (settings.craftPluginAccess) says what its tools may
// run, and while it runs its tools are in the registry. A start goes: is the
// program installed, start it, shake hands, read the tools. Each step that
// fails says why in the row.

import { toolRegistry } from '../../api/mcp/tool-registry'
import type { MCPToolDefinition } from '../../api/mcp/types'
import { isTauri } from '../../api/backend'
import { errorText, prop } from '../../types/json-guards'
import { CRAFT_PLUGIN, tauriCraftBridge, type CraftBridge } from './craft'
import { CraftClient, craftExitText } from './craft-client'
import { CRAFT_LU_TARGET_REFUSAL, craftCallRefusal, craftOffered, craftResultForModel } from './craft-model'
import { CRAFT_OFF as OFF, useCraftRuntime } from './craft-state'
import { setCraftToolNames, type CraftAccess } from './craft-tools'
import { reaGuard } from './rea'

export { useCraftRuntime, type CraftPhase } from './craft-state'

let client: CraftClient | null = null
/** Bumped by every start and stop, so a start that a stop overtook gives up. */
let turn = 0

/** Take the running client out of the registry and hand it back to be stopped. */
function detach(): CraftClient | null {
  const was = client
  client = null
  toolRegistry.unregisterServer(CRAFT_PLUGIN.serverId)
  setCraftToolNames([])
  return was
}

/** Put one tool list of `next` into the registry. Returns how many tools. */
function register(next: CraftClient, tools: MCPToolDefinition[], access: CraftAccess): number {
  const offered = craftOffered(tools, next.instructions)
  // A toolset that left the list takes its tools along.
  toolRegistry.unregisterServer(CRAFT_PLUGIN.serverId)
  toolRegistry.registerExternal(
    CRAFT_PLUGIN.serverId,
    offered,
    async (name: string, args: Record<string, unknown>, signal?: AbortSignal) => {
      // Approvals and spending stay with the person (craft-model.ts).
      const refusal = craftCallRefusal(name, args)
      if (refusal) return refusal
      // LU itself is not a target, as for REA.
      if (await reaGuard(args)) return CRAFT_LU_TARGET_REFUSAL
      try {
        const result = await next.callTool(name, args, signal)
        return craftResultForModel(result.text, access)
      } catch (err) {
        // The run's Stop stays an abort; the registry reads it by its name.
        if (err instanceof Error && err.name === 'AbortError') throw err
        // As a result in these words, not as a thrown error: the registry
        // runs a call a second time when its error reads like a passing
        // fault ("timed out"), and a failed site capture or build command
        // does not ask for a second one.
        return `${CRAFT_PLUGIN.name} failed: ${errorText(err) || 'it gave no reason.'}`
      }
    },
    CRAFT_PLUGIN.name,
  )
  setCraftToolNames(offered.map((t) => t.name))
  return offered.length
}

/** Ask the running server whether it works in Clean room, for the row. */
async function readMode(next: CraftClient): Promise<void> {
  try {
    const { text, isError } = await next.callTool('core_session_show', {})
    if (isError || client !== next) return
    const clean = prop(prop(JSON.parse(text.split('\n', 1)[0]), 'result'), 'clean_room')
    if (typeof clean === 'boolean') useCraftRuntime.setState({ cleanRoom: clean })
  } catch {
    // The row does without the mode.
  }
}

/** Start the server at `access`. `bridge` is the Rust side; a test hands in
 *  its own. A server that already runs is stopped first. */
export async function startCraft(access: CraftAccess, bridge?: CraftBridge): Promise<void> {
  const mine = ++turn
  const set = useCraftRuntime.setState
  const was = detach()
  if (!bridge && !isTauri()) {
    set({ ...OFF, phase: 'error', error: 'Craft Anything runs in the desktop app.' })
    return
  }
  const rust = bridge ?? tauriCraftBridge()
  set({ ...OFF, phase: 'starting', access })
  try {
    await was?.disconnect()
    const status = await rust.status()
    if (mine !== turn) return
    if (!status.found) {
      set({ phase: 'missing' })
      return
    }
    set({ program: status.program })
    const next: CraftClient = new CraftClient(rust, access, {
      // The process ended on its own: its tools go, and the row says so.
      onExit: (code, stderr) => {
        if (client !== next) return
        detach()
        set({ phase: 'error', tools: 0, error: `${craftExitText(code, stderr)} Switch it off and on to start it again.` })
      },
      // A toolset was enabled: the registry follows the server's list.
      onTools: (tools) => {
        if (client !== next) return
        set({ tools: register(next, tools, access) })
      },
    })
    const tools = await next.connect()
    if (mine !== turn) {
      await next.disconnect()
      return
    }
    client = next
    set({ phase: 'on', tools: register(next, tools, access), error: null, program: next.program || status.program, version: next.version })
    void readMode(next)
  } catch (err) {
    if (mine !== turn) return
    set({ phase: 'error', tools: 0, error: errorText(err) || 'Craft Anything did not start.' })
  }
}

export async function stopCraft(): Promise<void> {
  turn++
  const was = detach()
  useCraftRuntime.setState({ ...OFF })
  await was?.disconnect()
}

/** Follow the switch and the level: on starts the server at that level (a
 *  changed level starts it again), off stops it. */
export function syncCraftPlugin(enabled: boolean, access: CraftAccess, bridge?: CraftBridge): Promise<void> {
  return enabled ? startCraft(access, bridge) : stopCraft()
}
