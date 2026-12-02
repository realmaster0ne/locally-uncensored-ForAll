// @vitest-environment jsdom
//
// The sky rests while its window is minimized or in the tray.
//
// The first version of the pause read document.hidden only. In the desktop
// app that stays false for a minimized window, and animation frames keep
// coming (lib/window-on-screen says why). Measured on Windows on 2026-12-02
// with the window minimized: the page kept painting, about half a processor
// core. These tests hold the pause against the window's own answer.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

const win = vi.hoisted(() => {
  const subs = new Set<(on: boolean) => void>()
  const state = { on: true }
  return { subs, state, set(next: boolean) { state.on = next; for (const fn of [...subs]) fn(next) } }
})
vi.mock('../../../lib/window-on-screen', () => ({
  isWindowOnScreen: () => win.state.on,
  watchWindowOnScreen: (fn: (on: boolean) => void) => { win.subs.add(fn); return () => { win.subs.delete(fn) } },
  isOutOfSight: () => document.hidden || !win.state.on,
}))

const sky = vi.hoisted(() => ({ draw: vi.fn(), resize: vi.fn(), burst: vi.fn() }))
vi.mock('../../../deck/cosmic-sky', async (original) => ({
  ...(await original<typeof import('../../../deck/cosmic-sky')>()),
  createCosmicSky: () => sky,
}))

import { CosmicBackdrop } from '../CosmicBackdrop'
import { mountHoloDeck } from '../../../deck/holodeck'
import { DECK_CSS } from '../../../deck/holodeck-css'
import { useDeckStore } from '../../../stores/deckStore'

describe('the cosmic sky and its window', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    win.set(true)
    sky.draw.mockClear()
    sky.burst.mockClear()
    document.documentElement.classList.add('dark')
    useDeckStore.setState({ cosmic: true, open: false })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    document.documentElement.classList.remove('dark')
  })

  it('paints while the window is on screen', () => {
    render(<CosmicBackdrop />)
    act(() => { vi.advanceTimersByTime(1000) })
    // about 30 repaints a second
    expect(sky.draw.mock.calls.length).toBeGreaterThan(20)
  })

  it('stops painting while the window is minimized or in the tray', () => {
    const view = render(<CosmicBackdrop />)
    act(() => { vi.advanceTimersByTime(500) })
    act(() => { win.set(false) })
    act(() => { vi.advanceTimersByTime(100) })
    const before = sky.draw.mock.calls.length
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(sky.draw.mock.calls.length).toBe(before)
    // the rings stand still too: they are the other half of the work
    const orbit = view.getByTestId('cosmic-backdrop').querySelector('.lu-cosmic-orbit') as HTMLElement
    expect(orbit.classList.contains('is-paused')).toBe(true)
  })

  it('paints again at once when the window is back', () => {
    const view = render(<CosmicBackdrop />)
    act(() => { win.set(false) })
    act(() => { vi.advanceTimersByTime(5000) })
    const before = sky.draw.mock.calls.length
    act(() => { win.set(true) })
    // well inside the quarter second the resting timer would take
    act(() => { vi.advanceTimersByTime(60) })
    expect(sky.draw.mock.calls.length).toBeGreaterThan(before)
    const orbit = view.getByTestId('cosmic-backdrop').querySelector('.lu-cosmic-orbit') as HTMLElement
    expect(orbit.classList.contains('is-paused')).toBe(false)
  })

  it('throws no sparks for a click that reaches a window nobody sees', () => {
    render(<CosmicBackdrop />)
    act(() => { win.set(false) })
    act(() => { window.dispatchEvent(new Event('pointerdown')) })
    expect(sky.burst).not.toHaveBeenCalled()
    act(() => { win.set(true) })
    act(() => { window.dispatchEvent(new Event('pointerdown')) })
    expect(sky.burst).toHaveBeenCalledTimes(1)
  })
})

describe('the Nebula Deck and its window', () => {
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ''; sky.draw.mockClear() })
  afterEach(() => { vi.useRealTimers() })

  const mount = (isAway: () => boolean) => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const deck = mountHoloDeck(root, {
      modules: [{ id: 'chat', title: 'Chat', glyph: 'CH', kind: 'rings', hue: 190 }],
      onOpen: () => {}, storageKey: null, reducedMotion: false, isAway,
    })
    return { root, deck }
  }

  it('rests its loop and its module art while nobody can see it', () => {
    let away = false
    const { root, deck } = mount(() => away)
    vi.advanceTimersByTime(500)
    expect(sky.draw.mock.calls.length).toBeGreaterThan(10)
    expect(root.classList.contains('hd-away')).toBe(false)

    away = true
    vi.advanceTimersByTime(100)
    const before = sky.draw.mock.calls.length
    vi.advanceTimersByTime(10_000)
    expect(sky.draw.mock.calls.length).toBe(before)
    expect(root.classList.contains('hd-away')).toBe(true)

    away = false
    vi.advanceTimersByTime(400)
    expect(sky.draw.mock.calls.length).toBeGreaterThan(before)
    expect(root.classList.contains('hd-away')).toBe(false)
    deck.destroy()
    expect(root.classList.contains('hd-away')).toBe(false)
  })

  it('leaves no timer behind when it is closed while resting', () => {
    const { deck } = mount(() => true)
    vi.advanceTimersByTime(1000)
    deck.destroy()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('has a rule that holds every animation of the module art', () => {
    expect(DECK_CSS).toContain('.hd-away *,.hd-away *::before,.hd-away *::after{animation-play-state:paused!important}')
  })
})
