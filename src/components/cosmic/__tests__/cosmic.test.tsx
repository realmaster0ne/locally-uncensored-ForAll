// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { cosmicTitle, titleFontPx } from '../cosmic-title'
import { COSMIC_CSS } from '../cosmic-css'
import { CosmicBackdrop, nextFrameWait } from '../CosmicBackdrop'
import { DECK_CSS } from '../../../deck/holodeck-css'
import { COSMIC_KEY, useDeckStore } from '../../../stores/deckStore'
import { useUIStore } from '../../../stores/uiStore'
import { orbitSvg } from '../../../deck/cosmic-sky'
import { ribbonY } from '../../voice/CosmicVoiceWaves'
import { VoiceWaves } from '../../voice/VoiceWaves'
import { PersonaCard } from '../../personas/PersonaCard'

describe('page orbit title', () => {
  it('names each page the way the header does', () => {
    expect(cosmicTitle('chat', false)).toBe('Chat')
    expect(cosmicTitle('create', false)).toBe('Create')
    expect(cosmicTitle('voice', false)).toBe('Voice')
    expect(cosmicTitle('benchmark', false)).toBe('Benchmark')
    expect(cosmicTitle('models', false)).toBe('Models')
    expect(cosmicTitle('settings', false)).toBe('Settings')
  })
  it('says Compare while A/B Compare holds the chat area', () => {
    expect(cosmicTitle('chat', true)).toBe('Compare')
    expect(cosmicTitle('models', true)).toBe('Models')
  })
  it('gives long names a smaller label', () => {
    expect(titleFontPx('Chat')).toBeGreaterThan(titleFontPx('Benchmark'))
  })
})

describe('voice ribbons', () => {
  it('meet at both ends and stay inside their reach', () => {
    expect(ribbonY(0, 0, 1, 50)).toBeCloseTo(0)
    expect(ribbonY(1, 3, 2, 50)).toBeCloseTo(0)
    for (let u = 0; u <= 1; u += 0.05) expect(Math.abs(ribbonY(u, 2, 3.3, 50))).toBeLessThanOrEqual(50)
  })
})

describe('cosmic switch', () => {
  // Node 26 has a localStorage global of its own that is empty without
  // --localstorage-file and hides jsdom's, so this test brings its own.
  beforeEach(() => {
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v) }, removeItem: (k: string) => { mem.delete(k) }, clear: () => mem.clear() })
    useDeckStore.setState({ cosmic: true })
  })
  afterEach(() => { vi.unstubAllGlobals() })
  it('remembers being turned off', () => {
    useDeckStore.getState().setCosmic(false)
    expect(localStorage.getItem(COSMIC_KEY)).toBe('off')
    expect(useDeckStore.getState().cosmic).toBe(false)
  })
})

describe('cosmic backdrop', () => {
  afterEach(() => { cleanup(); document.documentElement.classList.remove('dark') })

  it('stays away in the light theme', () => {
    useDeckStore.setState({ cosmic: true })
    const view = render(<CosmicBackdrop />)
    expect(view.queryByTestId('cosmic-backdrop')).toBeNull()
    expect(document.documentElement.classList.contains('lu-cosmic-on')).toBe(false)
  })

  it('shows in the dark theme with the page name in the orbit', () => {
    document.documentElement.classList.add('dark')
    useDeckStore.setState({ cosmic: true })
    act(() => { useUIStore.setState({ currentView: 'benchmark' }) })
    const view = render(<CosmicBackdrop />)
    const sky = view.getByTestId('cosmic-backdrop')
    expect(sky.getAttribute('data-title')).toBe('Benchmark')
    expect(sky.textContent).toContain('Benchmark')
    expect(document.documentElement.classList.contains('lu-cosmic-on')).toBe(true)
  })

  it('takes its look back when switched off', () => {
    document.documentElement.classList.add('dark')
    useDeckStore.setState({ cosmic: true })
    const view = render(<CosmicBackdrop />)
    act(() => { useDeckStore.setState({ cosmic: false }) })
    expect(view.queryByTestId('cosmic-backdrop')).toBeNull()
    expect(document.documentElement.classList.contains('lu-cosmic-on')).toBe(false)
  })

  it('scopes every rule to the switch', () => {
    const rules = COSMIC_CSS.split('}').map((r) => r.trim()).filter((r) => r.includes('{') && !r.startsWith('@') && !r.startsWith('0%') && !r.startsWith('100%'))
    for (const r of rules) {
      const sel = r.slice(0, r.indexOf('{'))
      expect(sel.includes('html.lu-cosmic-on') || sel.includes('.lu-cosmic-')).toBe(true)
    }
  })

  it('draws the same orbit as the deck', () => {
    expect(orbitSvg()).toContain('hd-core')
    expect(orbitSvg().match(/<line /g)).toHaveLength(24)
  })

  it('turns the page orbit as boxes, so the page can rest between repaints', () => {
    document.documentElement.classList.add('dark')
    useDeckStore.setState({ cosmic: true })
    const view = render(<CosmicBackdrop />)
    const orbit = view.getByTestId('cosmic-backdrop').querySelector('.lu-cosmic-orbit') as HTMLElement
    expect(orbit.querySelectorAll('.lu-cosmic-ring')).toHaveLength(4)
    expect(orbit.querySelectorAll('.lu-cosmic-ring.is-fast, .lu-cosmic-ring.is-rev, .lu-cosmic-ring.is-slow')).toHaveLength(3)
    // nothing inside an SVG is animated: that is what kept the page working
    expect(orbit.querySelector('[class*="hd-spin"], .hd-breathe')).toBeNull()
  })

  it('turns the rings at the speeds of the deck orb', () => {
    const speed = (css: string, sel: string) => new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{\\s*animation:\\s*([^;}]+)`).exec(css)?.[1].trim()
    expect(speed(COSMIC_CSS, '.lu-cosmic-ring.is-fast')).toBe(speed(DECK_CSS, '.hd-spin'))
    expect(speed(COSMIC_CSS, '.lu-cosmic-ring.is-rev')).toBe(speed(DECK_CSS, '.hd-spin-rev'))
    expect(speed(COSMIC_CSS, '.lu-cosmic-ring.is-slow')).toBe(speed(DECK_CSS, '.hd-spin-slow'))
    expect(speed(COSMIC_CSS, '.lu-cosmic-ring.is-fast')).toBe('hd-spin 6s linear infinite')
  })

  it('asks for the next frame just before a repaint is due, never in the past', () => {
    expect(nextFrameWait(1000, 1005)).toBe(25)
    expect(nextFrameWait(1000, 1030)).toBe(0)
    expect(nextFrameWait(1000, 5000)).toBe(0)
  })
})

describe('voice waves face', () => {
  afterEach(() => { cleanup(); document.documentElement.classList.remove('dark') })
  it('is cosmic with the cosmic look on, plain otherwise', () => {
    useDeckStore.setState({ cosmic: true })
    const plain = render(<VoiceWaves mood="idle" />)
    expect(plain.getByTestId('voice-waves').getAttribute('data-look')).toBeNull()
    cleanup()
    document.documentElement.classList.add('dark')
    const cosmic = render(<VoiceWaves mood="speaking" />)
    const el = cosmic.getByTestId('voice-waves')
    expect(el.getAttribute('data-look')).toBe('cosmic')
    expect(el.getAttribute('data-mood')).toBe('speaking')
  })
})

describe('persona cards in the cosmic look', () => {
  afterEach(() => { cleanup() })

  it('share the holo card rules of the Models page, scoped to the switch', () => {
    expect(COSMIC_CSS).toContain('html.lu-cosmic-on [data-persona-card]')
    expect(COSMIC_CSS).toContain('html.lu-cosmic-on [data-testid="models-pane"] .lu-tile')
    // one of six lights per card in turn, through the grid's children
    for (const h of [190, 300, 160, 35, 265, 215]) expect(COSMIC_CSS).toContain(`--h: ${h};`)
    expect(COSMIC_CSS).toContain('[data-persona-grid] > :nth-child(6n+1) > [data-persona-card]')
  })

  it('keeps the active persona marked and the cards still', () => {
    expect(COSMIC_CSS).toContain('[data-persona-card][aria-pressed="true"]')
    expect(COSMIC_CSS).toMatch(/\[data-persona-card\] \{ scale: none !important; transform: none !important; \}/)
    expect(COSMIC_CSS).toMatch(/\[data-persona-grid\] \{ padding:/)
  })

  it('tags a persona card and says whether it is the active one', () => {
    const view = render(<PersonaCard name="Coder" icon="Code" isActive onClick={() => {}} />)
    const card = view.getByRole('button', { name: 'Coder' })
    expect(card.hasAttribute('data-persona-card')).toBe(true)
    expect(card.getAttribute('aria-pressed')).toBe('true')
    expect(card.querySelector('[data-persona-badge]')).not.toBeNull()
  })
})

describe('cloud API cards in the cosmic look', () => {
  const API = 'html.lu-cosmic-on [data-testid="cloud-api-grid"] .lu-api-card'

  it('share the holo card rules, brackets included', () => {
    expect(COSMIC_CSS).toContain(`${API} {`)
    expect(COSMIC_CSS).toContain(`${API}::before`)
    expect(COSMIC_CSS).toContain(`${API}::after`)
    expect(COSMIC_CSS).toContain(`${API}:hover`)
  })

  it('take their light from the card, not from its place in the grid', () => {
    const lights = [190, 300, 160, 35, 265, 215]
    for (const [i, h] of lights.entries()) {
      expect(COSMIC_CSS).toMatch(new RegExp(`\\[data-hue="${i + 1}"\\] \\{ --h: ${h}; \\}`))
    }
    expect(COSMIC_CSS).not.toContain('.lu-api-card:nth-child')
  })

  it('show a saved key as the bright ring and a missing one as a lit edge', () => {
    expect(COSMIC_CSS).toContain(`${API}[data-state="ready"] {`)
    expect(COSMIC_CSS).toContain(`${API}[data-state="needs-key"] { border-color: var(--hc) !important; }`)
    expect(COSMIC_CSS).toContain(`${API}[data-preset="custom-openai"] { border-style: dashed !important; }`)
  })
})
