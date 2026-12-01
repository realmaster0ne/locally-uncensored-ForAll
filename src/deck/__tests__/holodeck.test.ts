// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { baseScale, clamp, mountHoloDeck, orbitSlots, pairGeometry, __test } from '../holodeck'
import { DECK_CSS } from '../holodeck-css'
import { DECK_MODULES, deckViewFor } from '../../components/deck/deck-modules'

describe('deck geometry', () => {
  it('clamps', () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
  })
  it('puts orbit slots around the centre, the first at the top', () => {
    const s = orbitSlots(8, 1000, 800)
    expect(s).toHaveLength(8)
    expect(s[0].x).toBeCloseTo(500)
    expect(s[0].y).toBeLessThan(400)
    const cx = s.reduce((a, p) => a + p.x, 0) / s.length
    expect(cx).toBeCloseTo(500)
  })
  it('shrinks cards on small screens', () => {
    expect(baseScale(400)).toBeLessThan(baseScale(1400))
    expect(baseScale(1400)).toBe(1)
  })
  it('measures a two-finger pair', () => {
    const g = pairGeometry({ x: 0, y: 0 }, { x: 3, y: 4 })
    expect(g.d).toBe(5)
    expect(g.cx).toBe(1.5)
    expect(g.ang).toBeCloseTo(Math.atan2(4, 3))
  })
  it('has art for every kind, and CSS for every class the art uses', () => {
    for (const k of ['rings', 'radar', 'bars', 'helix', 'orbits', 'hex', 'clock', 'pulse'] as const) {
      const html = __test.art(k)
      expect(html.length).toBeGreaterThan(20)
      for (const m of html.matchAll(/class="([^"]+)"/g)) {
        for (const c of m[1].split(/\s+/)) expect(DECK_CSS, `.${c} has no style`).toContain(`.${c}`)
      }
    }
  })
})

describe('mountHoloDeck', () => {
  beforeEach(() => {
    document.body.innerHTML = ''; localStorage.clear()
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  })

  it('mounts one module per spec, opens on Enter and cleans up', () => {
    vi.useFakeTimers()
    const root = document.createElement('div')
    document.body.appendChild(root)
    const onOpen = vi.fn()
    const onExit = vi.fn()
    const deck = mountHoloDeck(root, { modules: DECK_MODULES, onOpen, onExit, storageKey: 'k', reducedMotion: true })
    const mods = root.querySelectorAll('.hd-mod')
    expect(mods).toHaveLength(DECK_MODULES.length)
    deck.setLine('chat', 'my-model')
    expect(root.textContent).toContain('my-model')
    ;(mods[0] as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    vi.advanceTimersByTime(500)
    expect(onOpen).toHaveBeenCalledWith('chat')
    ;(root.querySelector('[data-act="exit"]') as HTMLElement).click()
    expect(onExit).toHaveBeenCalled()
    // The clock is a widget: no Open chip.
    const clock = root.querySelector('.hd-k-clock') as HTMLElement
    expect(clock.querySelector('.hd-open')).toBeNull()
    deck.destroy()
    expect(root.innerHTML).toBe('')
    expect(JSON.parse(localStorage.getItem('k') || '{}').chat).toBeTruthy()
    vi.useRealTimers()
  })

  it('escapes titles', () => {
    const root = document.createElement('div')
    mountHoloDeck(root, { modules: [{ id: 'x', title: '<b>x</b>', glyph: 'X', kind: 'rings', hue: 1 }], onOpen: () => {}, storageKey: null, reducedMotion: true }).destroy()
    const r2 = document.createElement('div')
    const d = mountHoloDeck(r2, { modules: [{ id: 'x', title: '<b>x</b>', glyph: 'X', kind: 'rings', hue: 1 }], onOpen: () => {}, storageKey: null, reducedMotion: true })
    expect(r2.querySelector('.hd-title b')).toBeNull()
    d.destroy()
  })

  it('maps modules to app views', () => {
    expect(deckViewFor('models')).toBe('models')
    expect(deckViewFor('clock')).toBeNull()
  })
})
