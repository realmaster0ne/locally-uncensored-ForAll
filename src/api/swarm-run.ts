// Swarm (fork addition): the real model call and web search for lib/swarm.
//
// Same call shape as lib/compact-run.ts: chatStream (which carries the
// no-chunk watchdog), no tools, thinking off, reasoning stripped from the
// text. The caller's signal reaches every call, so Stop ends the swarm.

import { getProviderForModel } from './providers'
import { settleThinking } from '../lib/thinking-stripper'
import { runWebSearch } from '../lib/search-keys'
import type { SwarmComplete, SwarmSearch } from '../lib/swarm/swarm'

const SWARM_MAX_TOKENS = 4096

export const swarmComplete: SwarmComplete = async (model, system, user, signal) => {
  const { provider, modelId } = getProviderForModel(model)
  let raw = ''
  const stream = provider.chatStream(modelId, [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ], { maxTokens: SWARM_MAX_TOKENS, maxTokensIsDefault: true, thinking: false, signal })
  for await (const chunk of stream) {
    if (signal.aborted) break
    if (chunk.content) raw += chunk.content
    if (chunk.done) break
  }
  if (signal.aborted) throw new Error('stopped')
  return settleThinking(raw, '', false).content.trim()
}

export const swarmSearch: SwarmSearch = async (query, signal) => {
  if (signal.aborted) return ''
  const answer = await runWebSearch(query, 5)
  const rows = (answer.results ?? []).slice(0, 5)
  return rows
    .map((r, i) => `${i + 1}. ${r.title ?? ''} ${r.url ?? ''}\n${(r.snippet ?? '').slice(0, 400)}`.trim())
    .join('\n\n')
}
