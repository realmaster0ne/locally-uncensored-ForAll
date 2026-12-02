// The nebula sky (fork addition): the canvas behind the Nebula Deck and behind
// every page of the app (deck/backdrop.ts). Parallax stars, drifting nebulae,
// a constellation web, a double helix "data river" and tap ripples.
//
// In `voice` mode the sky also sings: ribbons of light run across the screen
// like a voice print stretched over a galaxy, sparks ride along them and a
// ring around the centre pulses with the level (the real microphone level
// when the caller feeds it, a slow breath otherwise).

export type SkyMode = 'calm' | 'voice'

export interface Sky {
  resize: (w: number, h: number) => void
  draw: (t: number) => void
  pointer: (x: number, y: number) => void
  burst: (x: number, y: number, hue: number) => void
  setMode: (mode: SkyMode) => void
  /** 0..1, the loudness the voice lines follow. */
  setLevel: (level: number) => void
}

/** The height of one voice ribbon at `x` (0..1 across the screen). Pure, for the tests.
 *  Loud in the middle, silent at both edges, and never flat while a level is given. */
export function voiceRibbon(x: number, t: number, k: number, level: number): number {
  const env = Math.exp(-Math.pow((x - 0.5) / 0.3, 2))
  const a = 0.25 + Math.max(0, Math.min(1, level)) * 0.75
  const w = Math.sin(x * 9 + t * 1.7 + k * 1.3) * 0.5
    + Math.sin(x * 23 - t * 2.6 + k * 0.7) * 0.3
    + Math.sin(x * 47 + t * 4.1 + k * 2.1) * 0.2
  return w * env * a
}

export function createSky(canvas: HTMLCanvasElement, opts: { mode?: SkyMode; quiet?: boolean } = {}): Sky {
  const ctx = canvas.getContext('2d')
  const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
  // `quiet` is the page background: fewer, dimmer things, so text stays readable.
  const dim = opts.quiet ? 0.6 : 1
  const stars = Array.from({ length: opts.quiet ? 170 : 260 }, () => ({ x: Math.random(), y: Math.random(), z: Math.random() * 0.9 + 0.1, tw: Math.random() * 6.28 }))
  const nodes = Array.from({ length: opts.quiet ? 22 : 34 }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.00012, vy: (Math.random() - 0.5) * 0.00012 }))
  const sparks = Array.from({ length: 46 }, () => ({ x: Math.random(), k: Math.floor(Math.random() * 5), v: 0.00004 + Math.random() * 0.00012 }))
  const ripples: { x: number; y: number; t: number; hue: number }[] = []
  let W = 1, H = 1
  let ptr = { x: 0.5, y: 0.5 }
  let mode: SkyMode = opts.mode ?? 'calm'
  let level = 0
  let shown = 0
  let last = 0

  function voice(t: number, dt: number) {
    if (!ctx) return
    const ts = t / 1000
    // Ease towards the level so the lines swell instead of jumping.
    const target = level > 0.01 ? level : 0.18 + 0.12 * Math.sin(ts * 0.9)
    shown += (target - shown) * 0.12
    const cy = H / 2
    const amp = Math.min(H * 0.26, 220)
    const hues = [188, 205, 262, 300, 325]
    for (let k = 0; k < 5; k++) {
      const g = ctx.createLinearGradient(0, 0, W, 0)
      g.addColorStop(0, `hsla(${hues[k]},100%,65%,0)`)
      g.addColorStop(0.5, `hsla(${hues[k]},100%,70%,${0.55 - k * 0.07})`)
      g.addColorStop(1, `hsla(${hues[(k + 2) % 5]},100%,65%,0)`)
      ctx.strokeStyle = g
      ctx.lineWidth = k === 0 ? 2 : 1.2
      ctx.beginPath()
      for (let px = 0; px <= W; px += 6) {
        const y = cy + voiceRibbon(px / W, ts, k, shown) * amp
        if (px === 0) ctx.moveTo(px, y); else ctx.lineTo(px, y)
      }
      ctx.stroke()
    }
    // Sparks riding the ribbons.
    for (const s of sparks) {
      s.x += s.v * dt * (0.6 + shown * 2)
      if (s.x > 1) s.x -= 1
      const y = cy + voiceRibbon(s.x, ts, s.k, shown) * amp
      const a = Math.exp(-Math.pow((s.x - 0.5) / 0.32, 2))
      ctx.fillStyle = `hsla(${hues[s.k]},100%,85%,${(a * 0.9).toFixed(3)})`
      ctx.beginPath(); ctx.arc(s.x * W, y, 1.2 + a * 1.4, 0, 6.283); ctx.fill()
    }
    // The voice ring: a circular wave around the centre.
    const base = 150
    for (let ring = 0; ring < 2; ring++) {
      ctx.strokeStyle = ring ? 'hsla(320,100%,70%,0.35)' : 'hsla(190,100%,70%,0.5)'
      ctx.lineWidth = 1.2
      ctx.beginPath()
      for (let i = 0; i <= 180; i++) {
        const a = (i / 180) * Math.PI * 2
        const r = base + ring * 16 + (Math.sin(a * 9 + ts * 2.2 + ring) * 0.6 + Math.sin(a * 17 - ts * 3.1) * 0.4) * (6 + shown * 34)
        const x = W / 2 + Math.cos(a) * r, y = cy + Math.sin(a) * r
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.closePath(); ctx.stroke()
    }
  }

  return {
    resize(w, h) {
      W = Math.max(1, w); H = Math.max(1, h)
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr)
      canvas.style.width = `${W}px`; canvas.style.height = `${H}px`
    },
    pointer(x, y) { ptr = { x: x / W, y: y / H } },
    burst(x, y, hue) { ripples.push({ x, y, t: performance.now(), hue }) },
    setMode(m) { mode = m },
    setLevel(v) { level = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0 },
    draw(t) {
      if (!ctx) return
      const dt = last ? Math.min(64, t - last) : 16
      last = t
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const bg = ctx.createLinearGradient(0, 0, 0, H)
      bg.addColorStop(0, 'rgb(4,6,15)'); bg.addColorStop(1, 'rgb(7,11,28)')
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H)
      const neb: [number, number, number, string][] = [
        [0.22 + Math.sin(t / 9000) * 0.04, 0.3, 0.5, `rgba(32,190,255,${0.16 * dim})`],
        [0.78, 0.68 + Math.cos(t / 11000) * 0.05, 0.55, `rgba(255,72,170,${0.11 * dim})`],
        [0.55, 0.12, 0.35, `rgba(120,90,255,${0.12 * dim})`],
      ]
      ctx.globalCompositeOperation = 'lighter'
      for (const [nx, ny, nr, c] of neb) {
        const g = ctx.createRadialGradient(nx * W, ny * H, 0, nx * W, ny * H, nr * Math.max(W, H))
        g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
      }
      const px = (ptr.x - 0.5) * 30, py = (ptr.y - 0.5) * 30
      for (const s of stars) {
        const a = 0.35 + 0.65 * Math.abs(Math.sin(t / 900 * s.z + s.tw))
        ctx.fillStyle = `rgba(200,235,255,${(a * s.z * dim).toFixed(3)})`
        const sz = s.z * 1.6
        ctx.fillRect(((s.x * W - px * s.z) % W + W) % W, ((s.y * H - py * s.z) % H + H) % H, sz, sz)
      }
      for (const n of nodes) { n.x += n.vx * dt; n.y += n.vy * dt; if (n.x < 0 || n.x > 1) n.vx *= -1; if (n.y < 0 || n.y > 1) n.vy *= -1 }
      ctx.lineWidth = 0.7
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const d = Math.hypot((nodes[i].x - nodes[j].x) * W, (nodes[i].y - nodes[j].y) * H)
        if (d < 170) {
          ctx.strokeStyle = `rgba(90,220,255,${(0.22 * dim * (1 - d / 170)).toFixed(3)})`
          ctx.beginPath(); ctx.moveTo(nodes[i].x * W, nodes[i].y * H); ctx.lineTo(nodes[j].x * W, nodes[j].y * H); ctx.stroke()
        }
      }
      ctx.fillStyle = `rgba(140,240,255,${0.8 * dim})`
      for (const n of nodes) { ctx.beginPath(); ctx.arc(n.x * W, n.y * H, 1.6, 0, 6.283); ctx.fill() }
      if (mode === 'voice') voice(t, dt)
      else {
        // Data river: a double helix down the left third.
        const hx = W * 0.3 + px * 0.4
        for (let k = 0; k < 2; k++) {
          ctx.strokeStyle = k ? `rgba(255,90,190,${0.35 * dim})` : `rgba(60,220,255,${0.45 * dim})`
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
    },
  }
}
