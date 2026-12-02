// Nebula backdrop (fork addition): the deck's sky and core orb as the
// background of a page. Nothing here can be touched or dragged: it sits behind
// the page's content, and the orb in the middle carries the page's name.

import { BACKDROP_CSS, DECK_CSS } from './holodeck-css'
import { orbSvg } from './holodeck'
import { createSky, type SkyMode } from './sky'

export interface Backdrop {
  setTitle: (title: string) => void
  setMode: (mode: SkyMode) => void
  setLevel: (level: number) => void
  destroy: () => void
}

/** Frames per second for a background: smooth enough, and half the work. */
const FRAME_MS = 1000 / 30

export function mountBackdrop(root: HTMLElement, opts: { title: string; mode?: SkyMode; reducedMotion?: boolean }): Backdrop {
  const reduced = opts.reducedMotion ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  root.classList.add('hd-backdrop')
  if (reduced) root.classList.add('hd-reduced')
  root.setAttribute('aria-hidden', 'true')
  root.innerHTML = ''
  const style = document.createElement('style')
  style.textContent = DECK_CSS + BACKDROP_CSS
  root.appendChild(style)
  const canvas = document.createElement('canvas')
  canvas.className = 'hd-sky'
  root.appendChild(canvas)
  const orb = document.createElement('div')
  orb.className = 'hd-orb hd-orb-page'
  orb.innerHTML = `${orbSvg(40)}<span class="hd-orb-label"></span>`
  root.appendChild(orb)
  const label = orb.querySelector('.hd-orb-label') as HTMLElement
  const setTitle = (title: string) => {
    const text = title.toUpperCase()
    if (label.textContent === text) return
    label.textContent = text
    // Long names (BENCHMARK) get smaller letters so they stay inside the core.
    label.style.fontSize = text.length > 7 ? '10px' : text.length > 5 ? '12px' : '14px'
  }
  setTitle(opts.title)

  const sky = createSky(canvas, { mode: opts.mode, quiet: true })
  const size = () => sky.resize(root.clientWidth || 1200, root.clientHeight || 800)
  size()
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { size(); if (reduced) sky.draw(0) }) : null
  ro?.observe(root)
  const onMove = (e: PointerEvent) => {
    const r = root.getBoundingClientRect()
    sky.pointer(e.clientX - r.left, e.clientY - r.top)
  }
  window.addEventListener('pointermove', onMove, { passive: true })

  let raf = 0
  let alive = true
  let lastPaint = 0
  const frame = (t: number) => {
    if (!alive) return
    if (t - lastPaint >= FRAME_MS && !document.hidden) { lastPaint = t; sky.draw(t) }
    raf = requestAnimationFrame(frame)
  }
  if (reduced) sky.draw(0)
  else raf = requestAnimationFrame(frame)

  return {
    setTitle,
    setMode(mode) { sky.setMode(mode); if (reduced) sky.draw(0) },
    setLevel: sky.setLevel,
    destroy() {
      alive = false
      cancelAnimationFrame(raf)
      ro?.disconnect()
      window.removeEventListener('pointermove', onMove)
      root.innerHTML = ''
      root.classList.remove('hd-backdrop', 'hd-reduced')
    },
  }
}
