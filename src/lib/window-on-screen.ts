// Whether the app's window is on screen (fork addition).
//
// A page normally knows by itself: `document.hidden` turns true when its
// window is minimized or hidden, and animation frames stop. In the desktop
// app neither happens. The window library never tells the WebView that its
// window went away (wry 0.54, webview2/mod.rs: a minimized WM_SIZE is skipped
// and nothing calls SetIsVisible), and the app wants it that way, so a chat
// keeps streaming behind a hidden window (tauri.conf.json, backgroundThrottling
// "disabled"). The price is paid by anything that animates: measured on
// Windows on 2026-12-02 with the window minimized, the cosmic sky kept
// painting, about half a processor core for a picture nobody could see.
//
// So the window itself is asked (isMinimized, isVisible). It is asked on the
// events that go with leaving and coming back, and on a slow look in between,
// because a window can be minimized or restored without any of those events
// (the taskbar, Show desktop). Only while somebody subscribes: with the cosmic
// look off, nothing here runs at all.
//
// A window that is on screen but behind another one counts as on screen.

import { isTauri } from '../api/in-tauri'

/** The two questions a window is asked. Tauri's window answers both. */
export interface WindowAsker {
  isMinimized: () => Promise<boolean>
  isVisible: () => Promise<boolean>
}

/** Where the window and the app's own "hiding now" signal come from. */
export interface WindowSource {
  /** The window to ask, or null where there is none (a browser tab). */
  open: () => Promise<WindowAsker | null>
  /** Calls `fn` when the app is about to hide its window to the tray. */
  onHidden: (fn: () => void) => Promise<() => void>
}

export interface WindowWatch {
  /** The last answer. True until a window said otherwise. */
  isOnScreen: () => boolean
  /** Hear every change. The watch runs while at least one listener is here. */
  subscribe: (fn: (onScreen: boolean) => void) => () => void
}

/** How often a window that is showing is asked whether it still is. */
export const LOOK_SHOWN_MS = 2000
/** How often a window that is away is asked whether it is back. */
export const LOOK_AWAY_MS = 1000

/**
 * On screen means neither minimized nor hidden. Windows reports a minimized
 * window as visible, so both are asked. A window that cannot answer throws,
 * and the caller reads that as "on screen": better a sky that paints unseen
 * than one that stands still in front of somebody.
 */
export async function askWindow(w: WindowAsker): Promise<boolean> {
  if (await w.isMinimized()) return false
  return await w.isVisible()
}

export function createWindowWatch(source: WindowSource): WindowWatch {
  let onScreen = true
  const listeners = new Set<(onScreen: boolean) => void>()
  let stop: (() => void) | null = null

  const set = (next: boolean) => {
    if (next === onScreen) return
    onScreen = next
    for (const fn of [...listeners]) fn(next)
  }

  const start = (): (() => void) => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let asker: WindowAsker | null = null
    let unlisten: (() => void) | undefined
    let asking = false
    let askAgain = false

    // One question at a time. An event that arrives while an answer is on its
    // way asks once more afterwards, so the newest state is the one kept.
    const look = async (): Promise<void> => {
      if (!live || !asker) return
      if (asking) { askAgain = true; return }
      asking = true
      try {
        do {
          askAgain = false
          const next = await askWindow(asker)
          if (!live) return
          set(next)
        } while (askAgain)
      } catch {
        // This window does not answer (a platform without these calls):
        // stop asking, and say on screen.
        asker = null
        set(true)
      } finally {
        asking = false
      }
    }
    const again = () => {
      clearTimeout(timer)
      if (!live || !asker) return
      timer = setTimeout(now, onScreen ? LOOK_SHOWN_MS : LOOK_AWAY_MS)
    }
    const now = () => { void look().then(again) }

    window.addEventListener('focus', now)
    window.addEventListener('blur', now)
    void (async () => {
      try {
        const w = await source.open()
        if (!live || !w) return
        asker = w
        // Without a window that answers there is no way back, so the signal
        // is not acted on either.
        const off = await source.onHidden(() => { if (!asker) return; set(false); again() })
        if (!live) { off(); return }
        unlisten = off
        now()
      } catch {
        // No window to ask: the page's own document.hidden is all there is.
      }
    })()

    return () => {
      live = false
      clearTimeout(timer)
      window.removeEventListener('focus', now)
      window.removeEventListener('blur', now)
      unlisten?.()
      onScreen = true
    }
  }

  return {
    isOnScreen: () => onScreen,
    subscribe(fn) {
      listeners.add(fn)
      if (!stop) stop = start()
      return () => {
        listeners.delete(fn)
        if (listeners.size === 0 && stop) { stop(); stop = null }
      }
    },
  }
}

const tauriSource: WindowSource = {
  async open() {
    if (!isTauri()) return null
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    return getCurrentWindow()
  },
  async onHidden(fn) {
    const { listen } = await import('@tauri-apps/api/event')
    return listen('app:hidden', fn)
  },
}

const appWindow = createWindowWatch(tauriSource)

/** False while the app's window is minimized or in the tray. */
export const isWindowOnScreen = appWindow.isOnScreen
/** Keeps the answer current while subscribed, and reports every change. */
export const watchWindowOnScreen = appWindow.subscribe

/** Nothing to see: the page is hidden, or its window is off screen. */
export function isOutOfSight(): boolean {
  return (typeof document !== 'undefined' && document.hidden) || !isWindowOnScreen()
}
