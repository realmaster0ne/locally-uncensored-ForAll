import { describe, expect, it } from 'vitest'
import { REA_INDEX_SKILL, REA_PACK_NAME, foldReaPacks } from '../rea-skill-fold'
import { bundledReaSkills } from '../rea-skills'
import { renderSkillsSection } from '../../skill-tools'
import { SKILLS_IN_PROMPT, useSkillStore } from '../../../stores/skillStore'

const own = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `mine-${i}`, description: `My skill ${i}` }))

describe('the REA packs in the agent prompt', () => {
  const bundled = bundledReaSkills()

  it('knows every bundled pack by its name, and the index is not a pack', () => {
    const packs = bundled.filter((s) => s.name !== REA_INDEX_SKILL)
    expect(packs).toHaveLength(25)
    for (const p of packs) expect(REA_PACK_NAME.test(p.name), p.name).toBe(true)
    expect(REA_PACK_NAME.test(REA_INDEX_SKILL)).toBe(false)
    expect(REA_PACK_NAME.test('reap-my-own-notes')).toBe(false)
  })

  it('the index names every pack, and every name it gives opens that pack', () => {
    const index = bundled.find((s) => s.name === REA_INDEX_SKILL)!
    const named = [...index.body.matchAll(/`(reap-[a-z0-9-]+)`/g)].map((m) => m[1])
    expect(named).toHaveLength(25)
    useSkillStore.setState({ skills: [], proposals: [], reaBundle: undefined })
    for (const s of bundled) useSkillStore.getState().addSkill({ ...s, status: 'active', source: 'import' })
    // skill_view looks a name up the way the store cut it (48 characters), so
    // the long names of the index open their packs too.
    const opened = named.map((n) => useSkillStore.getState().getSkill(n)?.name)
    expect(opened.every(Boolean), named.filter((_, i) => !opened[i]).join(', ')).toBe(true)
    expect(new Set(opened).size).toBe(25)
    expect(opened).not.toContain(REA_INDEX_SKILL)
    useSkillStore.setState({ skills: [], proposals: [], reaBundle: undefined })
  })

  it('lists the index alone instead of 26 lines', () => {
    const section = renderSkillsSection(bundled)
    const lines = section.split('\n').filter((l) => l.startsWith('- '))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe('- reap-prompts: Index of 25 reverse-engineering prompt packs (apps, games, firmware, malware). Open it first.')
    // The whole line survives the cut the prompt makes at 100 characters.
    expect(lines[0].length).toBeLessThanOrEqual('- reap-prompts: '.length + 100)
  })

  it('costs a small part of what the 26 lines cost', () => {
    const before = bundled.map((s) => `- ${s.name}: ${s.description.slice(0, 100)}`).join('\n').length
    const after = renderSkillsSection(bundled).split('\n').filter((l) => l.startsWith('- ')).join('\n').length
    expect(before).toBeGreaterThan(3000)
    expect(after).toBeLessThan(before / 20)
  })

  it('shows the skills the user saved after the packs: they used to fall off the end', () => {
    // The order of the store: the packs were installed first, the user's own came later.
    const skills = [...bundled, ...own(10)]
    const section = renderSkillsSection(skills)
    for (let i = 0; i < 10; i++) expect(section).toContain(`- mine-${i}: My skill ${i}`)
    expect(section).toContain('- reap-prompts: ')
    // The user's own stand first, the index last.
    expect(section.indexOf('- mine-9')).toBeLessThan(section.indexOf('- reap-prompts'))
  })

  it('keeps a line for the index when the user has more skills than the prompt lists', () => {
    const folded = foldReaPacks([...bundled, ...own(SKILLS_IN_PROMPT + 5)], SKILLS_IN_PROMPT)
    expect(folded).toHaveLength(SKILLS_IN_PROMPT)
    expect(folded[folded.length - 1].name).toBe(REA_INDEX_SKILL)
    expect(folded.filter((s) => s.name.startsWith('mine-'))).toHaveLength(SKILLS_IN_PROMPT - 1)
  })

  it('without the index every pack keeps its own line, as before', () => {
    const noIndex = [...own(2), ...bundled.filter((s) => s.name !== REA_INDEX_SKILL)]
    expect(foldReaPacks(noIndex, SKILLS_IN_PROMPT)).toEqual(noIndex)
    const section = renderSkillsSection(noIndex)
    expect(section.split('\n').filter((l) => l.startsWith('- reap-'))).toHaveLength(25)
  })

  it('the index alone, with every pack removed, keeps its own description', () => {
    const index = bundled.find((s) => s.name === REA_INDEX_SKILL)!
    expect(foldReaPacks([index], SKILLS_IN_PROMPT)).toEqual([index])
  })

  it('changes nothing for a list without REA skills', () => {
    const mine = own(3)
    expect(foldReaPacks(mine, SKILLS_IN_PROMPT)).toEqual(mine)
    expect(foldReaPacks(own(40), SKILLS_IN_PROMPT)).toHaveLength(SKILLS_IN_PROMPT)
    expect(renderSkillsSection([])).toBe('')
  })
})
