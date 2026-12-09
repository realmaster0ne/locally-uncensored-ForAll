// Ponytail (fork addition): four skills of github.com/DietrichGebert/ponytail
// (MIT), bundled under skills/ponytail/ and installed into the skill store on
// first start, so every agent (Chat, Code, Swarm) can open them with
// skill_view: lazy senior dev mode, a review of a change, an audit of a whole
// repository, and the ledger of `shortcut:` comments.
//
// Installed once per bundle version, like the REA packs (rea-skills.ts): a
// skill the user turns off stays off, one the user removes is not put back,
// and one the user already has under the same name is kept. The mark lives in
// the skill store, so it travels with the skills through a backup.

import { parseSkillMd, useSkillStore } from '../../stores/skillStore'

/** Bump when the bundled files change, so new skills get installed. */
export const PONYTAIL_SKILLS_BUNDLE = 'ponytail@ebd8654'

const FILES = import.meta.glob('../../../skills/ponytail/*/SKILL.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/** The bundled skills, parsed; files that do not parse are skipped. */
export function bundledPonytailSkills(files: Record<string, string> = FILES): { name: string; description: string; body: string }[] {
  return Object.keys(files)
    .sort()
    .map((k) => parseSkillMd(files[k]))
    .filter((s): s is NonNullable<typeof s> => s !== null)
}

/** Install the bundled skills that are new since the last bundle. Returns how many were added. */
export function seedPonytailSkills(files?: Record<string, string>): number {
  const store = useSkillStore.getState()
  if (store.ponytailBundle === PONYTAIL_SKILLS_BUNDLE) return 0
  let added = 0
  for (const s of bundledPonytailSkills(files)) {
    if (store.skills.some((x) => x.name === s.name)) continue
    if (store.addSkill({ ...s, status: 'active', source: 'import' })) added++
  }
  useSkillStore.setState({ ponytailBundle: PONYTAIL_SKILLS_BUNDLE })
  return added
}
