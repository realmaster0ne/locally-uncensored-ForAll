import { beforeEach, describe, expect, it } from 'vitest'
import { bundledReaSkills, seedReaSkills, REA_SKILLS_BUNDLE } from '../rea-skills'
import { useSkillStore } from '../../../stores/skillStore'

const mem = (init: Record<string, string> = {}) => {
  const m = new Map<string, string>(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
}
/** The mark of the builds before the mark moved into the store. */
const OLD_MARK = { 'lu-rea-skills-seeded': REA_SKILLS_BUNDLE }

beforeEach(() => useSkillStore.setState({ skills: [], proposals: [], reaBundle: undefined }))

describe('bundled REA-Prompts skills', () => {
  it('ships all 26 packs and every one parses', () => {
    const skills = bundledReaSkills()
    expect(skills).toHaveLength(26)
    expect(new Set(skills.map((s) => s.name)).size).toBe(26)
  })

  it('installs them active once, and never puts a removed one back', () => {
    const storage = mem()
    expect(seedReaSkills(storage)).toBe(26)
    expect(useSkillStore.getState().activeSkills()).toHaveLength(26)
    expect(useSkillStore.getState().reaBundle).toBe(REA_SKILLS_BUNDLE)
    // The mark is part of what the store persists, and no key of its own.
    expect(storage.getItem('lu-rea-skills-seeded')).toBeNull()
    const first = useSkillStore.getState().skills[0].name
    useSkillStore.getState().removeSkill(first)
    expect(seedReaSkills(storage)).toBe(0)
    expect(useSkillStore.getState().skills.some((s) => s.name === first)).toBe(false)
  })

  it('keeps a skill the user already has under the same name', () => {
    const name = bundledReaSkills()[0].name
    useSkillStore.getState().addSkill({ name, description: 'mine', body: 'my text', status: 'active', source: 'user' })
    seedReaSkills(mem())
    expect(useSkillStore.getState().skills.find((s) => s.name === name)?.body).toBe('my text')
  })
})

describe('the mark travels with the skills', () => {
  const mine = { name: 'my-own', description: 'Mine', body: 'my text', enabled: true, createdAt: 1, updatedAt: 1, source: 'user' as const }

  it('a restore of skills from before the packs gets the packs: the start before it had set the mark', () => {
    // The start after a lost profile: the packs go in and the mark is set.
    expect(seedReaSkills(mem())).toBe(26)
    // The restore puts the skills of the backup back, and with them their mark: none.
    useSkillStore.setState({ skills: [mine], proposals: [], reaBundle: undefined })
    expect(seedReaSkills(mem())).toBe(26)
    expect(useSkillStore.getState().skills).toHaveLength(27)
    expect(useSkillStore.getState().skills[0]).toEqual(mine)
  })

  it('a restore of skills that had the packs keeps what the user removed', () => {
    seedReaSkills(mem())
    const gone = useSkillStore.getState().skills[3].name
    useSkillStore.getState().removeSkill(gone)
    const backup = JSON.parse(JSON.stringify(useSkillStore.getState())) as { skills: typeof mine[]; reaBundle?: string }
    expect(backup.reaBundle).toBe(REA_SKILLS_BUNDLE)
    // A lost profile: the start installs all 26 again, then the restore answers.
    useSkillStore.setState({ skills: [], proposals: [], reaBundle: undefined })
    seedReaSkills(mem())
    useSkillStore.setState({ skills: backup.skills, proposals: [], reaBundle: backup.reaBundle })
    expect(seedReaSkills(mem())).toBe(0)
    expect(useSkillStore.getState().skills.some((s) => s.name === gone)).toBe(false)
    expect(useSkillStore.getState().skills).toHaveLength(25)
  })

  it('takes over the mark of an earlier build without putting a removed pack back', () => {
    seedReaSkills(mem())
    const gone = useSkillStore.getState().skills[0].name
    useSkillStore.getState().removeSkill(gone)
    // What an earlier build left: the packs in the store, the mark in a key of its own.
    useSkillStore.setState({ reaBundle: undefined })
    expect(seedReaSkills(mem(OLD_MARK))).toBe(0)
    expect(useSkillStore.getState().reaBundle).toBe(REA_SKILLS_BUNDLE)
    expect(useSkillStore.getState().skills.some((s) => s.name === gone)).toBe(false)
  })

  it('an earlier mark with none of the packs left is the lost install, and gets them back', () => {
    useSkillStore.setState({ skills: [mine], proposals: [], reaBundle: undefined })
    expect(seedReaSkills(mem(OLD_MARK))).toBe(26)
    expect(useSkillStore.getState().skills).toHaveLength(27)
  })

  it('an earlier mark of another bundle installs what is missing', () => {
    expect(seedReaSkills(mem({ 'lu-rea-skills-seeded': 'rea-prompts@older' }))).toBe(26)
  })

  it('the mark is saved with the skills', () => {
    seedReaSkills(mem())
    // What the store hands to its storage: the whole state unless it names a part.
    const state = useSkillStore.getState()
    const saved = JSON.parse(JSON.stringify(useSkillStore.persist.getOptions().partialize?.(state) ?? state)) as { reaBundle?: string; skills?: unknown[] }
    expect(saved.reaBundle).toBe(REA_SKILLS_BUNDLE)
    expect(saved.skills).toHaveLength(26)
  })
})
