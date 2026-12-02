// REA-Prompts (fork addition): the 26 skill packs of github.com/JoasASantos/
// REA-Prompts (MIT), bundled under skills/rea-prompts/ and installed into the
// skill store on first start, so the agent knows them next to REA itself.
//
// Installed once per bundle version: a skill the user turns off stays off, and
// one the user removes is not put back.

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
export function seedReaSkills(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, files?: Record<string, string>): number {
  let seen: string | null = null
  try { seen = storage.getItem(SEEDED_KEY) } catch { /* private window */ }
  if (seen === REA_SKILLS_BUNDLE) return 0
  const store = useSkillStore.getState()
  let added = 0
  for (const s of bundledReaSkills(files)) {
    if (store.skills.some((x) => x.name === s.name)) continue
    if (store.addSkill({ ...s, status: 'active', source: 'import' })) added++
  }
  try { storage.setItem(SEEDED_KEY, REA_SKILLS_BUNDLE) } catch { /* next start tries again */ }
  return added
}
