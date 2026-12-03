// Swarm (fork addition): the real model call and web search for lib/swarm.
//
// Same call shape as lib/compact-run.ts: chatStream (which carries the
// no-chunk watchdog), no tools, thinking off, reasoning stripped from the
// text. The caller's signal reaches every call, so Stop ends the swarm.
//
// While a call streams it reports how much text has come (`watch.onText`),
// and at its end whether the answer was cut short (`watch.onCut`).

import { getProviderForModel } from './providers'
import { settleThinking } from '../lib/thinking-stripper'
import { runWebSearch } from '../lib/search-keys'
import type { SwarmComplete, SwarmSearch } from '../lib/swarm/swarm'

const SWARM_MAX_TOKENS = 4096

export const swarmComplete: SwarmComplete = async (model, system, user, signal, watch) => {
  const { provider, modelId } = getProviderForModel(model)
  let raw = ''
  // Everything received, reasoning included: the call's sign of life.
  let seen = 0
  let finish: string | undefined
  const stream = provider.chatStream(modelId, [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ], { maxTokens: SWARM_MAX_TOKENS, maxTokensIsDefault: true, thinking: false, signal })
  for await (const chunk of stream) {
    if (signal.aborted) break
    if (chunk.content) raw += chunk.content
    const got = (chunk.content?.length ?? 0) + (chunk.thinking?.length ?? 0)
    if (got) {
      seen += got
      watch?.onText?.(seen, raw.length === 0)
    }
    if (chunk.done) {
      finish = chunk.finishReason
      break
    }
  }
  if (signal.aborted) throw new Error('stopped')
  const text = settleThinking(raw, '', false).content.trim()
  const cut = finish === 'length' || finish === 'disconnect' ? finish : undefined
  if (!text) {
    // A stream that went silent ends as 'disconnect' without throwing
    // (api/stream-idle.ts), and a model that reasons can spend its whole
    // budget before the first word of an answer. Both came back as an empty
    // text, which the swarm showed as "empty answer" and nothing else.
    if (cut === 'disconnect') throw new Error('no answer came: the model went silent or the connection dropped')
    if (cut === 'length') throw new Error('the model used its whole length limit for reasoning and wrote no answer')
    if (seen > 0) throw new Error('the model wrote its reasoning and no answer')
    return ''
  }
  if (cut) watch?.onCut?.(cut)
  return text
}

export const swarmSearch: SwarmSearch = async (query, signal) => {
  if (signal.aborted) return ''
  const answer = await runWebSearch(query, 5)
  const rows = (answer.results ?? []).slice(0, 5)
  return rows
    .map((r, i) => `${i + 1}. ${r.title ?? ''} ${r.url ?? ''}\n${(r.snippet ?? '').slice(0, 400)}`.trim())
    .join('\n\n')
}
