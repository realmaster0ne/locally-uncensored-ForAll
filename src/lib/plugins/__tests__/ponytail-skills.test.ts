import { beforeEach, describe, expect, it } from 'vitest'
import { bundledPonytailSkills, seedPonytailSkills, PONYTAIL_SKILLS_BUNDLE } from '../ponytail-skills'
import { parseSkillMd, useSkillStore } from '../../../stores/skillStore'
import { renderSkillsSection } from '../../skill-tools'

beforeEach(() => useSkillStore.setState({ skills: [], proposals: [], reaBundle: undefined, ponytailBundle: undefined }))

describe('bundled Ponytail skills', () => {
  it('ships the four skills, each with its whole description', () => {
    const skills = bundledPonytailSkills()
    expect(skills.map((s) => s.name).sort()).toEqual(['ponytail', 'ponytail-audit', 'ponytail-debt', 'ponytail-review'])
    const main = skills.find((s) => s.name === 'ponytail')!
    // The upstream files write the description as a YAML block (`description: >`).
    expect(main.description.startsWith('Lazy senior dev mode: the smallest change')).toBe(true)
    expect(main.body).toContain('# Ponytail')
  })

  it('installs them active once, and never puts a removed one back', () => {
    expect(seedPonytailSkills()).toBe(4)
    expect(useSkillStore.getState().activeSkills()).toHaveLength(4)
    expect(useSkillStore.getState().ponytailBundle).toBe(PONYTAIL_SKILLS_BUNDLE)
    useSkillStore.getState().removeSkill('ponytail-debt')
    expect(seedPonytailSkills()).toBe(0)
    expect(useSkillStore.getState().skills.some((s) => s.name === 'ponytail-debt')).toBe(false)
  })

  it('keeps a skill the user already has under the same name', () => {
    useSkillStore.getState().addSkill({ name: 'ponytail', description: 'mine', body: 'my text', status: 'active', source: 'user' })
    expect(seedPonytailSkills()).toBe(3)
    expect(useSkillStore.getState().skills.find((s) => s.name === 'ponytail')?.body).toBe('my text')
  })

  it('lists them in the agent prompt', () => {
    seedPonytailSkills()
    const section = renderSkillsSection(useSkillStore.getState().activeSkills())
    expect(section).toContain('- ponytail: Lazy senior dev mode')
    expect(section).toContain('- ponytail-review: Quality review of a change')
  })
})

describe('parseSkillMd with a YAML block description', () => {
  it('reads a folded description as one line and keeps the plain form working', () => {
    expect(parseSkillMd('---\nname: a-b\ndescription: >\n  first line\n  second line\nlicense: MIT\n---\nbody')?.description).toBe('first line second line')
    expect(parseSkillMd('---\nname: a-b\ndescription: |-\n  one\n---\nbody')?.description).toBe('one')
    expect(parseSkillMd('---\nname: a-b\ndescription: "plain"\n---\nbody')?.description).toBe('plain')
  })
})
