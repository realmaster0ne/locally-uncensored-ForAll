// The cosmic backdrop (fork addition): the Nebula Deck's sky behind every
// page, without the moving cards. A page orbit sits in the middle of the main
// pane and carries the page's name. A page can ask for the orbit somewhere
// else by marking an element with data-cosmic-anchor (the chat landing does).
//
// Showing only while the switch is on and the theme is dark, and paused while
// nobody can see it: the full-screen deck covers it, or the window is
// minimized or in the tray (lib/window-on-screen; the page cannot tell by
// document.hidden in the desktop app). The sky repaints at about 30 frames a
// second with a capped pixel ratio: it sits behind work.

import { useEffect, useRef } from 'react'
import { createCosmicSky, orbitRings } from '../../deck/cosmic-sky'
import { DECK_CSS } from '../../deck/holodeck-css'
import { useDeckStore } from '../../stores/deckStore'
import { useUIStore } from '../../stores/uiStore'
import { useCompareStore } from '../../stores/compareStore'
import { COSMIC_CSS } from './cosmic-css'
import { cosmicTitle, titleFontPx } from './cosmic-title'
import { useCosmicActive } from './use-cosmic'
import { isOutOfSight } from '../../lib/window-on-screen'
import { useWindowOnScreen } from '../../hooks/useWindowOnScreen'

const FRAME_MS = 33
/** How long before a repaint is due the next frame is asked for: a little
 *  early, so the frame that is due is the one that answers. */
const FRAME_EARLY_MS = 3
/** While the sky is covered or hidden: how often to look whether it is back. */
const RESTING_LOOK_MS = 250
const ORBIT_PX = 220
const ORBIT_EVERY_MS = 250
const ON_CLASS = 'lu-cosmic-on'
// Static markup built by our own code, never from data.
const ORBIT_HTML = { __html: orbitRings() }

/** How long to wait before asking for the frame of the next repaint: until
 *  just before it is due, never a negative time. */
export function nextFrameWait(lastPaint: number, now: number): number {
  return Math.max(0, lastPaint + FRAME_MS - FRAME_EARLY_MS - now)
}

export function CosmicBackdrop() {
  const active = useCosmicActive()

  useEffect(() => {
    const el = document.documentElement
    el.classList.toggle(ON_CLASS, active)
    return () => el.classList.remove(ON_CLASS)
  }, [active])

  if (!active) return null
  return <CosmicSurface />
}

function CosmicSurface() {
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const orbit = useRef<HTMLDivElement>(null)
  const deckOpen = useDeckStore((s) => s.open)
  const view = useUIStore((s) => s.currentView)
  const comparing = useCompareStore((s) => s.isComparing)
  const title = cosmicTitle(view, comparing)
  const paused = useRef(deckOpen)
  // Set by the paint loop below: start painting again now.
  const wake = useRef<() => void>(() => {})
  useEffect(() => { paused.current = deckOpen; if (!deckOpen) wake.current() }, [deckOpen])
  // The window, asked: a minimized window and one in the tray still get
  // animation frames in the desktop app. Back on screen, the sky paints at once.
  const onScreen = useWindowOnScreen()
  useEffect(() => { if (onScreen) wake.current() }, [onScreen])
  // Pages full of text and controls get a softer orbit, so it never fights them.
  const dense = view === 'settings' || view === 'models' || view === 'neuron'

  useEffect(() => {
    const cv = canvas.current
    const ob = orbit.current
    if (!cv || !ob) return
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const sky = createCosmicSky(cv, { stars: 220, nodes: 30, helixAt: 0.3 }, 1.5)
    const hostEl = host.current ?? cv
    // The app scales its UI with CSS zoom on a wrapper. Layout boxes come back
    // in screen pixels, styles and the canvas live in zoomed pixels: divide.
    let zoom = 1
    let W = 1
    let H = 1
    const measure = () => {
      zoom = hostEl.getBoundingClientRect().width / Math.max(1, hostEl.clientWidth) || 1
      W = hostEl.clientWidth || window.innerWidth
      H = hostEl.clientHeight || window.innerHeight
      sky.resize(W, H)
    }
    measure()
    const onResize = () => { measure(); if (reduced) paint(0) }
    // A change of the UI scale resizes the host without a window resize.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null
    ro?.observe(hostEl)
    window.addEventListener('resize', onResize)

    let pointer = { x: 0.5, y: 0.5 }
    const onMove = (e: PointerEvent) => { pointer = { x: e.clientX / zoom / Math.max(1, W), y: e.clientY / zoom / Math.max(1, H) } }
    window.addEventListener('pointermove', onMove, { passive: true })
    const onDown = (e: PointerEvent) => { if (!reduced && !paused.current && !isOutOfSight()) sky.burst(e.clientX / zoom, e.clientY / zoom, 190) }
    window.addEventListener('pointerdown', onDown, { passive: true })

    const placeOrbit = () => {
      const anchor = document.querySelector<HTMLElement>('[data-cosmic-anchor], [data-testid="chat-landing"] > img:first-child')
      const main = document.querySelector('main')
      const anchorShown = !!anchor && anchor.offsetParent !== null
      const box = (anchorShown ? anchor : main)?.getBoundingClientRect()
      if (!box || box.width === 0) { ob.style.opacity = '0'; return }
      const mainBox = main?.getBoundingClientRect() ?? box
      const cap = Math.min(ORBIT_PX, (mainBox.width * 0.42) / zoom, (mainBox.height * 0.42) / zoom)
      // An anchor sets the size it reserved; the main pane only caps it.
      const size = Math.max(110, anchorShown ? Math.min(cap * 1.2, box.width / zoom) : cap)
      ob.style.width = `${size.toFixed(0)}px`
      ob.style.height = `${size.toFixed(0)}px`
      ob.style.left = `${((box.left + box.width / 2) / zoom).toFixed(1)}px`
      ob.style.top = `${((box.top + box.height / 2) / zoom).toFixed(1)}px`
      ob.style.opacity = ''
    }

    let raf = 0
    let timer = 0
    let last = -Infinity
    const paint = (t: number) => { sky.draw(t, pointer) }
    // The orbit only moves when the layout does: a quarter second is enough,
    // and keeps selector walks and layout reads out of every frame.
    placeOrbit()
    const placer = window.setInterval(() => { if (!paused.current && !isOutOfSight()) placeOrbit() }, ORBIT_EVERY_MS)
    // One frame asked for per repaint. Asking for every frame of the screen
    // and returning early from most of them woke the page 60 to 144 times a
    // second for 30 repaints. The sky paints on the same frames as before:
    // the first one that is FRAME_MS after the last.
    const wait = (ms: number) => {
      timer = window.setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame) }, ms)
    }
    const frame = (t: number) => {
      raf = 0
      if (paused.current || isOutOfSight()) { wait(RESTING_LOOK_MS); return }
      if (t - last >= FRAME_MS) { last = t; paint(t) }
      wait(nextFrameWait(last, performance.now()))
    }
    // Back from hidden, from the tray or from under the deck: repaint now,
    // not when the resting timer comes round.
    const onShown = () => {
      if (isOutOfSight() || paused.current || raf) return
      window.clearTimeout(timer)
      timer = 0
      raf = requestAnimationFrame(frame)
    }
    if (reduced) {
      paint(0)
      return () => { window.clearInterval(placer); ro?.disconnect(); window.removeEventListener('resize', onResize); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerdown', onDown) }
    }
    raf = requestAnimationFrame(frame)
    document.addEventListener('visibilitychange', onShown)
    wake.current = onShown
    return () => {
      wake.current = () => {}
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onShown)
      window.clearInterval(placer)
      ro?.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [])

  // Each new page brings its orbit in with a short spin.
  useEffect(() => {
    const ob = orbit.current
    if (!ob) return
    ob.classList.remove('is-entering')
    void ob.offsetWidth
    ob.classList.add('is-entering')
  }, [title])

  return (
    <div ref={host} className="lu-cosmic-sky" aria-hidden="true" data-testid="cosmic-backdrop" data-title={title}>
      <style>{DECK_CSS}{COSMIC_CSS}</style>
      <canvas ref={canvas} />
      <div ref={orbit} className={`lu-cosmic-orbit${dense ? ' is-dense' : ''}${deckOpen || !onScreen ? ' is-paused' : ''}`}>
        <div style={{ position: 'absolute', inset: 0 }} dangerouslySetInnerHTML={ORBIT_HTML} />
        <span className="lu-cosmic-orbit-label" style={{ fontSize: `${titleFontPx(title)}px` }}>{title}</span>
      </div>
    </div>
  )
}
