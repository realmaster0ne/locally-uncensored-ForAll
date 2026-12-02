// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { GROUND_EVERY_MS, createCosmicSky, groundIsDue, nebulaeAt, orbitRings, orbitSvg } from '../cosmic-sky'

// jsdom has no canvas, so the sky gets a context that only counts what it is
// asked to do. That is all these tests need: how often the ground is painted.
function fakeContext() {
  const calls: Record<string, number> = {}
  const count = (name: string) => () => { calls[name] = (calls[name] ?? 0) + 1 }
  const gradient = { addColorStop: () => {} }
  const ctx = {
    calls,
    setTransform: count('setTransform'),
    createLinearGradient: () => { count('linear')(); return gradient },
    createRadialGradient: () => { count('radial')(); return gradient },
    fillRect: count('fillRect'),
    drawImage: count('drawImage'),
    beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, stroke: () => {}, arc: () => {}, fill: () => {},
    globalCompositeOperation: 'source-over', globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1,
  }
  return ctx
}

function fakeCanvas(ctx: ReturnType<typeof fakeContext> | null) {
  return { width: 300, height: 150, style: {} as Record<string, string>, getContext: () => ctx } as unknown as HTMLCanvasElement
}

describe('the ground of the sky', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('is due when never painted, after its interval, and when the clock went back', () => {
    expect(groundIsDue(0, -Infinity)).toBe(true)
    expect(groundIsDue(1000 + GROUND_EVERY_MS - 1, 1000)).toBe(false)
    expect(groundIsDue(1000 + GROUND_EVERY_MS, 1000)).toBe(true)
    expect(groundIsDue(0, 1000)).toBe(true)
  })

  it('changes by less than a tenth of a brightness step between two paintings', () => {
    // A nebula fades evenly from its light in the middle to nothing at its
    // radius, so moving it by a part of the radius changes a pixel by that
    // part of its light. The radius is a fraction of the LONGER side, so the
    // bound holds for every screen.
    let most = 0
    for (let t = 0; t < 120_000; t += GROUND_EVERY_MS) {
      const a = nebulaeAt(t), b = nebulaeAt(t + GROUND_EVERY_MS)
      for (let i = 0; i < a.length; i++) {
        const alpha = Number(/,([\d.]+)\)$/.exec(a[i][3])?.[1])
        const moved = Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]) / a[i][2]
        most = Math.max(most, alpha * 255 * moved)
      }
    }
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThan(0.1)
  })

  it('is painted once and copied on the frames in between', () => {
    const main = fakeContext()
    const spare = fakeContext()
    vi.spyOn(document, 'createElement').mockImplementation((() => fakeCanvas(spare)) as unknown as typeof document.createElement)
    const sky = createCosmicSky(fakeCanvas(main), { stars: 5, nodes: 3 })
    sky.resize(800, 600)
    // six frames inside one interval
    for (let i = 0; i < 6; i++) sky.draw(1000 + i * 33, { x: 0.5, y: 0.5 })
    expect(spare.calls.linear).toBe(1)
    expect(spare.calls.radial).toBe(3)
    expect(main.calls.radial ?? 0).toBe(0)
    expect(main.calls.linear ?? 0).toBe(0)
    expect(main.calls.drawImage).toBe(6)
    // the next interval paints it once more
    sky.draw(1000 + GROUND_EVERY_MS, { x: 0.5, y: 0.5 })
    expect(spare.calls.radial).toBe(6)
    expect(main.calls.drawImage).toBe(7)
  })

  it('is painted again after a resize, whatever the clock says', () => {
    const main = fakeContext()
    const spare = fakeContext()
    vi.spyOn(document, 'createElement').mockImplementation((() => fakeCanvas(spare)) as unknown as typeof document.createElement)
    const sky = createCosmicSky(fakeCanvas(main), { stars: 1, nodes: 1 })
    sky.resize(800, 600)
    sky.draw(0, { x: 0.5, y: 0.5 })
    sky.draw(0, { x: 0.5, y: 0.5 })
    expect(spare.calls.radial).toBe(3)
    sky.resize(1000, 700)
    sky.draw(0, { x: 0.5, y: 0.5 })
    expect(spare.calls.radial).toBe(6)
  })

  it('paints the ground directly where a spare canvas cannot be had', () => {
    const main = fakeContext()
    vi.spyOn(document, 'createElement').mockImplementation((() => fakeCanvas(null)) as unknown as typeof document.createElement)
    const sky = createCosmicSky(fakeCanvas(main), { stars: 1, nodes: 1 })
    sky.resize(800, 600)
    sky.draw(0, { x: 0.5, y: 0.5 })
    sky.draw(33, { x: 0.5, y: 0.5 })
    expect(main.calls.radial).toBe(6)
    expect(main.calls.drawImage ?? 0).toBe(0)
  })

  it('draws nothing and does not throw without a canvas context', () => {
    const sky = createCosmicSky(fakeCanvas(null))
    sky.resize(800, 600)
    expect(() => sky.draw(0, { x: 0.5, y: 0.5 })).not.toThrow()
  })
})

describe('the page orbit as rings', () => {
  const shapes = (html: string) => [...html.matchAll(/<circle [^>]*r="(\d+)"[^>]*class="([^"]+)"/g)]
    .map((m) => `${m[1]}:${m[2].split(/\s+/).filter((c) => !c.startsWith('hd-spin')).join(' ')}`)

  it('holds the same shapes as the deck orb, in the same order', () => {
    expect(shapes(orbitRings())).toEqual(shapes(orbitSvg()))
    expect(orbitRings().match(/<line /g)).toHaveLength(24)
  })

  it('turns boxes, never a shape inside an SVG', () => {
    const html = orbitRings()
    expect(html.match(/class="lu-cosmic-ring[^"]*"/g)).toHaveLength(4)
    for (const turn of ['is-slow', 'is-rev', 'is-fast']) expect(html).toContain(`lu-cosmic-ring ${turn}`)
    expect(html).not.toContain('hd-spin')
  })

  it('keeps the core in the ring that stands still', () => {
    const still = orbitRings().split('<div class="lu-cosmic-ring').find((part) => part.startsWith('">'))
    expect(still).toContain('hd-core')
  })
})
