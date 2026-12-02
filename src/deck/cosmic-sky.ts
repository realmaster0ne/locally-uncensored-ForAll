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

export function createCosmicSky(canvas: HTMLCanvasElement, opts: SkyOptions = {}, ratioCap = 2): CosmicSky {
  const ctx = canvas.getContext('2d')
  const dpr = skyRatio(ratioCap)
  const helixAt = opts.helixAt === undefined ? 0.3 : opts.helixAt
  const stars = Array.from({ length: opts.stars ?? 260 }, () => ({ x: Math.random(), y: Math.random(), z: Math.random() * 0.9 + 0.1, tw: Math.random() * 6.28 }))
  const nodes = Array.from({ length: opts.nodes ?? 34 }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.00012, vy: (Math.random() - 0.5) * 0.00012 }))
  const ripples: { x: number; y: number; t: number; hue: number }[] = []
  let W = 1
  let H = 1

  function resize(w: number, h: number) {
    W = Math.max(1, w)
    H = Math.max(1, h)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    canvas.style.width = `${W}px`
    canvas.style.height = `${H}px`
  }

  function draw(t: number, pointer: { x: number; y: number }) {
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const bg = ctx.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, 'rgb(4,6,15)'); bg.addColorStop(1, 'rgb(7,11,28)')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H)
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
    const px = (pointer.x - 0.5) * 30, py = (pointer.y - 0.5) * 30
    for (const s of stars) {
      const a = 0.35 + 0.65 * Math.abs(Math.sin(t / 900 * s.z + s.tw))
      ctx.fillStyle = `rgba(200,235,255,${(a * s.z).toFixed(3)})`
      const sz = s.z * 1.6
      ctx.fillRect(((s.x * W - px * s.z) % W + W) % W, ((s.y * H - py * s.z) % H + H) % H, sz, sz)
    }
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

/** The orbit ring of the core orb, as SVG markup. Used by the deck's orb and
 *  by the backdrop's page orbit, so both read as the same object. */
export function orbitSvg(): string {
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <circle cx="100" cy="100" r="92" class="hd-stroke hd-dash hd-spin-slow"/>
    <circle cx="100" cy="100" r="74" class="hd-stroke hd-dash2 hd-spin-rev"/>
    <circle cx="100" cy="100" r="56" class="hd-stroke hd-faint"/>
    <circle cx="100" cy="100" r="30" class="hd-core"/>
    <g class="hd-spin">${Array.from({ length: 24 }, (_, i) => `<line x1="100" y1="2" x2="100" y2="${i % 6 === 0 ? 14 : 8}" class="hd-stroke hd-bright" transform="rotate(${i * 15} 100 100)"/>`).join('')}</g>
  </svg>`
}
