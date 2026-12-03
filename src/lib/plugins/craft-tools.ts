// Craft Anything's access levels, which of its tools a turn is offered, and
// how long one of its calls may take (lib/plugins/craft.ts). Fork addition.
// Free of imports on purpose: lib/tool-selection, lib/tool-timeout and the
// settings types read it.
//
// Craft Anything lists about thirty tools when it starts and hands out the
// rest by toolset (its own enable_toolset). Offered on every turn, as LU
// offers the tools of every other MCP server, those thirty are some 7,000
// tokens of schemas in front of a question that has nothing to do with them.
// So a turn gets them when its words point at Craft Anything, and then every
// tool the server lists at that moment: the list is the server's own staging,
// and a toolset a model enabled is one it means to use. A tool named verbatim
// is offered anyway (lib/tool-selection mentionedToolNames).

/** The serverId Craft Anything's tools carry in the registry. */
export const CRAFT_SERVER_ID = 'plugin:craft-anything'

// ── Access levels ───────────────────────────────────────────────────────────

/**
 * What Craft Anything's tools may run without Craft Anything asking first.
 * It asks before a tool runs code or changes a device, and a server LU starts
 * has no window to ask in. The Rust side turns a level into the server's
 * arguments (commands/plugin_craft.rs, `mcp_args`) and takes nothing else
 * from the WebView. Whatever the level, a call still passes LU's own approval
 * for MCP tools first.
 */
export const CRAFT_ACCESS_LEVELS = ['none', 'websites', 'everything'] as const
export type CraftAccess = (typeof CRAFT_ACCESS_LEVELS)[number]

/** A fresh profile: websites open and are captured, nothing else acts on the
 *  computer. LU's own agents read web pages without asking as well. */
export const CRAFT_ACCESS_DEFAULT: CraftAccess = 'websites'

/** A stored level as one LU knows. A word it does not know is the narrowest
 *  level, never a wider one. */
export function craftAccess(value: unknown): CraftAccess {
  return (CRAFT_ACCESS_LEVELS as readonly unknown[]).includes(value) ? (value as CraftAccess) : 'none'
}

/**
 * The switch and the level as a profile holds them. A profile from before
 * the plugin holds neither and gets what a fresh one gets: the plugin on, at
 * the default level. Only a real `false` is off.
 */
export function craftSetting(s: { craftPluginEnabled?: unknown; craftPluginAccess?: unknown }): { on: boolean; access: CraftAccess } {
  return {
    on: s.craftPluginEnabled !== false,
    access: s.craftPluginAccess == null ? CRAFT_ACCESS_DEFAULT : craftAccess(s.craftPluginAccess),
  }
}

// ── Which turn gets the tools ───────────────────────────────────────────────

/** Named outright. "Clean room" is its name for how it works. */
const NAMED = /craft[\s-]?anything|clean[\s-]?room/
/** Asked to make a copy of something that exists, which is its second half. */
const COPY = /\b(clone|recreate|re-create|remake|replicate)\b[^.?!\n]{0,60}?\b(web ?sites?|web ?pages?|web ?apps?|landing pages?|sites?|games?|apps?)\b/g
/** "git clone", "clone the repo of the app", "clone the app repo": git's word. */
const GIT_BEFORE = /\bgit\s*$/
const GIT_WITHIN = /\b(git|repo|repos|repository|branch|fork)\b/
const GIT_AFTER = /^('s)?\s*(repo|repos|repository|branch|fork)\b/
/** Asked how a website works. */
const HOW_A_SITE_WORKS = /\bhow (does|do|is|are|was|were)\b[^.?!\n]{0,80}\b(web ?sites?|web ?pages?|web ?apps?|sites?)\b[^.?!\n]{0,80}\b(work|works|built|made|put together)\b/

/** Whether these words (a message, or the conversation's last few) are about
 *  what Craft Anything does. */
export function craftTurn(text: string): boolean {
  const msg = text.toLowerCase()
  if (NAMED.test(msg) || HOW_A_SITE_WORKS.test(msg)) return true
  for (const m of msg.matchAll(COPY)) {
    const end = m.index + m[0].length
    const gits = GIT_BEFORE.test(msg.slice(Math.max(0, m.index - 6), m.index))
      || GIT_WITHIN.test(m[0])
      || GIT_AFTER.test(msg.slice(end, end + 16))
    if (!gits) return true
  }
  return false
}

/** What LU needs of a tool to decide. Its schema is `inputSchema` in the
 *  registry and `parameters` where a tool is written into a prompt. */
export interface CraftSized {
  name: string
  description?: string
  inputSchema?: unknown
  parameters?: unknown
}

/** What a tool costs a prompt, in characters of its name, text and schema. */
export function craftToolSize(tool: CraftSized): number {
  return tool.name.length + (tool.description?.length ?? 0) + JSON.stringify(tool.inputSchema ?? tool.parameters ?? {}).length
}

/**
 * What a turn's Craft Anything tools may cost together, in characters. The
 * tools it starts with are about 26,000 (measured on 0.6.1), its Websites
 * toolset 9,000 more and its Projects toolset 28,000, and those three fit.
 * With Deep mode on, the toolset for native programs alone is larger than
 * all of them; past this size a turn keeps the tools its words point at.
 */
export const CRAFT_TOOLS_BUDGET = 72_000

/** The tools every Craft Anything turn needs: the two that hand out toolsets
 *  and the ones that keep its targets, evidence and notes. */
function isEssential(name: string): boolean {
  return name === 'list_toolsets' || name === 'enable_toolset' || name.startsWith('core_')
}

/** A word without its plural s, so "strings" in a message meets a tool's
 *  "string" and the other way round. */
function stem(word: string): string {
  return word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word
}

/** The words of a tool's name after its prefix: web_site_open is site, open. */
function nameWords(name: string): string[] {
  return name.split('_').slice(1).filter((w) => w.length >= 4).map(stem)
}

/**
 * The names of Craft Anything's tools this turn is offered. None when the
 * words are about something else. Otherwise all of `tools`, or, past
 * CRAFT_TOOLS_BUDGET, the essential ones, then the ones the words name, then
 * the rest in the server's order for as long as they fit.
 */
export function craftToolsFor(text: string, tools: readonly CraftSized[]): string[] {
  if (tools.length === 0 || !craftTurn(text)) return []
  const msg = text.toLowerCase()
  const sized = tools.map((t, at) => ({ name: t.name, at, size: craftToolSize(t) }))
  if (sized.reduce((sum, t) => sum + t.size, 0) <= CRAFT_TOOLS_BUDGET) return sized.map((t) => t.name)
  // Whole words: "thing" is not named by a message that says "anything".
  const said = new Set(msg.split(/[^a-z0-9]+/).filter(Boolean).map(stem))
  const rank = (name: string) => (isEssential(name) ? 2 : nameWords(name).some((w) => said.has(w)) ? 1 : 0)
  const order = [...sized].sort((a, b) => rank(b.name) - rank(a.name) || a.at - b.at)
  const keep = new Set<string>()
  let left = CRAFT_TOOLS_BUDGET
  for (const t of order) {
    if (t.size > left) continue
    keep.add(t.name)
    left -= t.size
  }
  return sized.filter((t) => keep.has(t.name)).map((t) => t.name)
}

// ── How long a call may take ────────────────────────────────────────────────

/**
 * How long LU waits for one call before it tells the server to cancel it.
 * A capture of a whole site or a build command takes minutes, far past the
 * minute a tool call gets otherwise (lib/tool-timeout). Craft Anything ends
 * a build command after ten minutes unless told otherwise; one minute more
 * here lets the tool's own answer arrive first.
 */
export const CRAFT_CALL_WAIT_MS = 11 * 60_000
/** Craft Anything takes limits of up to two hours; LU waits no longer. */
export const CRAFT_CALL_WAIT_MAX_MS = 2 * 60 * 60_000 + 60_000

/** The wait for one call. A call that sets its own limit (`timeout_secs` of
 *  a build command, `wait_minutes` of a check) gets that plus a minute. */
export function craftCallWaitMs(args: Record<string, unknown> | undefined): number {
  const secs = Number(args?.timeout_secs)
  const mins = Number(args?.wait_minutes)
  const own = Number.isFinite(secs) && secs > 0 ? secs * 1000 : Number.isFinite(mins) && mins > 0 ? mins * 60_000 : 0
  return Math.min(Math.max(CRAFT_CALL_WAIT_MS, own + 60_000), CRAFT_CALL_WAIT_MAX_MS)
}

/** The names LU has registered for Craft Anything right now. Kept here, where
 *  lib/tool-timeout can ask without reaching for the registry. */
const live = new Set<string>()

export function setCraftToolNames(names: Iterable<string>): void {
  live.clear()
  for (const name of names) live.add(name)
}

export function isCraftTool(name: string): boolean {
  return live.has(name)
}

/**
 * `defs` without the Craft Anything tools this turn is not offered. For the
 * two lists a model gets whole: Code hands a hosted model its catalog as it
 * is, and writes every tool into the prompt of a model that has no tool
 * calls. Without this, thirty schemas (some 7,000 tokens) rode along on every
 * step of every coding run, paid for on each one. A tool named verbatim
 * stays, as everywhere.
 */
export function gateCraftTools<T extends CraftSized>(defs: T[], text: string): T[] {
  const craft = defs.filter((t) => live.has(t.name))
  if (craft.length === 0) return defs
  const keep = new Set(craftToolsFor(text, craft))
  const msg = text.toLowerCase()
  return defs.filter((t) => !live.has(t.name) || keep.has(t.name) || msg.includes(t.name.toLowerCase()))
}
