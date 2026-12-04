/**
 * A long Agent run on a small window (fork, 04.12.2026).
 *
 * The owner's run: a cloud model, a 25K window, 81 tools offered. The tool
 * schemas took most of the window, the size check before sending failed on
 * every step, and its error was swallowed by the best-effort catch around
 * the request builder, so every step went out with the whole run: 44k tokens
 * a step, 2.0M in 48 steps, and the cost brake stopped it.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { agentProfileFor, catalogCrowdsWindow, CATALOG_WINDOW_SHARE } from '../agent-profile'

const cloud = { local: false, modelName: 'lu-cloud::deepseek-v4.1-flash' }

describe('the whole tool catalogue against the window', () => {
  it('a catalogue past a quarter of the window crowds it', () => {
    expect(CATALOG_WINDOW_SHARE).toBe(0.25)
    expect(catalogCrowdsWindow(18_000, 25_600)).toBe(true)
    expect(catalogCrowdsWindow(6_000, 25_600)).toBe(false)
    expect(catalogCrowdsWindow(18_000, 131_072)).toBe(false)
  })

  it('an unknown window or catalogue changes nothing', () => {
    expect(catalogCrowdsWindow(18_000, 0)).toBe(false)
    expect(catalogCrowdsWindow(18_000, undefined)).toBe(false)
    expect(catalogCrowdsWindow(undefined, 25_600)).toBe(false)
    expect(catalogCrowdsWindow(Number.NaN, 25_600)).toBe(false)
  })

  it('a cloud model on a 25K window with 81 tools gets the compact profile', () => {
    expect(agentProfileFor({ ...cloud, windowTokens: 25_600, catalogTokens: 18_000 })).toBe('compact')
  })

  it('the switch for local models does not turn it off: it is about room, not skill', () => {
    expect(agentProfileFor({ ...cloud, compactAuto: false, windowTokens: 25_600, catalogTokens: 18_000 })).toBe('compact')
  })

  it('a large window keeps the full profile, and Small-Model Mode stays tiny', () => {
    expect(agentProfileFor({ ...cloud, windowTokens: 131_072, catalogTokens: 18_000 })).toBe('full')
    expect(agentProfileFor({ ...cloud })).toBe('full')
    expect(agentProfileFor({ ...cloud, smallModelMode: true, windowTokens: 25_600, catalogTokens: 18_000 })).toBe('tiny')
  })
})

describe('the Agent tab measures every request it sends', () => {
  const src = readFileSync('src/hooks/useAgentChat.ts', 'utf8')

  it('the size check sits outside the best-effort catch, as in the Code tab', () => {
    const bestEffort = src.indexOf('// Building is best-effort; fall through with the raw history.')
    const fit = src.indexOf('fitToWindow(sendMessages, calib.budget(agentCtx), catalogTokens, {')
    expect(bestEffort).toBeGreaterThan(0)
    expect(fit).toBeGreaterThan(bestEffort)
    // Between the fallback and the check no other catch can swallow it.
    expect(src.slice(bestEffort, fit)).not.toMatch(/\}\s*catch\s*[({]/)
  })

  it('a model on this machine is never sent more than its window; a billing provider goes on with the shortened window, not the whole run', () => {
    const fit = src.indexOf('fitToWindow(sendMessages, calib.budget(agentCtx), catalogTokens, {')
    const after = src.slice(fit, fit + 2500)
    expect(after).toMatch(/if \(!isPaidProvider\(providerId, sendsToALanBackend\(providerId, activeModel\)\)\) \{\s*if \(!fit\.fits\) throw new ContextFullError\(fit\.tokens, agentCtx\)\s*\}\s*sendMessages = fit\.messages/)
  })

  it('the profile is told the window and the size of the whole catalogue', () => {
    expect(src).toMatch(/windowTokens: profileWindow,/)
    expect(src).toMatch(/catalogTokens: fullCatalogTokens,/)
  })
})
