/**
 * The window a model's server really holds, learned from its refusal
 * (fork, 04.12.2026).
 *
 * The Agent tab sizes every step against the window it resolved for the
 * model. When the server was started with less (seen on the owner's PC: a
 * local model loaded with 8,192 tokens while the app planned with more), the
 * step was refused with "request (8956 tokens) exceeds the available context
 * size (8192 tokens)" and the whole run ended. The Code tab already reads
 * that refusal and sends the step again (hooks/codex/context-overflow.ts);
 * this is the same for the Agent tab, and it remembers the number, so every
 * later step of this model is built for the window the server really has.
 */
import { contextOverflowOf, type ContextOverflow } from '../../hooks/codex/context-overflow'
import { estimateMessageTokens, shortenLongTurns } from '../context-compaction'
import { answerRoom } from '../fit-to-window'
import type { OllamaChatMessage } from '../../types/agent-mode'

/** Refusals of one step answered with a shorter request before it ends the run. */
export const MAX_AGENT_OVERFLOW_RETRIES = 2

/** Below this nothing useful fits beside the system prompt; the run ends instead. */
export const MIN_HELD_WINDOW = 2048

const held = new Map<string, number>()
const keyOf = (model: string, resolved: number) => `${model}@${resolved}`

/** The window to plan with: what was resolved, or less where the server said so. */
export function heldWindow(model: string, resolved: number): number {
  const known = held.get(keyOf(model, resolved))
  return known && (!(resolved > 0) || known < resolved) ? known : resolved
}

/** Remember what the server said it holds. Only ever smaller. */
export function learnHeldWindow(model: string, resolved: number, serverWindow: number): void {
  if (!(serverWindow >= MIN_HELD_WINDOW)) return
  const before = held.get(keyOf(model, resolved))
  if (before === undefined || serverWindow < before) held.set(keyOf(model, resolved), serverWindow)
}

/**
 * The window, in our own estimate's units, that the retried request must fit,
 * or null when the refusal is no context overflow or names no usable number.
 *
 * The server counts with its own tokenizer. When it said how many tokens it
 * counted, our estimate is scaled by that ratio; 5 % stays free for estimates
 * that run short.
 */
export function retryWindowFor(err: unknown, estimate: number): { overflow: ContextOverflow; window: number } | null {
  const overflow = contextOverflowOf(err)
  if (!overflow || !overflow.window) return null
  const ratio = overflow.promptTokens && estimate > 0 ? estimate / overflow.promptTokens : 1
  const window = Math.floor(overflow.window * Math.min(1, ratio) * 0.95)
  return window >= MIN_HELD_WINDOW ? { overflow, window } : null
}

/**
 * The refused request, shortened to fit `window` beside `extraTokens` (the
 * tool catalogue). Unlike the check before sending, the newest message may be
 * shortened too: it is mostly a tool result, and one result larger than the
 * whole window was exactly the case that could not go on. Head and tail of
 * each shortened turn stay; the chat keeps every word.
 */
export function refitForServer<T extends { role: string; content: string }>(
  messages: T[],
  window: number,
  extraTokens = 0,
): { messages: T[]; tokens: number; fits: boolean } {
  const size = (ms: T[]) => estimateMessageTokens(ms as unknown as OllamaChatMessage[]) + extraTokens
  const budget = Math.max(0, window - answerRoom(window) - extraTokens)
  const cut = shortenLongTurns(messages, budget, () => false)
  const tokens = size(cut.messages)
  return { messages: cut.messages, tokens, fits: tokens <= window - Math.min(512, answerRoom(window)) }
}

/** Test-only. */
export function __resetHeldWindowsForTests(): void {
  held.clear()
}
