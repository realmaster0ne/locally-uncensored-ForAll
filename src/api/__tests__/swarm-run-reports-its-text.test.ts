/**
 * Fork, 2026-12-03: the model call of a swarm says how much text has come
 * while it streams, and why an answer is empty or ends early.
 *
 * It used to read the stream to its end without a word to anyone, and it
 * returned whatever it had: a stream the watchdog had ended and a model that
 * spent its whole budget on reasoning both came back as an empty text, which
 * the swarm showed as "empty answer".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ChatStreamChunk } from '../providers/types'

let chunks: ChatStreamChunk[] = []
let sent: { modelId: string; messages: { role: string; content: string }[]; options: Record<string, unknown> } | null = null
/** Runs between two chunks, with the index of the chunk about to be sent. */
let between: (index: number) => void = () => {}

vi.mock('../providers', () => ({
  getProviderForModel: (model: string) => ({
    modelId: model.replace(/^.*::/, ''),
    provider: {
      async *chatStream(modelId: string, messages: { role: string; content: string }[], options: Record<string, unknown>) {
        sent = { modelId, messages, options }
        for (let i = 0; i < chunks.length; i++) {
          between(i)
          yield chunks[i]
        }
      },
    },
  }),
}))

import { swarmComplete } from '../swarm-run'
import { isSwarmSilence, SwarmSilence } from '../../lib/swarm/swarm'

const text = (content: string): ChatStreamChunk => ({ content, done: false })
const thought = (thinking: string): ChatStreamChunk => ({ content: '', thinking, done: false })
const end = (finishReason?: string): ChatStreamChunk => ({ content: '', done: true, finishReason })

function watching() {
  const beats: [number, boolean][] = []
  const cuts: string[] = []
  return { beats, cuts, watch: { onText: (chars: number, thinking: boolean) => { beats.push([chars, thinking]) }, onCut: (why: string) => { cuts.push(why) } } }
}

const ask = (watch?: ReturnType<typeof watching>['watch'], signal = new AbortController().signal) =>
  swarmComplete('openai::kimi', 'SYSTEM', 'USER', signal, watch)

beforeEach(() => {
  chunks = []
  sent = null
  between = () => {}
})

describe('the call a swarm makes', () => {
  it('sends the system and the user text to the model, without tools and with thinking off', async () => {
    chunks = [text('hello'), end('stop')]
    expect(await ask()).toBe('hello')
    expect(sent?.modelId).toBe('kimi')
    expect(sent?.messages).toEqual([{ role: 'system', content: 'SYSTEM' }, { role: 'user', content: 'USER' }])
    expect(sent?.options.thinking).toBe(false)
    expect(sent?.options.tools).toBeUndefined()
  })

  it('reports the text as it arrives: the running count, piece by piece', async () => {
    chunks = [text('Once '), text('upon a '), text('time'), end('stop')]
    const w = watching()
    expect(await ask(w.watch)).toBe('Once upon a time')
    expect(w.beats).toEqual([[5, false], [12, false], [16, false]])
    expect(w.cuts).toEqual([])
  })

  it('counts reasoning as a sign of life, and says that it is reasoning until the first word of the answer', async () => {
    chunks = [thought('let me see'), thought(', yes'), text('Answer.'), end('stop')]
    const w = watching()
    expect(await ask(w.watch)).toBe('Answer.')
    expect(w.beats).toEqual([[10, true], [15, true], [22, false]])
  })

  it('a chunk without text is no beat', async () => {
    chunks = [text(''), text('a'), { content: '', done: false }, end('stop')]
    const w = watching()
    await ask(w.watch)
    expect(w.beats).toEqual([[1, false]])
  })

  it('works without anyone watching', async () => {
    chunks = [thought('hm'), text('fine'), end('length')]
    expect(await ask()).toBe('fine')
  })
})

describe('an answer that ended early', () => {
  it('cut at the length limit: the text is kept and the cut is said', async () => {
    chunks = [text('a draft that ends in the mid'), end('length')]
    const w = watching()
    expect(await ask(w.watch)).toBe('a draft that ends in the mid')
    expect(w.cuts).toEqual(['length'])
  })

  it('a dropped stream after some text: the text is kept and the cut is said', async () => {
    chunks = [text('half an answer'), end('disconnect')]
    const w = watching()
    expect(await ask(w.watch)).toBe('half an answer')
    expect(w.cuts).toEqual(['disconnect'])
  })

  it('a clean end is no cut', async () => {
    chunks = [text('whole'), end('stop')]
    const w = watching()
    await ask(w.watch)
    expect(w.cuts).toEqual([])
  })
})

describe('an empty answer has a reason', () => {
  it('the stream went silent or dropped before a word: a silence, which the swarm answers by asking again', async () => {
    chunks = [end('disconnect')]
    const err = await ask().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SwarmSilence)
    expect(isSwarmSilence(err)).toBe(true)
    expect((err as Error).message).toBe('the model went silent or the connection dropped')
  })

  it('the same when only reasoning had come before the line dropped: no word of an answer was received', async () => {
    chunks = [thought('let me see'), end('disconnect')]
    expect(isSwarmSilence(await ask().catch((e: unknown) => e))).toBe(true)
  })

  it('no other empty answer is a silence: the model did answer, and asking again would repeat it', async () => {
    chunks = [thought('a very long thought'), end('length')]
    expect(isSwarmSilence(await ask().catch((e: unknown) => e))).toBe(false)
    chunks = [text('<think>only a thought</think>'), end('stop')]
    expect(isSwarmSilence(await ask().catch((e: unknown) => e))).toBe(false)
  })

  it('the whole length limit went into reasoning', async () => {
    chunks = [thought('a very long thought'), end('length')]
    await expect(ask()).rejects.toThrow('the model used its whole length limit for reasoning and wrote no answer')
  })

  it('reasoning written into the answer and nothing after it', async () => {
    chunks = [text('<think>only a thought</think>'), end('stop')]
    await expect(ask()).rejects.toThrow('the model wrote its reasoning and no answer')
  })

  it('nothing at all, on a clean end: an empty text, which the swarm names itself', async () => {
    chunks = [end('stop')]
    expect(await ask()).toBe('')
  })
})

describe('Stop', () => {
  it('ends the call as stopped, and reports nothing after it', async () => {
    const abort = new AbortController()
    chunks = [text('one '), text('two '), text('three'), end('stop')]
    between = (i) => { if (i === 2) abort.abort() }
    const w = watching()
    await expect(ask(w.watch, abort.signal)).rejects.toThrow('stopped')
    expect(w.beats).toEqual([[4, false], [8, false]])
    expect(w.cuts).toEqual([])
  })
})
