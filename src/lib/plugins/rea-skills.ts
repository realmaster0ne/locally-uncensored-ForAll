// REA-Prompts (fork addition): the 26 skill packs of github.com/JoasASantos/
// REA-Prompts (MIT), bundled under skills/rea-prompts/ and installed into the
// skill store on first start, so the agent knows them next to REA itself.
//
// Installed once per bundle version: a skill the user turns off stays off, and
// one the user removes is not put back.
//
// The mark of that lives in the skill store itself (`reaBundle`). It used to
// be a key of its own, which no backup carried. After a lost WebView profile
// the start installed the packs and set the mark, then the restore put the
// skills of the backup back over them. With a backup from before the packs,
// the packs were gone and the mark said they were installed, for good. Kept in
// the store, the mark comes back with exactly the skills it describes.

import { parseSkillMd, useSkillStore } from '../../stores/skillStore'

/** Bump when the bundled files change, so new packs get installed. */
export const REA_SKILLS_BUNDLE = 'rea-prompts@9756618'
const SEEDED_KEY = 'lu-rea-skills-seeded'

const FILES = import.meta.glob('../../../skills/rea-prompts/*/SKILL.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/** The bundled packs, parsed; files that do not parse are skipped. */
export function bundledReaSkills(files: Record<string, string> = FILES): { name: string; description: string; body: string }[] {
  return Object.keys(files)
    .sort()
    .map((k) => parseSkillMd(files[k]))
    .filter((s): s is NonNullable<typeof s> => s !== null)
}

/** Install the bundled packs that are new since the last bundle. Returns how many were added. */
export function seedReaSkills(storage: Pick<Storage, 'getItem'> = localStorage, files?: Record<string, string>): number {
  const store = useSkillStore.getState()
  if (store.reaBundle === REA_SKILLS_BUNDLE) return 0
  const bundled = bundledReaSkills(files)
  // The mark of an earlier build. It is believed only while one of the packs
  // is still there: a start that carries the mark and none of the 26 is the
  // lost install described above, and it gets the packs back.
  let legacy: string | null = null
  try { legacy = storage.getItem(SEEDED_KEY) } catch { /* private window */ }
  if (store.reaBundle === undefined && legacy === REA_SKILLS_BUNDLE
    && bundled.some((b) => store.skills.some((x) => x.name === b.name))) {
    useSkillStore.setState({ reaBundle: REA_SKILLS_BUNDLE })
    return 0
  }
  let added = 0
  for (const s of bundled) {
    if (store.skills.some((x) => x.name === s.name)) continue
    if (store.addSkill({ ...s, status: 'active', source: 'import' })) added++
  }
  useSkillStore.setState({ reaBundle: REA_SKILLS_BUNDLE })
  return added
}
