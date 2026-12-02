// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { askWindow, createWindowWatch, LOOK_AWAY_MS, LOOK_SHOWN_MS, type WindowSource } from '../window-on-screen'

/** A window whose state the test sets, and that counts how often it is asked. */
function fakeWindow() {
  const state = { minimized: false, visible: true, broken: false, asked: 0 }
  const hidden: Array<() => void> = []
  const source: WindowSource = {
    open: async () => ({
      isMinimized: async () => {
        state.asked += 1
        if (state.broken) throw new Error('window.is_minimized not allowed')
        return state.minimized
      },
      isVisible: async () => state.visible,
    }),
    onHidden: async (fn) => { hidden.push(fn); return () => { hidden.splice(hidden.indexOf(fn), 1) } },
  }
  return { state, source, hidden, hide: () => { for (const fn of [...hidden]) fn() } }
}

/** Lets the promises of one question settle, without moving the clock on. */
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('askWindow', () => {
  const win = (minimized: boolean, visible: boolean) => ({ isMinimized: async () => minimized, isVisible: async () => visible })
  it('says on screen for a window that is showing', async () => {
    expect(await askWindow(win(false, true))).toBe(true)
  })
  it('says away for a window in the tray', async () => {
    expect(await askWindow(win(false, false))).toBe(false)
  })
  it('says away for a minimized window, which Windows still calls visible', async () => {
    expect(await askWindow(win(true, true))).toBe(false)
  })
})

describe('the window watch', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('says on screen before anybody asked, and asks nothing without a listener', async () => {
    const w = fakeWindow()
    const watch = createWindowWatch(w.source)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(watch.isOnScreen()).toBe(true)
    expect(w.state.asked).toBe(0)
  })

  it('hears a minimized window on the next look and tells every listener once', async () => {
    const w = fakeWindow()
    const watch = createWindowWatch(w.source)
    const heard: boolean[] = []
    const stop = watch.subscribe((on) => heard.push(on))
    await settle()
    expect(w.state.asked).toBe(1)
    expect(heard).toEqual([])

    w.state.minimized = true
    await vi.advanceTimersByTimeAsync(LOOK_SHOWN_MS)
    expect(watch.isOnScreen()).toBe(false)
    expect(heard).toEqual([false])

    // Still away: asked again, nobody told again.
    await vi.advanceTimersByTimeAsync(LOOK_AWAY_MS * 3)
    expect(heard).toEqual([false])
    stop()
  })

  it('finds a window that came back without any event within a second', async () => {
    const w = fakeWindow()
    w.state.minimized = true
    const watch = createWindowWatch(w.source)
    const heard: boolean[] = []
    const stop = watch.subscribe((on) => heard.push(on))
    await settle()
    expect(watch.isOnScreen()).toBe(false)

    w.state.minimized = false
    await vi.advanceTimersByTimeAsync(LOOK_AWAY_MS)
    expect(watch.isOnScreen()).toBe(true)
    expect(heard).toEqual([false, true])
    stop()
  })

  it('asks at once when the window loses or gets the focus', async () => {
    const w = fakeWindow()
    const watch = createWindowWatch(w.source)
    const stop = watch.subscribe(() => {})
    await settle()

    w.state.minimized = true
    window.dispatchEvent(new Event('blur'))
    await settle()
    expect(watch.isOnScreen()).toBe(false)

    w.state.minimized = false
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(watch.isOnScreen()).toBe(true)
    stop()
  })

  it('takes the app\'s own "hiding now" at its word, before any answer', async () => {
    const w = fakeWindow()
    const watch = createWindowWatch(w.source)
    const stop = watch.subscribe(() => {})
    await settle()

    w.state.visible = false
    w.hide()
    expect(watch.isOnScreen()).toBe(false)

    // Shown again from the tray.
    w.state.visible = true
    await vi.advanceTimersByTimeAsync(LOOK_AWAY_MS)
    expect(watch.isOnScreen()).toBe(true)
    stop()
  })

  it('stays on screen, and stops asking, when the window cannot answer', async () => {
    const w = fakeWindow()
    w.state.broken = true
    const watch = createWindowWatch(w.source)
    const stop = watch.subscribe(() => {})
    await settle()
    expect(w.state.asked).toBe(1)

    await vi.advanceTimersByTimeAsync(LOOK_SHOWN_MS * 5)
    window.dispatchEvent(new Event('blur'))
    await settle()
    expect(w.state.asked).toBe(1)
    // No way to ask whether it is back, so "hiding now" must not stop the sky for good.
    w.hide()
    expect(watch.isOnScreen()).toBe(true)
    stop()
  })

  it('never asks where there is no window, as in a browser tab', async () => {
    const source: WindowSource = { open: async () => null, onHidden: vi.fn(async () => () => {}) }
    const watch = createWindowWatch(source)
    const stop = watch.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(LOOK_SHOWN_MS * 3)
    expect(watch.isOnScreen()).toBe(true)
    expect(source.onHidden).not.toHaveBeenCalled()
    stop()
  })

  it('stops asking with the last listener and forgets the old answer', async () => {
    const w = fakeWindow()
    w.state.minimized = true
    const watch = createWindowWatch(w.source)
    const stopA = watch.subscribe(() => {})
    const stopB = watch.subscribe(() => {})
    await settle()
    expect(watch.isOnScreen()).toBe(false)

    stopA()
    await vi.advanceTimersByTimeAsync(LOOK_AWAY_MS)
    const askedWithOne = w.state.asked
    expect(askedWithOne).toBeGreaterThan(1)

    stopB()
    await vi.advanceTimersByTimeAsync(LOOK_AWAY_MS * 5)
    expect(w.state.asked).toBe(askedWithOne)
    expect(watch.isOnScreen()).toBe(true)
    expect(w.hidden).toHaveLength(0)
  })
})
