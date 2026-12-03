// What a model gets of Craft Anything's tools and results, and which calls LU
// does not pass on (lib/plugins/craft.ts). Fork addition.
//
// Craft Anything asks its person before a tool runs code or changes a device,
// keeps what a project may do without asking in its settings, and spends on
// generated pictures only inside a budget its person set. Its MCP server also
// offers the tools that change all of that, because the coding agents it is
// made for sit beside its own window, where its person sees what they do. A
// model in LU has no such window. So the tools that move Craft Anything's own
// limits stay with its person: LU does not hand them to a model, and it
// refuses the few calls that would do the same through another tool.

import type { MCPToolDefinition } from '../../api/mcp/types'
import { asString, isRecord, prop } from '../../types/json-guards'
import type { CraftAccess } from './craft-tools'

/**
 * Tools of the server LU never registers, in any toolset.
 *
 * `settings_set` is the reason this list exists. It writes any key of Craft
 * Anything's settings and does not ask first, the key that makes Craft
 * Anything ask before a tool runs among them (measured on 0.6.1: a tool that
 * answered `consent_required` ran after one such call). LU's access levels
 * stand on that setting, so it is not a model's to change; neither is Deep
 * mode, nor which program an engine's name points at.
 */
export const CRAFT_HIDDEN_TOOLS: ReadonlySet<string> = new Set([
  // A question or an approval card in Craft Anything's own window, and the
  // call waits for it. A model in LU asks in the chat.
  'core_person_ask',
  'core_action_approve',
  // Craft Anything's settings, and what a project may do without asking.
  'settings_set',
  'project_approvals_set',
  'project_questions_set',
  'ai_model_set',
  'ai_model_options_set',
  // A key does not travel through a chat.
  'assets_key_set',
  'assets_key_remove',
  // They add programs for Craft Anything to start, or write the settings
  // files of other apps.
  'plugins_add',
  'plugins_remove',
  'plugins_refresh',
  'setup_apply',
  'setup_uninstall',
])

/** How much of the server's own instructions rides along with list_toolsets. */
const INSTRUCTIONS_MAX = 2000

/**
 * One tool as LU offers it to a model. The schema loses what only a schema
 * validator reads (`$schema`, the type's Rust name as `title`), `enable_toolset`
 * loses its "all" (323 schemas at once, see craftCallRefusal), and the
 * server's instructions for its client, for which LU has no other place, go
 * with the tool every Craft Anything turn starts from.
 */
export function craftToolForModel(tool: MCPToolDefinition, instructions = ''): MCPToolDefinition {
  const { $schema: _schema, title: _title, ...rest } = tool.inputSchema as unknown as Record<string, unknown>
  const schema: Record<string, unknown> = { ...rest, required: Array.isArray(rest.required) ? rest.required : [] }
  let description = tool.description
  if (tool.name === 'enable_toolset') {
    const props = isRecord(schema.properties) ? schema.properties : {}
    const toolset = props.toolset
    if (isRecord(toolset) && Array.isArray(toolset.enum)) {
      schema.properties = {
        ...props,
        toolset: { ...toolset, enum: toolset.enum.filter((id) => id !== 'all'), description: 'A toolset id from list_toolsets.' },
      }
    }
  }
  const guide = instructions.trim().slice(0, INSTRUCTIONS_MAX)
  if (tool.name === 'list_toolsets' && guide) description = `${description}\n\nHow Craft Anything is used: ${guide}`
  return { ...tool, description, inputSchema: schema as unknown as MCPToolDefinition['inputSchema'] }
}

/** The tools of one `tools/list` answer that LU registers, as a model gets them. */
export function craftOffered(tools: readonly MCPToolDefinition[], instructions = ''): MCPToolDefinition[] {
  return tools.filter((t) => !CRAFT_HIDDEN_TOOLS.has(t.name)).map((t) => craftToolForModel(t, instructions))
}

/** A model's yes, as a boolean or as the word some local models write. */
function saysYes(value: unknown): boolean {
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true')
}

/**
 * The sentence a model gets instead of a result when LU does not pass a call
 * on, or null. These calls would give an approval, or raise what a project
 * may spend, in the person's name, or read the person's own browser.
 */
export function craftCallRefusal(name: string, args: unknown): string | null {
  const a = isRecord(args) ? args : {}
  if (name === 'enable_toolset' && asString(a.toolset)?.trim().toLowerCase() === 'all') {
    return 'Craft Anything\'s toolsets are enabled one at a time in LU, so this call was not run. Call list_toolsets and enable the one this task needs.'
  }
  if (name === 'project_inbox_answer' && (saysYes(a.allow) || saysYes(a.always))) {
    return 'An approval in Craft Anything is the person\'s to give, so this call was not run. Tell them what is waiting; they answer it in Craft Anything. The answer to a question (choice or text) can be passed on with this tool.'
  }
  if (name === 'project_assets_allow' && saysYes(a.allow)) {
    return 'Whether a project may spend on generated pictures and models is switched on by the person in Craft Anything, so this call was not run. Without `allow` this tool reads the setting.'
  }
  if (name === 'project_assets_budget' && a.budget_usd != null) {
    return 'What a project may spend on generated pictures and models is set by the person in Craft Anything, so this call was not run. Without `budget_usd` this tool reads it.'
  }
  if (name === 'rebuild_start' && saysYes(a.generate_assets)) {
    return 'Paid pictures and models for a build are switched on by the person in Craft Anything, so this call was not run. Start the build without `generate_assets`.'
  }
  // A website tool pointed at a browser the person started themselves reads
  // that browser's tabs, and those carry the person's sign-ins. The tools for
  // an Electron app take the same argument and stay as they are: that is an
  // app the person started to have it examined.
  const endpoint = a.cdp_endpoint
  if (name.startsWith('web_') && (typeof endpoint === 'number' || (typeof endpoint === 'string' && endpoint.trim() !== ''))) {
    return 'A browser the person started themselves, with their sign-ins in it, is not handed to a model from inside LU, so this call was not run. Without `cdp_endpoint` this tool looks at the private browser that web_site_open starts.'
  }
  return null
}

/** What the model gets where LU itself is the target (lib/plugins/rea.ts,
 *  reaGuard: the same check, with a sentence that names this plugin). */
export const CRAFT_LU_TARGET_REFUSAL
  = 'Craft Anything is not pointed at LU itself from inside LU (its app, its helper programs, lu-labs.ai or LU Cloud), so this call was not run; any other program or site works as usual.'

/** Above this a result is cut here, so the note on how to go on survives. */
export const CRAFT_RESULT_MAX = 40_000

/**
 * What LU adds to a refusal of Craft Anything's. Its own remedy is written
 * for a person at its window ("Approve it when asked", "`settings_set
 * deep_mode true`"); a model in LU can do neither, and without a word from LU
 * it tried the same call again.
 */
function refusalNote(text: string, access: CraftAccess): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const error = prop(parsed, 'error')
  const code = asString(prop(error, 'code'))
  const reason = asString(prop(prop(error, 'details'), 'reason'))
  if (code === 'consent_required') {
    return access === 'none'
      ? 'LU: Craft Anything is set to run nothing here. The person can allow this under Plugins, Craft Anything: the level Websites for opening and capturing sites, Everything for the rest. A model cannot change the level. Tell them which tool needs it and why.'
      : 'LU: Craft Anything wants its person\'s OK for this, in Craft Anything itself. A model cannot give it. Tell them what is waiting.'
  }
  if (code === 'feature_missing' && reason === 'restricted_mode') {
    return 'LU: at the level Websites only the tools that open and capture sites run. The person can choose Everything under Plugins, Craft Anything. A model cannot change the level.'
  }
  if (code === 'feature_missing' && reason === 'clean_room') {
    return 'LU: Clean room or Deep mode is the person\'s choice, and settings_set is not offered here. They switch Deep mode on in Craft Anything (its title bar or Settings), then switch this plugin off and on under Plugins.'
  }
  return null
}

/**
 * A result as LU hands it to a model: Craft Anything's own text, with LU's
 * note where it refused, cut at CRAFT_RESULT_MAX. The server already keeps a
 * response inside a budget and hands back a summary of a larger record
 * (commands/plugin_craft.rs), so the cut is for the answer that is long all
 * the same.
 */
export function craftResultForModel(text: string, access: CraftAccess): string {
  const note = refusalNote(text, access)
  if (note) return `${text}\n\n[${note}]`
  if (text.length <= CRAFT_RESULT_MAX) return text
  const id = /"evidence_id"\s*:\s*"([^"\\]{1,200})"/.exec(text)?.[1]
  return text.slice(0, CRAFT_RESULT_MAX)
    + `\n\n[LU cut this result at ${CRAFT_RESULT_MAX} of ${text.length} characters.`
    + (id
      ? ` Craft Anything keeps the whole record as ${id}: read it in parts with core_evidence_browse.]`
      : ' Ask the tool for a summary or a smaller page for the rest.]')
}
