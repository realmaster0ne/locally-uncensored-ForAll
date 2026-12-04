/**
 * Which agent profile a run gets (C59 A2).
 *
 * - 'tiny'    Small-Model Mode, switched on by the user: the lean prompt, six
 *             tools, results cut to 1 500 characters. Built for 3–8B models.
 * - 'compact' a local model of up to ~35B, automatically: the normal prompt,
 *             a short tool list with one-line descriptions plus tool_search,
 *             results capped at 16 000 characters.
 * - 'full'    everything else, cloud and big local models: unchanged,
 *             unless the whole tool catalogue would take more than a quarter
 *             of the run's window: then 'compact' (catalogCrowdsWindow).
 *
 * Why automatic: Small-Model Mode is off by default (lib/constants.ts) and a
 * user with a 9B model never finds it, so a 9B saw the same ~5k tokens of
 * tool schemas as a cloud model (useAgentChat measured 17 tools ≈ 4.9k
 * tokens). The harness study of Fan et al. 2026 (arXiv 2609.20804) and
 * RAG-MCP both find that weaker models pick tools better from a short list.
 * 'tiny' stays as it was: it is the user's explicit choice.
 */

export type AgentProfile = 'tiny' | 'compact' | 'full'

/** Above this many billion parameters a local model gets the full profile. */
export const COMPACT_MAX_PARAMS_B = 35

/**
 * The tool list of a compact run, before tool_search and unlocked tools.
 * 8 was too few: the four always-on tools plus a semantic ranking left
 * shell_execute out of "rename these photos", and the 9B tried file_edit on
 * the folder and then searched the web 25 times for "mv" (C59 bench). Ten
 * holds the four, the local trio and the web pair, with one slot to spare.
 */
export const COMPACT_MAX_TOOLS = 10

/**
 * The keyword router's picks that a compact list keeps before the semantic
 * ranking fills the rest: the tools for working on this computer, then the
 * web. Only names the keyword router chose are moved forward, so a pure file
 * task never gets the web pair this way and a web question keeps both halves.
 */
export const COMPACT_PREFER: readonly string[] = [
  'shell_execute', 'file_list', 'file_search', 'web_search', 'web_fetch', 'web_research',
]

/** A tool result in a compact run: about 4k tokens, an eighth of a 32k window. */
export const COMPACT_RESULT_CHARS = 16_000

/**
 * Billions of parameters as the model's name or its metadata says, or null.
 * A mixture of experts counts with its total (30B-A3B → 30): memory and
 * knowledge follow the total, and the profile is about the model's skill,
 * not its speed.
 */
export function paramsBillions(name: string, parameterSize?: string | null): number | null {
  const fromMeta = parameterSize?.match(/(\d+(?:\.\d+)?)\s*B/i)
  if (fromMeta) return Number(fromMeta[1])
  // The last path segment carries the size; a repo owner like "Qwen3.5" must
  // not be read as 3.5B, so a size needs a B right after the number.
  const tail = name.split(/[/:]/).slice(-2).join(' ')
  const all = [...tail.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s?[bB](?![a-z0-9])/gi)].map((m) => Number(m[1]))
  const sizes = all.filter((n) => n > 0 && n < 2000)
  return sizes.length ? Math.max(...sizes) : null
}

export interface ProfileInput {
  /** settings.smallModelMode */
  smallModelMode?: boolean
  /** settings.agentCompactAuto; undefined counts as on. */
  compactAuto?: boolean
  /** The model runs on this machine (agents/model-locality). */
  local: boolean
  modelName: string
  parameterSize?: string | null
  /** The window of this run in tokens, when known (0 or unset: unknown). */
  windowTokens?: number
  /** What the whole tool catalogue of this run would cost per step, in tokens. */
  catalogTokens?: number
}

/**
 * The share of the window the whole tool catalogue may take before a run gets
 * the compact profile, whatever the model (fork, 04.12.2026).
 *
 * Measured on the owner's PC: an Agent run on a cloud model with a 25K window
 * offered all 81 tools. Their schemas took most of the window, the messages
 * were left the 4k floor, the size check before sending failed on every step
 * and the step went out with the whole run instead: 44k tokens a step, 2.0M
 * in 48 steps, and the summary in the middle of the run had nothing to
 * summarise. With a quarter of the window for the tools, three quarters stay
 * for the task, and the short list still reaches every tool through
 * tool_search.
 */
export const CATALOG_WINDOW_SHARE = 0.25

/** Would the whole catalogue take more than its share of this window? */
export function catalogCrowdsWindow(catalogTokens: number | undefined, windowTokens: number | undefined): boolean {
  if (!(typeof windowTokens === 'number' && Number.isFinite(windowTokens) && windowTokens > 0)) return false
  if (!(typeof catalogTokens === 'number' && Number.isFinite(catalogTokens) && catalogTokens > 0)) return false
  return catalogTokens > windowTokens * CATALOG_WINDOW_SHARE
}

export function agentProfileFor(input: ProfileInput): AgentProfile {
  if (input.smallModelMode) return 'tiny'
  // Not a question of the model's skill but of room, so it holds for a cloud
  // model too, and the switch for local models does not turn it off.
  if (catalogCrowdsWindow(input.catalogTokens, input.windowTokens)) return 'compact'
  if (input.compactAuto === false || !input.local) return 'full'
  const b = paramsBillions(input.modelName, input.parameterSize)
  // Unknown size on this machine: compact. Most local models are small, and a
  // big one with a short list still reaches everything through tool_search.
  return b === null || b <= COMPACT_MAX_PARAMS_B ? 'compact' : 'full'
}

/** How many characters of one tool result go back to the model. */
export function resultCharsFor(profile: AgentProfile): number {
  return profile === 'tiny' ? 1500 : profile === 'compact' ? COMPACT_RESULT_CHARS : 60000
}
