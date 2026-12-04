// Swarm (fork addition): the real model call and web search for lib/swarm.
//
// Same call shape as lib/compact-run.ts: chatStream (which carries the
// no-chunk watchdog), no tools, thinking off, reasoning stripped from the
// text. The caller's signal reaches every call, so Stop ends the swarm.
//
// While a call streams it reports how much text has come (`watch.onText`),
// and at its end whether the answer was cut short (`watch.onCut`).
//
// `swarmQuietMs` is how long such a call may bring nothing before the swarm
// calls it off and sends it once more (lib/swarm/swarm.ts).

import { getProviderForModel } from './providers'
import { getProviderIdFromModel } from './providers/model-name'
import { STREAM_FIRST_CHUNK_TIMEOUT_MS } from './stream-idle'
import { settleThinking } from '../lib/thinking-stripper'
import { runWebSearch } from '../lib/search-keys'
import { chatFirstReplyMs } from '../lib/chat-reply-timeout'
import { sendsToALanBackend } from '../lib/lan-openai-slot'
import { useSettingsStore } from '../stores/settingsStore'
import { SwarmSilence, type SwarmComplete, type SwarmSearch } from '../lib/swarm/swarm'

const SWARM_MAX_TOKENS = 4096

/**
 * How far the swarm's own limit lies behind the backend's on a machine of
 * the owner's. There the transport ends a first reply that does not come
 * (Chat Reply Timeout, api/backend.ts) and says so in its own words, and that
 * answer is final: the window has been waited once. The swarm's limit is the
 * net under it, so it must not fire first and ask again.
 */
export const SWARM_OWN_BACKEND_GRACE_MS = 15_000

/**
 * How long one swarm call to this model may bring nothing.
 *
 * A model on this machine or in the LAN (Ollama, the built-in engine, LM
 * Studio) loads only when the request arrives and may read a long prompt for
 * minutes, so it follows Chat Reply Timeout from Settings, and Off there
 * means no limit here either.
 *
 * Every other model gets the five minutes the stream reader allows a first
 * chunk (api/stream-idle.ts). The reader only starts counting once the
 * response has begun, and it counts bytes: a request sent straight to a
 * cloud address that never gets its first line back had no limit at all, and
 * neither had a stream of keep-alive bytes without text.
 */
export function swarmQuietMs(model: string): number {
  const provider = getProviderIdFromModel(model)
  const ownBackend = provider === 'ollama' || sendsToALanBackend(provider, model)
  if (!ownBackend) return STREAM_FIRST_CHUNK_TIMEOUT_MS
  const firstReply = chatFirstReplyMs(useSettingsStore.getState().settings)
  return firstReply > 0 ? firstReply + SWARM_OWN_BACKEND_GRACE_MS : 0
}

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
    // No word of an answer came over this line, so the swarm sends the call
    // again.
    if (cut === 'disconnect') throw new SwarmSilence('the model went silent or the connection dropped')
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
