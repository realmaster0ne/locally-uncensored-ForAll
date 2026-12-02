// The night sky of the fork's cosmic look (fork addition), shared by the
// Nebula Deck and the backdrop behind every page: deep-space gradient,
// drifting nebulae, parallax stars, a slow constellation web, a double-helix
// "data river" and tap ripples. One canvas, drawn outside React.

export interface SkyOptions {
  /** Star count; the backdrop uses fewer than the full-screen deck. */
  stars?: number
  /** Constellation nodes. */
  nodes?: number
  /** Where the helix runs, as a fraction of the width; null hides it. */
  helixAt?: number | null
}

export interface CosmicSky {
  resize: (w: number, h: number) => void
  draw: (t: number, pointer: { x: number; y: number }) => void
  burst: (x: number, y: number, hue: number) => void
}

/** Pixel ratio for a canvas that repaints every frame: capped, so a 4K
 *  screen does not pay for pixels nobody can tell apart. */
export function skyRatio(cap = 2): number {
  return Math.min(cap, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
}

/** How often the ground is painted again. In this time the light of a nebula
 *  changes by less than a tenth of one brightness step at any pixel, on a
 *  screen of any size: a change no screen can show. */
export const GROUND_EVERY_MS = 200

/** Where the three nebulae stand at time `t` (fractions of the width and the
 *  height, radius as a fraction of the longer side) and their light. */
export function nebulaeAt(t: number): [number, number, number, string][] {
  return [
    [0.22 + Math.sin(t / 9000) * 0.04, 0.3, 0.5, 'rgba(32,190,255,0.16)'],
    [0.78, 0.68 + Math.cos(t / 11000) * 0.05, 0.55, 'rgba(255,72,170,0.11)'],
    [0.55, 0.12, 0.35, 'rgba(120,90,255,0.12)'],
  ]
}

/** Whether the ground has to be painted again: never painted, due, or the
 *  clock went backwards (a still frame asks for time 0 again). */
export function groundIsDue(t: number, paintedAt: number): boolean {
  return t - paintedAt >= GROUND_EVERY_MS || t < paintedAt
}

export function createCosmicSky(canvas: HTMLCanvasElement, opts: SkyOptions = {}, ratioCap = 2): CosmicSky {
  const ctx = canvas.getContext('2d')
  const dpr = skyRatio(ratioCap)
  const helixAt = opts.helixAt === undefined ? 0.3 : opts.helixAt
  const stars = Array.from({ length: opts.stars ?? 260 }, () => ({ x: Math.random(), y: Math.random(), z: Math.random() * 0.9 + 0.1, tw: Math.random() * 6.28 }))
  const nodes = Array.from({ length: opts.nodes ?? 34 }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.00012, vy: (Math.random() - 0.5) * 0.00012 }))
  const ripples: { x: number; y: number; t: number; hue: number }[] = []
  let W = 1
  let H = 1

  // The ground: the deep-space gradient and the three nebulae. Four fills of
  // the whole canvas, three of them blended, used to run on every frame. The
  // light in them moves a few pixels a second, so it is painted to a spare
  // canvas of the same size five times a second and copied from there. The
  // copy is pixel for pixel what the fills painted.
  let ground: HTMLCanvasElement | null = null
  let groundCtx: CanvasRenderingContext2D | null = null
  let groundAt = -Infinity

  function resize(w: number, h: number) {
    W = Math.max(1, w)
    H = Math.max(1, h)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    canvas.style.width = `${W}px`
    canvas.style.height = `${H}px`
    groundAt = -Infinity
  }

  function paintGround(c: CanvasRenderingContext2D, t: number) {
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.globalCompositeOperation = 'source-over'
    const bg = c.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, 'rgb(4,6,15)'); bg.addColorStop(1, 'rgb(7,11,28)')
    c.fillStyle = bg; c.fillRect(0, 0, W, H)
    c.globalCompositeOperation = 'lighter'
    for (const [nx, ny, nr, col] of nebulaeAt(t)) {
      const g = c.createRadialGradient(nx * W, ny * H, 0, nx * W, ny * H, nr * Math.max(W, H))
      g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)')
      c.fillStyle = g; c.fillRect(0, 0, W, H)
    }
  }

  /** The spare canvas, sized like the sky as it is now. Null where a canvas
   *  cannot be had, and the ground is then painted directly as before. */
  function groundFor(): CanvasRenderingContext2D | null {
    if (!ground) {
      ground = document.createElement('canvas')
      groundCtx = ground.getContext('2d')
    }
    if (!groundCtx) return null
    if (ground.width !== canvas.width || ground.height !== canvas.height) {
      ground.width = canvas.width
      ground.height = canvas.height
      groundAt = -Infinity
    }
    return groundCtx
  }

  function draw(t: number, pointer: { x: number; y: number }) {
    if (!ctx) return
    const gctx = groundFor()
    // A canvas without a size cannot be copied from (it would throw).
    if (gctx && ground && ground.width > 0 && ground.height > 0) {
      if (groundIsDue(t, groundAt)) { paintGround(gctx, t); groundAt = t }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalCompositeOperation = 'source-over'
      ctx.drawImage(ground, 0, 0)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalCompositeOperation = 'lighter'
    } else {
      paintGround(ctx, t)
    }
    const px = (pointer.x - 0.5) * 30, py = (pointer.y - 0.5) * 30
    // One colour for every star, its brightness through the alpha of the
    // canvas: no colour string to build and parse per star and frame.
    ctx.fillStyle = 'rgb(200,235,255)'
    for (const s of stars) {
      const a = 0.35 + 0.65 * Math.abs(Math.sin(t / 900 * s.z + s.tw))
      ctx.globalAlpha = a * s.z
      const sz = s.z * 1.6
      ctx.fillRect(((s.x * W - px * s.z) % W + W) % W, ((s.y * H - py * s.z) % H + H) % H, sz, sz)
    }
    ctx.globalAlpha = 1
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
    if (helixAt !== null) {
      const hx = W * helixAt + px * 0.4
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
    }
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

  return { resize, draw, burst: (x, y, hue) => { ripples.push({ x, y, t: performance.now(), hue }) } }
}

const ORBIT_TICKS = Array.from({ length: 24 }, (_, i) => `<line x1="100" y1="2" x2="100" y2="${i % 6 === 0 ? 14 : 8}" class="hd-stroke hd-bright" transform="rotate(${i * 15} 100 100)"/>`).join('')

/** The orbit ring of the core orb, as SVG markup. Used by the deck's orb. */
export function orbitSvg(): string {
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <circle cx="100" cy="100" r="92" class="hd-stroke hd-dash hd-spin-slow"/>
    <circle cx="100" cy="100" r="74" class="hd-stroke hd-dash2 hd-spin-rev"/>
    <circle cx="100" cy="100" r="56" class="hd-stroke hd-faint"/>
    <circle cx="100" cy="100" r="30" class="hd-core"/>
    <g class="hd-spin">${ORBIT_TICKS}</g>
  </svg>`
}

/** The same orbit for the backdrop's page orbit, as stacked rings: the same
 *  shapes in the same order, but every ring that turns is its own box.
 *
 *  Why not the one SVG: a ring turning INSIDE an SVG is animated on the main
 *  thread. Measured on an idle page, the app then recalculated its styles,
 *  ran layout and painted on every single frame, for as long as it was open
 *  (54 times a second in the trace; with the look off it does none of that).
 *  A turning box is moved by the compositor from a picture painted once: the
 *  page comes to rest, and the rings keep turning smoothly while the app is
 *  busy with an answer. */
export function orbitRings(): string {
  const ring = (turn: '' | ' is-slow' | ' is-rev' | ' is-fast', shapes: string) =>
    `<div class="lu-cosmic-ring${turn}"><svg viewBox="0 0 200 200" aria-hidden="true">${shapes}</svg></div>`
  return [
    ring(' is-slow', '<circle cx="100" cy="100" r="92" class="hd-stroke hd-dash"/>'),
    ring(' is-rev', '<circle cx="100" cy="100" r="74" class="hd-stroke hd-dash2"/>'),
    ring('', '<circle cx="100" cy="100" r="56" class="hd-stroke hd-faint"/><circle cx="100" cy="100" r="30" class="hd-core"/>'),
    ring(' is-fast', ORBIT_TICKS),
  ].join('')
}
