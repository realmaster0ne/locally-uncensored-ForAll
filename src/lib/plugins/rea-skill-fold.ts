// REA-Prompts in the agent's prompt (fork addition).
//
// The bundled packs used to be listed one line each in every agent prompt,
// whatever the task: 25 packs and their index, 26 of the 30 lines the prompt
// has for skills. That cost every run about a thousand tokens of prompt, and
// the fifth skill the user saved after them was never shown to the model.
//
// The packs bring an index of their own (reap-prompts) that names every pack.
// So the prompt lists the user's own skills first and then the index alone.
// skill_view still opens every pack by name, and a user who removed or turned
// off the index keeps one line per pack, as before.
//
// Kept apart from rea-skills.ts on purpose: that file bundles the text of
// every pack, and this one is read on the way to every agent prompt.

export const REA_INDEX_SKILL = 'reap-prompts'

/** The packs the index names: `reap-07-firmware-and-embedded`, the tips and
 *  the wildcard. Held against the bundled files by a test. */
export const REA_PACK_NAME = /^reap-(\d{2}-[a-z0-9-]+|prompt-writing-tips|wildcard)$/

interface Listed { name: string; description: string }

/** What the prompt lists, at most `max` lines. Pure. */
export function foldReaPacks(skills: ReadonlyArray<Listed>, max: number): Listed[] {
  const index = skills.find((s) => s.name === REA_INDEX_SKILL)
  const packs = skills.filter((s) => REA_PACK_NAME.test(s.name))
  if (!index || packs.length === 0) return skills.slice(0, max)
  const own = skills.filter((s) => s !== index && !REA_PACK_NAME.test(s.name))
  return [
    ...own.slice(0, Math.max(0, max - 1)),
    // Under 100 characters: the prompt cuts a description there.
    { name: index.name, description: `Index of ${packs.length} reverse-engineering prompt packs (apps, games, firmware, malware). Open it first.` },
  ]
}
