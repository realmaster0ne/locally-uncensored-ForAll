// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { mountBackdrop } from '../backdrop'
import { createSky, voiceRibbon } from '../sky'
import { BACKDROP_CSS } from '../holodeck-css'
import { backdropTitle } from '../../components/deck/NebulaBackdrop'

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
})

describe('voice lines', () => {
  it('are loud in the middle and silent at the edges', () => {
    let mid = 0, edge = 0
    for (let t = 0; t < 20; t += 0.37) {
      mid = Math.max(mid, Math.abs(voiceRibbon(0.5, t, 0, 1)))
      edge = Math.max(edge, Math.abs(voiceRibbon(0, t, 0, 1)))
    }
    expect(mid).toBeGreaterThan(0.3)
    expect(edge).toBeLessThan(0.08)
  })
  it('grow with the level but never go flat', () => {
    let quiet = 0, loud = 0
    for (let t = 0; t < 20; t += 0.37) {
      quiet = Math.max(quiet, Math.abs(voiceRibbon(0.5, t, 1, 0)))
      loud = Math.max(loud, Math.abs(voiceRibbon(0.5, t, 1, 1)))
    }
    expect(quiet).toBeGreaterThan(0)
    expect(loud).toBeGreaterThan(quiet * 2)
  })
  it('a sky without a 2d context does not throw', () => {
    const sky = createSky(document.createElement('canvas'), { mode: 'voice' })
    sky.resize(800, 600); sky.setLevel(Number.NaN); sky.draw(16); sky.setMode('calm'); sky.draw(32)
  })
})

describe('mountBackdrop', () => {
  it('shows the page name in the orb, cannot be touched, and cleans up', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const b = mountBackdrop(root, { title: 'Chat', reducedMotion: true })
    expect(root.querySelector('.hd-orb-label')?.textContent).toBe('CHAT')
    b.setTitle('Benchmark')
    expect(root.querySelector('.hd-orb-label')?.textContent).toBe('BENCHMARK')
    expect(root.getAttribute('aria-hidden')).toBe('true')
    expect(root.querySelector('button')).toBeNull()
    expect(BACKDROP_CSS).toContain('pointer-events:none')
    b.setMode('voice'); b.setLevel(0.5)
    b.destroy()
    expect(root.innerHTML).toBe('')
  })
  it('names every page, and Compare while comparing', () => {
    expect(backdropTitle('chat', false)).toBe('Chat')
    expect(backdropTitle('chat', true)).toBe('Compare')
    expect(backdropTitle('models', false)).toBe('Models')
    expect(backdropTitle('voice', false)).toBe('Voice')
    expect(backdropTitle('benchmark', false)).toBe('Benchmark')
    expect(backdropTitle('create', false)).toBe('Create')
  })
})
