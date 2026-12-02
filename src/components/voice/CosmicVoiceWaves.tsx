import { useEffect, useRef } from 'react'
import { voiceLevels } from '../../api/voice-session'
import type { VoiceMood } from './VoiceWaves'
import { isOutOfSight, watchWindowOnScreen } from '../../lib/window-on-screen'

// The cosmic face of the Voice waves (fork addition), shown while the cosmic
// look is on: a voice drawn as a piece of the sky. Aurora ribbons of nebula
// light stretch across the panel and open with the loudness of whoever is
// talking, comets of stardust ride along them, a galactic core in the middle
// swells with the voice, and loud moments throw sparks out into space.
// Same level source and moods as the plain waves; drawn outside React.

interface Props {
  mood: VoiceMood
  className?: string
  /** Where loudness comes from; the live session unless a test passes one. */
  levels?: () => { mic: number; bot: number }
}

/** Hue pair per mood: the ribbons run from the first hue to the second. */
const HUES: Record<VoiceMood, readonly [number, number]> = {
  idle: [195, 265],
  starting: [200, 280],
  listening: [185, 225],
  thinking: [262, 305],
  speaking: [305, 175],
  waiting: [205, 250],
  muted: [220, 230],
}
const REST: Record<VoiceMood, number> = {
  idle: 0.26, starting: 0.2, listening: 0.24, thinking: 0.22, speaking: 0.2, waiting: 0.2, muted: 0.04,
}
const RIBBONS = 6
const DUST = 110
const MAX_SPARKS = 80

interface Dust { ribbon: number; u: number; speed: number; size: number; side: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; hue: number }

const lerp = (a: number, b: number, f: number) => a + (b - a) * f

/** One ribbon's height at position u (0..1) of the span. */
export function ribbonY(u: number, ribbon: number, t: number, reach: number): number {
  const envelope = Math.sin(Math.PI * u) ** 1.6
  // Two travelling waves per ribbon, so the strands cross and braid.
  const wave = 0.7 * Math.sin(u * (6 + ribbon * 1.9) + t * (1.7 + ribbon * 0.4) + ribbon * 1.3)
    + 0.3 * Math.sin(u * (15 + ribbon * 2.3) - t * (2.6 + ribbon * 0.3))
  const swell = 0.6 + 0.4 * Math.sin(u * 3.1 - t * 0.9 + ribbon)
  return reach * envelope * wave * swell
}

export function CosmicVoiceWaves({ mood, className = '', levels = voiceLevels }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const moodRef = useRef(mood)
  const levelsRef = useRef(levels)

  useEffect(() => { moodRef.current = mood }, [mood])
  useEffect(() => { levelsRef.current = levels }, [levels])

  useEffect(() => {
    const node = canvas.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const ctx = node.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    const measure = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      width = node.clientWidth
      height = node.clientHeight
      node.width = Math.max(1, Math.round(width * ratio))
      node.height = Math.max(1, Math.round(height * ratio))
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)

    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    const dust: Dust[] = Array.from({ length: DUST }, (_, i) => ({
      ribbon: i % RIBBONS, u: Math.random(), speed: 0.03 + Math.random() * 0.07, size: 0.6 + Math.random() * 1.6, side: Math.random() < 0.5 ? -1 : 1,
    }))
    const sparks: Spark[] = []
    let frame = 0
    let shown = 0
    let prevLevel = 0
    let rest = REST[moodRef.current]
    let hueA = HUES[moodRef.current][0]
    let hueB = HUES[moodRef.current][1]
    let lastMs = performance.now()

    // The window is asked while the waves are up (lib/window-on-screen): a
    // minimized window still gets animation frames in the desktop app.
    const unwatch = watchWindowOnScreen(() => {})
    let restTimer = 0

    const draw = (ms: number) => {
      // Nobody can see the waves: no paint, and a look four times a second
      // whether somebody is back. The talk itself goes on.
      if (!still && isOutOfSight()) {
        lastMs = ms
        restTimer = window.setTimeout(() => { restTimer = 0; frame = requestAnimationFrame(draw) }, 250)
        return
      }
      const now = moodRef.current
      const dt = Math.min(0.05, (ms - lastMs) / 1000)
      lastMs = ms
      const ease = still ? 1 : 0.05
      hueA = lerp(hueA, HUES[now][0], ease)
      hueB = lerp(hueB, HUES[now][1], ease)
      rest = lerp(rest, REST[now], ease)

      const heard = levelsRef.current()
      const raw = now === 'speaking' ? heard.bot : now === 'listening' ? heard.mic : 0
      const level = still ? (now === 'speaking' || now === 'listening' ? 0.3 : 0) : Math.min(1, Math.sqrt(raw) * 1.8)
      shown = level > shown ? shown + (level - shown) * 0.5 : shown * 0.93
      const t = still ? 0 : ms / 1000
      const muted = now === 'muted'
      const span = Math.max(40, width - 16)
      const mid = height / 2
      const unit = height / 200
      const baseReach = (rest * 190 + shown * 150 + (muted ? 0 : 10 * Math.sin(t * 0.8))) * Math.max(unit, 0.6)

      ctx.clearRect(0, 0, width, height)
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'

      // Galactic core: a soft glow that breathes and swells with the voice.
      const coreR = (26 + shown * 70 + (muted ? 0 : 6 * Math.sin(t * 1.4))) * Math.max(unit, 0.7)
      // Kept inside the canvas, or its edge shows as a square of light.
      const core = ctx.createRadialGradient(width / 2, mid, 0, width / 2, mid, Math.min(coreR * 2.4, mid * 0.98))
      core.addColorStop(0, `hsla(${hueA},100%,80%,${muted ? 0.05 : 0.12 + shown * 0.3})`)
      core.addColorStop(0.4, `hsla(${(hueA + hueB) / 2},100%,62%,${muted ? 0.03 : 0.08 + shown * 0.16})`)
      core.addColorStop(1, 'hsla(0,0%,0%,0)')
      ctx.fillStyle = core
      ctx.fillRect(0, 0, width, height)

      // Aurora ribbons: each one a thin band of light between two close curves.
      for (let r = 0; r < RIBBONS; r++) {
        const reach = baseReach * (1 - r * 0.09) * (r % 2 ? -1 : 1)
        const thick = (1.2 + (RIBBONS - r) * 0.6 + shown * 5) * Math.max(unit, 0.6)
        const grad = ctx.createLinearGradient(width / 2 - span / 2, 0, width / 2 + span / 2, 0)
        const alpha = (muted ? 0.08 : 0.18 + shown * 0.5) * (1 - r * 0.09)
        grad.addColorStop(0, `hsla(${hueA},100%,65%,0)`)
        grad.addColorStop(0.2, `hsla(${hueA},100%,66%,${alpha})`)
        grad.addColorStop(0.5, `hsla(${lerp(hueA, hueB, 0.5)},100%,74%,${Math.min(1, alpha * 1.4)})`)
        grad.addColorStop(0.8, `hsla(${hueB},100%,66%,${alpha})`)
        grad.addColorStop(1, `hsla(${hueB},100%,65%,0)`)
        ctx.fillStyle = grad
        ctx.beginPath()
        const steps = Math.max(24, Math.floor(span / 4))
        for (let i = 0; i <= steps; i++) {
          const u = i / steps
          const x = width / 2 - span / 2 + u * span
          const y = mid + ribbonY(u, r, t, reach) - thick * Math.sin(Math.PI * u)
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
        }
        for (let i = steps; i >= 0; i--) {
          const u = i / steps
          const x = width / 2 - span / 2 + u * span
          ctx.lineTo(x, mid + ribbonY(u, r, t, reach) + thick * Math.sin(Math.PI * u))
        }
        ctx.closePath()
        ctx.fill()
        // A bright filament along the lead ribbons.
        if (r < 2) {
          ctx.strokeStyle = `hsla(${lerp(hueA, hueB, 0.5)},100%,90%,${muted ? 0.1 : 0.35 + shown * 0.5})`
          ctx.lineWidth = 0.9
          ctx.beginPath()
          for (let i = 0; i <= steps; i++) {
            const u = i / steps
            const x = width / 2 - span / 2 + u * span
            const y = mid + ribbonY(u, r, t, reach)
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
          }
          ctx.stroke()
        }
      }

      // Stardust comets riding the ribbons, faster and brighter with the voice.
      for (const d of dust) {
        if (!still) d.u = (d.u + d.speed * dt * (0.6 + shown * 3)) % 1
        const reach = baseReach * (1 - d.ribbon * 0.09) * (d.ribbon % 2 ? -1 : 1)
        const x = width / 2 - span / 2 + d.u * span
        const y = mid + ribbonY(d.u, d.ribbon, t, reach) + d.side * 3 * Math.sin(t * 2 + d.u * 9)
        const edge = Math.sin(Math.PI * d.u)
        const a = (muted ? 0.15 : 0.35 + shown * 0.6) * edge
        const hue = lerp(hueA, hueB, d.u)
        ctx.fillStyle = `hsla(${hue},100%,85%,${a})`
        ctx.beginPath(); ctx.arc(x, y, d.size * (1 + shown), 0, 6.283); ctx.fill()
        ctx.strokeStyle = `hsla(${hue},100%,75%,${a * 0.45})`
        ctx.lineWidth = d.size * 0.8
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 6 - shown * 14, y); ctx.stroke()
      }

      // Loud moments throw sparks out of the core.
      if (!still && !muted && level - prevLevel > 0.08 && sparks.length < MAX_SPARKS) {
        const n = Math.round(4 + level * 10)
        for (let i = 0; i < n; i++) {
          const ang = Math.random() * Math.PI * 2
          const v = (40 + Math.random() * 120) * (0.5 + level)
          sparks.push({ x: width / 2, y: mid, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v * 0.45, life: 1, hue: lerp(hueA, hueB, Math.random()) })
        }
      }
      prevLevel = level
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]
        s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= 0.985; s.vy *= 0.985; s.life -= dt * 0.9
        if (s.life <= 0) { sparks.splice(i, 1); continue }
        ctx.fillStyle = `hsla(${s.hue},100%,80%,${s.life * 0.9})`
        ctx.fillRect(s.x, s.y, 1.6, 1.6)
      }

      ctx.restore()
      frame = still ? window.setTimeout(() => draw(performance.now()), 250) : requestAnimationFrame(draw)
    }
    draw(performance.now())

    return () => {
      observer.disconnect()
      unwatch()
      window.clearTimeout(restTimer)
      if (still) window.clearTimeout(frame)
      else cancelAnimationFrame(frame)
    }
  }, [])

  return <canvas ref={canvas} aria-hidden="true" data-testid="voice-waves" data-mood={mood} data-look="cosmic" data-cosmic-anchor className={`block w-full ${className}`} />
}
