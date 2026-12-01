// Nebula Deck (fork addition): a touch-first holographic desktop for the app.
//
// Framework-free on purpose: the app mounts it from React (components/deck/
// NebulaDeck.tsx), and the same file builds the stand-alone browser preview.
// Everything is drawn here: a canvas sky (parallax stars, drifting nebulae, a
// constellation web and a double helix "data river"), and on top of it the
// modules, DOM panels with live SVG art that can be dragged, flung, pinched,
// rotated and opened with a double tap.
//
// Gestures (Pointer Events, so mouse, pen and touch behave the same):
//   one finger   drag, release to fling (inertia with friction)
//   two fingers  pinch to scale, twist to rotate
//   double tap   open the module (also the Open chip, or Enter)
//   wheel        scale; Shift+wheel rotates
//   arrow keys   move a focused module; + and - scale it
// The core orb in the middle pulls every module back into orbit.

import { DECK_CSS } from './holodeck-css'

export type DeckKind = 'rings' | 'radar' | 'bars' | 'helix' | 'orbits' | 'hex' | 'clock' | 'pulse'

export interface DeckModuleSpec {
  id: string
  title: string
  /** Two or three letters shown in the module's badge. */
  glyph: string
  kind: DeckKind
  /** Hue in degrees for this module's light. */
  hue: number
  /** The live line under the art (model name, status...). */
  line?: string
  /** False for pure widgets such as the clock. */
  openable?: boolean
}

export interface DeckOptions {
  modules: DeckModuleSpec[]
  onOpen: (id: string) => void
  onExit?: () => void
  /** Where the layout is remembered; null to not remember it. */
  storageKey?: string | null
  reducedMotion?: boolean
  /** Brand line in the corner. */
  label?: string
}

export interface HoloDeck {
  setLine: (id: string, line: string) => void
  arrange: (mode: 'orbit' | 'scatter') => void
  destroy: () => void
}

interface Body {
  spec: DeckModuleSpec
  el: HTMLElement
  lineEl: HTMLElement
  x: number; y: number; r: number; s: number
  vx: number; vy: number; vr: number
  tx?: number; ty?: number; tr?: number; ts?: number
  z: number
  pointers: Map<number, { x: number; y: number }>
  lastTap: number
  moved: number
}

interface Saved { [id: string]: { x: number; y: number; r: number; s: number } }

const FRICTION = 0.92

/** Module size for the screen: phones get smaller cards so eight still fit. */
export function baseScale(w: number): number { return w < 700 ? 0.62 : w < 1000 ? 0.85 : 1 }
const MIN_S = 0.55
const MAX_S = 1.9

export function clamp(v: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, v)) }

/** Points on an ellipse around the centre, starting at the top, for `n` modules. */
export function orbitSlots(n: number, w: number, h: number): { x: number; y: number; r: number }[] {
  // Keep the cards (about 200 x 260 at full size) clear of the edges and the top bar.
  const rx = Math.max(110, Math.min(w * 0.36, w / 2 - 120))
  const ry = Math.max(120, Math.min(h * 0.34, h / 2 - 190))
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2
    return { x: w / 2 + Math.cos(a) * rx, y: h / 2 + Math.sin(a) * ry, r: Math.sin(a + Math.PI / 2) * 4 }
  })
}

/** Distance and angle between two pointers, for pinch and twist. */
export function pairGeometry(a: { x: number; y: number }, b: { x: number; y: number }) {
  return { d: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
}

const svgNS = 'http://www.w3.org/2000/svg'

function art(kind: DeckKind): string {
  switch (kind) {
    case 'rings': return `<svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="52" class="hd-stroke hd-dash hd-spin-slow"/>
      <circle cx="60" cy="60" r="40" class="hd-stroke hd-dash2 hd-spin-rev"/>
      <circle cx="60" cy="60" r="28" class="hd-stroke hd-faint"/>
      <g class="hd-spin"><path d="M60 8 A52 52 0 0 1 112 60" class="hd-stroke hd-bright"/></g>
      <circle cx="60" cy="60" r="12" class="hd-core"/>
      <circle cx="60" cy="60" r="18" class="hd-stroke hd-breathe"/></svg>`
    case 'radar': return `<svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="52" class="hd-stroke"/><circle cx="60" cy="60" r="34" class="hd-stroke hd-faint"/><circle cx="60" cy="60" r="16" class="hd-stroke hd-faint"/>
      <path d="M8 60H112M60 8V112" class="hd-stroke hd-faint"/>
      <g class="hd-spin"><path d="M60 60 L60 8 A52 52 0 0 1 105 34 Z" class="hd-sweep"/></g>
      <circle cx="82" cy="40" r="3" class="hd-blip"/><circle cx="38" cy="78" r="2.4" class="hd-blip hd-d2"/><circle cx="74" cy="88" r="2" class="hd-blip hd-d3"/></svg>`
    case 'bars': return `<svg viewBox="0 0 120 120" aria-hidden="true">${Array.from({ length: 11 }, (_, i) =>
      `<rect x="${8 + i * 10}" y="30" width="6" height="60" rx="2" class="hd-bar" style="animation-delay:${(i * 0.13).toFixed(2)}s"/>`).join('')}
      <path d="M4 96H116" class="hd-stroke hd-faint"/></svg>`
    case 'helix': return `<svg viewBox="0 0 120 120" aria-hidden="true">${Array.from({ length: 13 }, (_, i) => {
      const y = 6 + i * 9; const p = Math.sin(i * 0.62) * 34
      return `<line x1="${60 - p}" y1="${y}" x2="${60 + p}" y2="${y}" class="hd-stroke hd-faint"/><circle cx="${60 - p}" cy="${y}" r="3" class="hd-node"/><circle cx="${60 + p}" cy="${y}" r="3" class="hd-node hd-alt"/>`
    }).join('')}</svg>`
    case 'orbits': return `<svg viewBox="0 0 120 120" aria-hidden="true">
      <ellipse cx="60" cy="60" rx="52" ry="20" class="hd-stroke hd-faint"/><ellipse cx="60" cy="60" rx="52" ry="20" class="hd-stroke hd-faint" transform="rotate(60 60 60)"/><ellipse cx="60" cy="60" rx="52" ry="20" class="hd-stroke hd-faint" transform="rotate(-60 60 60)"/>
      <circle cx="60" cy="60" r="9" class="hd-core"/>
      <g class="hd-spin"><circle cx="112" cy="60" r="4" class="hd-node"/></g>
      <g class="hd-spin-rev"><circle cx="34" cy="15" r="3.4" class="hd-node hd-alt"/></g>
      <g class="hd-spin-slow"><circle cx="86" cy="105" r="3" class="hd-node"/></g></svg>`
    case 'hex': return `<svg viewBox="0 0 120 120" aria-hidden="true">${[[60, 60], [60, 28], [60, 92], [32, 44], [88, 44], [32, 76], [88, 76]].map(([x, y], i) =>
      `<polygon points="${hexPts(x, y, 14)}" class="hd-hex" style="animation-delay:${(i * 0.31).toFixed(2)}s"/>`).join('')}</svg>`
    case 'pulse': return `<svg viewBox="0 0 120 120" aria-hidden="true">
      <path d="M4 100H116M4 70H116M4 40H116" class="hd-stroke hd-faint"/>
      <path d="M4 86 L18 80 L30 84 L42 62 L54 70 L66 44 L78 52 L90 30 L102 38 L116 22" class="hd-stroke hd-bright hd-draw"/>
      <path d="M4 86 L18 80 L30 84 L42 62 L54 70 L66 44 L78 52 L90 30 L102 38 L116 22 L116 112 L4 112 Z" class="hd-area"/>
      <circle cx="116" cy="22" r="3.4" class="hd-blip"/></svg>`
    case 'clock': return `<div class="hd-clock"><span class="hd-time">--:--</span><span class="hd-date"></span></div>`
  }
}

function hexPts(cx: number, cy: number, r: number): string {
  return Array.from({ length: 6 }, (_, i) => {
    const a = Math.PI / 6 + (i * Math.PI) / 3
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`
  }).join(' ')
}

function load(key: string | null | undefined): Saved {
  if (!key) return {}
  try { return JSON.parse(localStorage.getItem(key) || '{}') as Saved } catch { return {} }
}
function save(key: string | null | undefined, bodies: Body[]) {
  if (!key) return
  const out: Saved = {}
  for (const b of bodies) out[b.spec.id] = { x: Math.round(b.x), y: Math.round(b.y), r: +b.r.toFixed(2), s: +b.s.toFixed(3) }
  try { localStorage.setItem(key, JSON.stringify(out)) } catch { /* layout just is not remembered */ }
}

export function mountHoloDeck(root: HTMLElement, opts: DeckOptions): HoloDeck {
  const reduced = opts.reducedMotion ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const style = document.createElement('style')
  style.textContent = DECK_CSS
  root.classList.add('hd-root')
  if (reduced) root.classList.add('hd-reduced')
  root.innerHTML = ''
  root.appendChild(style)

  const sky = document.createElement('canvas')
  sky.className = 'hd-sky'
  root.appendChild(sky)
  const layer = document.createElement('div')
  layer.className = 'hd-layer'
  root.appendChild(layer)

  // The core orb: tap to pull everything into orbit.
  const core = document.createElement('button')
  core.className = 'hd-orb'
  core.type = 'button'
  core.setAttribute('aria-label', 'Arrange modules in orbit')
  core.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true">
    <circle cx="100" cy="100" r="92" class="hd-stroke hd-dash hd-spin-slow"/>
    <circle cx="100" cy="100" r="74" class="hd-stroke hd-dash2 hd-spin-rev"/>
    <circle cx="100" cy="100" r="56" class="hd-stroke hd-faint"/>
    <circle cx="100" cy="100" r="30" class="hd-core"/>
    <g class="hd-spin">${Array.from({ length: 24 }, (_, i) => `<line x1="100" y1="2" x2="100" y2="${i % 6 === 0 ? 14 : 8}" class="hd-stroke hd-bright" transform="rotate(${i * 15} 100 100)"/>`).join('')}</g>
  </svg><span class="hd-orb-label">ORBIT</span>`
  layer.appendChild(core)

  const bar = document.createElement('div')
  bar.className = 'hd-bar-top'
  bar.innerHTML = `<span class="hd-brand">${escapeHtml(opts.label ?? 'NEBULA DECK')}</span>
    <span class="hd-hint">drag · fling · pinch · twist · double tap to open</span>
    <span class="hd-actions">
      <button type="button" data-act="scatter">Scatter</button>
      <button type="button" data-act="orbit">Orbit</button>
      ${opts.onExit ? '<button type="button" data-act="exit" class="hd-exit">Exit deck</button>' : ''}
    </span>`
  root.appendChild(bar)

  let W = root.clientWidth || 1200
  let H = root.clientHeight || 800
  const saved = load(opts.storageKey)
  const slots = orbitSlots(opts.modules.length, W, H)
  let zTop = 10

  const bodies: Body[] = opts.modules.map((spec, i) => {
    const el = document.createElement('div')
    el.className = `hd-mod hd-k-${spec.kind}`
    el.tabIndex = 0
    el.setAttribute('role', 'group')
    el.setAttribute('aria-label', `${spec.title}${spec.openable === false ? '' : ', double tap to open'}`)
    el.style.setProperty('--h', String(spec.hue))
    el.innerHTML = `<div class="hd-mod-head"><span class="hd-glyph">${escapeHtml(spec.glyph)}</span><span class="hd-title">${escapeHtml(spec.title)}</span></div>
      <div class="hd-art">${art(spec.kind)}</div>
      <div class="hd-line"></div>
      ${spec.openable === false ? '' : '<button type="button" class="hd-open">Open ▸</button>'}
      <span class="hd-corner hd-c1"></span><span class="hd-corner hd-c2"></span><span class="hd-corner hd-c3"></span><span class="hd-corner hd-c4"></span>`
    layer.appendChild(el)
    const lineEl = el.querySelector('.hd-line') as HTMLElement
    lineEl.textContent = spec.line ?? ''
    const s = saved[spec.id]
    const b: Body = {
      spec, el, lineEl,
      x: s ? s.x : slots[i].x, y: s ? s.y : slots[i].y, r: s ? s.r : slots[i].r, s: s ? s.s : baseScale(W),
      vx: 0, vy: 0, vr: 0, z: ++zTop, pointers: new Map(), lastTap: 0, moved: 0,
    }
    // Enter from the edge on first paint.
    if (!reduced && !s) { b.tx = b.x; b.ty = b.y; b.x = W / 2; b.y = H / 2; b.s = 0.3; b.ts = baseScale(W) }
    wire(b)
    return b
  })

  const tick = () => { const now = new Date(); for (const b of bodies) if (b.spec.kind === 'clock') {
    const t = b.el.querySelector('.hd-time'); const d = b.el.querySelector('.hd-date')
    if (t) t.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    if (d) d.textContent = now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
  } }
  tick()
  const clockTimer = setInterval(tick, 10_000)

  function front(b: Body) { b.z = ++zTop; b.el.style.zIndex = String(b.z) }

  function open(b: Body) {
    if (b.spec.openable === false) return
    burst(b.x, b.y, b.spec.hue)
    b.el.classList.add('hd-opening')
    setTimeout(() => opts.onOpen(b.spec.id), reduced ? 0 : 260)
  }

  function wire(b: Body) {
    const el = b.el
    let start: { d: number; ang: number; s: number; r: number } | null = null
    let last = { x: 0, y: 0, t: 0 }
    el.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.hd-open')) return
      el.setPointerCapture(e.pointerId)
      b.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      b.vx = b.vy = b.vr = 0
      b.tx = b.ty = b.tr = b.ts = undefined
      front(b)
      el.classList.add('hd-held')
      b.moved = 0
      last = { x: e.clientX, y: e.clientY, t: performance.now() }
      if (b.pointers.size === 2) {
        const [p, q] = [...b.pointers.values()]
        const g = pairGeometry(p, q)
        start = { d: g.d, ang: g.ang, s: b.s, r: b.r }
      }
    })
    el.addEventListener('pointermove', (e) => {
      const prev = b.pointers.get(e.pointerId)
      if (!prev) return
      const now = { x: e.clientX, y: e.clientY }
      if (b.pointers.size >= 2 && start) {
        b.pointers.set(e.pointerId, now)
        const [p, q] = [...b.pointers.values()]
        const g = pairGeometry(p, q)
        b.s = clamp(start.s * (g.d / Math.max(1, start.d)), MIN_S, MAX_S)
        b.r = start.r + ((g.ang - start.ang) * 180) / Math.PI
        b.moved += 10
        return
      }
      const dx = now.x - prev.x
      const dy = now.y - prev.y
      b.x += dx; b.y += dy
      b.moved += Math.abs(dx) + Math.abs(dy)
      const t = performance.now()
      const dt = Math.max(8, t - last.t)
      b.vx = ((now.x - last.x) / dt) * 16
      b.vy = ((now.y - last.y) / dt) * 16
      last = { x: now.x, y: now.y, t }
      b.pointers.set(e.pointerId, now)
    })
    const up = (e: PointerEvent) => {
      if (!b.pointers.has(e.pointerId)) return
      b.pointers.delete(e.pointerId)
      if (b.pointers.size < 2) start = null
      if (b.pointers.size > 0) return
      el.classList.remove('hd-held')
      if (performance.now() - last.t > 90) { b.vx = 0; b.vy = 0 }
      if (b.moved < 8) {
        const t = performance.now()
        if (t - b.lastTap < 340) { b.lastTap = 0; open(b) } else b.lastTap = t
      }
      persist()
    }
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', (e) => {
      e.preventDefault()
      if (e.shiftKey) b.r += e.deltaY * 0.15
      else b.s = clamp(b.s * (e.deltaY < 0 ? 1.06 : 0.94), MIN_S, MAX_S)
      front(b); persist()
    }, { passive: false })
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 60 : 20
      if (e.key === 'ArrowLeft') b.x -= step
      else if (e.key === 'ArrowRight') b.x += step
      else if (e.key === 'ArrowUp') b.y -= step
      else if (e.key === 'ArrowDown') b.y += step
      else if (e.key === '+' || e.key === '=') b.s = clamp(b.s * 1.08, MIN_S, MAX_S)
      else if (e.key === '-') b.s = clamp(b.s / 1.08, MIN_S, MAX_S)
      else if (e.key === 'Enter') { open(b); return }
      else return
      e.preventDefault(); front(b); persist()
    })
    el.querySelector('.hd-open')?.addEventListener('click', (e) => { e.stopPropagation(); open(b) })
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  function persist() {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => save(opts.storageKey, bodies), 400)
  }

  function arrange(mode: 'orbit' | 'scatter') {
    const pts = orbitSlots(bodies.length, W, H)
    bodies.forEach((b, i) => {
      b.vx = b.vy = b.vr = 0
      if (mode === 'orbit') { b.tx = pts[i].x; b.ty = pts[i].y; b.tr = pts[i].r; b.ts = baseScale(W) }
      else {
        b.tx = clamp(W * (0.12 + Math.random() * 0.76), 80, W - 80)
        b.ty = clamp(H * (0.16 + Math.random() * 0.7), 90, H - 80)
        b.tr = (Math.random() - 0.5) * 24; b.ts = baseScale(W) * (0.85 + Math.random() * 0.3)
      }
      if (reduced) { b.x = b.tx; b.y = b.ty; b.r = b.tr; b.s = b.ts; b.tx = b.ty = b.tr = b.ts = undefined }
    })
    burst(W / 2, H / 2, 190)
    persist()
  }

  core.addEventListener('click', () => arrange('orbit'))
  bar.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest('button')?.dataset.act
    if (act === 'orbit' || act === 'scatter') arrange(act)
    else if (act === 'exit') opts.onExit?.()
  })

  // Tap ripples
  const ripples: { x: number; y: number; t: number; hue: number }[] = []
  function burst(x: number, y: number, hue: number) { if (!reduced) ripples.push({ x, y, t: performance.now(), hue }) }

  // ── the sky ──
  const ctx = sky.getContext('2d')
  const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
  const stars = Array.from({ length: 260 }, () => ({ x: Math.random(), y: Math.random(), z: Math.random() * 0.9 + 0.1, tw: Math.random() * 6.28 }))
  const nodes = Array.from({ length: 34 }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.00012, vy: (Math.random() - 0.5) * 0.00012 }))
  let pointer = { x: 0.5, y: 0.5 }
  const onMove = (e: PointerEvent) => { pointer = { x: e.clientX / Math.max(1, W), y: e.clientY / Math.max(1, H) } }
  root.addEventListener('pointermove', onMove)

  function resize() {
    W = root.clientWidth || W
    H = root.clientHeight || H
    sky.width = Math.round(W * dpr); sky.height = Math.round(H * dpr)
    sky.style.width = `${W}px`; sky.style.height = `${H}px`
  }
  resize()
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null
  ro?.observe(root)

  function drawSky(t: number) {
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const bg = ctx.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, 'rgb(4,6,15)'); bg.addColorStop(1, 'rgb(7,11,28)')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H)
    // Nebulae
    const neb: [number, number, number, string][] = [
      [0.22 + Math.sin(t / 9000) * 0.04, 0.3, 0.5, 'rgba(32,190,255,0.16)'],
      [0.78, 0.68 + Math.cos(t / 11000) * 0.05, 0.55, 'rgba(255,72,170,0.11)'],
      [0.55, 0.12, 0.35, 'rgba(120,90,255,0.12)'],
    ]
    ctx.globalCompositeOperation = 'lighter'
    for (const [nx, ny, nr, c] of neb) {
      const g = ctx.createRadialGradient(nx * W, ny * H, 0, nx * W, ny * H, nr * Math.max(W, H))
      g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
    }
    // Stars with parallax
    const px = (pointer.x - 0.5) * 30, py = (pointer.y - 0.5) * 30
    for (const s of stars) {
      const a = 0.35 + 0.65 * Math.abs(Math.sin(t / 900 * s.z + s.tw))
      ctx.fillStyle = `rgba(200,235,255,${(a * s.z).toFixed(3)})`
      const sz = s.z * 1.6
      ctx.fillRect(((s.x * W - px * s.z) % W + W) % W, ((s.y * H - py * s.z) % H + H) % H, sz, sz)
    }
    // Constellation web
    for (const n of nodes) { n.x += n.vx * 16; n.y += n.vy * 16; if (n.x < 0 || n.x > 1) n.vx *= -1; if (n.y < 0 || n.y > 1) n.vy *= -1 }
    ctx.lineWidth = 0.7
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const dx = (nodes[i].x - nodes[j].x) * W, dy = (nodes[i].y - nodes[j].y) * H
      const d = Math.hypot(dx, dy)
      if (d < 170) {
        ctx.strokeStyle = `rgba(90,220,255,${(0.22 * (1 - d / 170)).toFixed(3)})`
        ctx.beginPath(); ctx.moveTo(nodes[i].x * W, nodes[i].y * H); ctx.lineTo(nodes[j].x * W, nodes[j].y * H); ctx.stroke()
      }
    }
    ctx.fillStyle = 'rgba(140,240,255,0.8)'
    for (const n of nodes) { ctx.beginPath(); ctx.arc(n.x * W, n.y * H, 1.6, 0, 6.283); ctx.fill() }
    // Data river: a double helix down the left third
    const hx = W * 0.3 + px * 0.4
    for (let k = 0; k < 2; k++) {
      ctx.strokeStyle = k ? 'rgba(255,90,190,0.35)' : 'rgba(60,220,255,0.45)'
      ctx.lineWidth = 1.2
      ctx.beginPath()
      for (let y = -20; y <= H + 20; y += 8) {
        const x = hx + Math.sin(y / 70 + t / 1400 + k * Math.PI) * 26
        if (y === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    // Ripples
    const now = performance.now()
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i]
      const age = (now - rp.t) / 900
      if (age > 1) { ripples.splice(i, 1); continue }
      ctx.strokeStyle = `hsla(${rp.hue},100%,70%,${(1 - age) * 0.8})`
      ctx.lineWidth = 2 * (1 - age) + 0.5
      ctx.beginPath(); ctx.arc(rp.x, rp.y, 20 + age * 160, 0, 6.283); ctx.stroke()
    }
    ctx.globalCompositeOperation = 'source-over'
  }

  // ── physics + paint loop ──
  let raf = 0
  let alive = true
  function frame(t: number) {
    if (!alive) return
    for (const b of bodies) {
      if (b.pointers.size === 0) {
        if (b.tx !== undefined && b.ty !== undefined) {
          b.x += (b.tx - b.x) * 0.12; b.y += (b.ty - b.y) * 0.12
          if (b.tr !== undefined) b.r += (b.tr - b.r) * 0.12
          if (b.ts !== undefined) b.s += (b.ts - b.s) * 0.12
          if (Math.abs(b.tx - b.x) < 0.5 && Math.abs(b.ty - b.y) < 0.5) { b.tx = b.ty = b.tr = b.ts = undefined }
        } else {
          b.x += b.vx; b.y += b.vy; b.r += b.vr
          b.vx *= FRICTION; b.vy *= FRICTION; b.vr *= FRICTION
          // Soft walls: a flung module bounces back inside.
          const m = 60
          if (b.x < m) { b.x = m; b.vx = Math.abs(b.vx) * 0.6 }
          if (b.x > W - m) { b.x = W - m; b.vx = -Math.abs(b.vx) * 0.6 }
          if (b.y < m + 30) { b.y = m + 30; b.vy = Math.abs(b.vy) * 0.6 }
          if (b.y > H - m) { b.y = H - m; b.vy = -Math.abs(b.vy) * 0.6 }
        }
      }
      b.el.style.transform = `translate(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px) translate(-50%, -50%) rotate(${b.r.toFixed(2)}deg) scale(${b.s.toFixed(3)})`
      b.el.style.zIndex = String(b.z)
    }
    core.style.transform = `translate(${W / 2}px, ${H / 2}px) translate(-50%, -50%)`
    drawSky(t)
    if (!reduced) raf = requestAnimationFrame(frame)
  }
  if (reduced) { frame(0) } else raf = requestAnimationFrame(frame)
  // With reduced motion there is no loop: repaint on each interaction.
  const kick = () => { if (reduced) requestAnimationFrame(frame) }
  root.addEventListener('pointermove', kick)
  root.addEventListener('pointerup', kick)
  root.addEventListener('keydown', kick)

  return {
    setLine(id, line) {
      const b = bodies.find((x) => x.spec.id === id)
      if (b && b.lineEl.textContent !== line) b.lineEl.textContent = line
    },
    arrange,
    destroy() {
      alive = false
      cancelAnimationFrame(raf)
      clearInterval(clockTimer)
      ro?.disconnect()
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointermove', kick)
      root.removeEventListener('pointerup', kick)
      root.removeEventListener('keydown', kick)
      save(opts.storageKey, bodies)
      root.innerHTML = ''
      root.classList.remove('hd-root', 'hd-reduced')
    },
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
}

// Exported for the tests.
export const __test = { art, hexPts, svgNS }
