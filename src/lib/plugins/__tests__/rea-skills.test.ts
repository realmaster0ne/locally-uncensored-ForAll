import { beforeEach, describe, expect, it } from 'vitest'
import { bundledReaSkills, seedReaSkills, REA_SKILLS_BUNDLE } from '../rea-skills'
import { useSkillStore } from '../../../stores/skillStore'

const mem = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
}

beforeEach(() => useSkillStore.setState({ skills: [], proposals: [] }))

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
    expect(storage.getItem('lu-rea-skills-seeded')).toBe(REA_SKILLS_BUNDLE)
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
