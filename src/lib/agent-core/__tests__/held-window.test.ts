import { describe, it, expect, beforeEach } from 'vitest'
import { heldWindow, learnHeldWindow, refitForServer, retryWindowFor, __resetHeldWindowsForTests } from '../held-window'

const refusal = (prompt: number, ctx: number) => new Error(`request (${prompt} tokens) exceeds the available context size (${ctx} tokens), try increasing it`)

beforeEach(() => __resetHeldWindowsForTests())

describe('the window a server really holds', () => {
  it('is the resolved one until a refusal says less, and only ever shrinks', () => {
    expect(heldWindow('m', 32_000)).toBe(32_000)
    learnHeldWindow('m', 32_000, 8192)
    expect(heldWindow('m', 32_000)).toBe(8192)
    learnHeldWindow('m', 32_000, 16_384)
    expect(heldWindow('m', 32_000)).toBe(8192)
    // Another model, or the same one resolved at another size, starts fresh.
    expect(heldWindow('other', 32_000)).toBe(32_000)
    expect(heldWindow('m', 131_072)).toBe(131_072)
  })

  it('a number too small to work with is not learned', () => {
    learnHeldWindow('m', 32_000, 512)
    expect(heldWindow('m', 32_000)).toBe(32_000)
  })
})

describe('the retry window from a refusal', () => {
  it('scales the server window to our own estimate, with room to spare', () => {
    // We estimated 9000 where the server counted 8956: about the same tokens.
    const r = retryWindowFor(refusal(8956, 8192), 9000)!
    expect(r.overflow.window).toBe(8192)
    expect(r.window).toBe(Math.floor(8192 * 0.95))
    // Our estimate reads low: the server counted twice as many.
    expect(retryWindowFor(refusal(20_000, 8192), 10_000)!.window).toBe(Math.floor(8192 * 0.5 * 0.95))
  })

  it('anything else is no retry', () => {
    expect(retryWindowFor(new Error('HTTP 500 upstream error'), 9000)).toBeNull()
    expect(retryWindowFor(new Error('the request exceeds the available context size'), 9000)).toBeNull()
  })
})

describe('the refused request, shortened', () => {
  it('may shorten the newest message too, and keeps the system prompt', () => {
    const big = 'x'.repeat(60_000)
    const messages = [
      { role: 'system', content: 'You are an agent.' },
      { role: 'user', content: 'Find the bug.' },
      { role: 'tool', content: big },
    ]
    const fit = refitForServer(messages, 8000, 500)
    expect(fit.fits).toBe(true)
    expect(fit.messages[0]).toBe(messages[0])
    expect(fit.messages[2].content.length).toBeLessThan(big.length)
    expect(messages[2].content).toBe(big)
  })
})
