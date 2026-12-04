// What the live panel of a running swarm says, worked out from the run's
// state and the time (fork addition). Kept apart from the drawing so that the
// words and the lights can be tested without a renderer.
//
// The owner's question was whether the agents are still working or have quit.
// So nothing here is a spinner that turns whatever happens: a light is lit
// only while text really arrives, a line that waits says what it waits for,
// and a call that has gone quiet says for how long. That holds before the
// first word too: a request no server answers is the commonest way to hang.
// A call the swarm sent a second time says that it is the second try.
import { countLabel } from '../formatters'
import { AGENT_CUT_WORDS, swarmThrough, type SwarmCall, type SwarmProgress, type SwarmWorker } from './swarm'

/** A light stays lit for this long after text arrived. */
export const SWARM_LIT_MS = 4_000
/** From this much silence on, an open call says how long nothing has come. */
export const SWARM_QUIET_MS = 10_000

export type SwarmLight =
  /** Waits for its turn. */
  | 'queued'
  /** Text arrived just now. */
  | 'live'
  /** Its call is open and silent: before the first word, or between two pieces. */
  | 'open'
  | 'done'
  | 'failed'
  /** The run ended before this agent did. */
  | 'stopped'

export interface SwarmLine {
  light: SwarmLight
  /** What is going on, in words. */
  words: string
  /** A count that grows while the words stand. */
  count?: string
  /** Whole seconds without new text, once that is worth saying. */
  quiet?: number
  /** Whole seconds for the clock beside the line. */
  seconds?: number
  /** The call that is open is the second one: the first brought nothing. */
  again?: true
}

export interface SwarmAgentLine extends SwarmLine {
  role: string
  /** The model that is asked now. */
  model: string
  goal: string
  /** The model this agent was given first, when it brought nothing and the
   *  second try went to another one. Named while that second try is open. */
  silent?: string
}

export interface SwarmView {
  head: SwarmLine
  /** Steps that are through, of all steps: the plan, each agent's work and
   *  its check, the merge. `total` is 0 while the plan is still being made. */
  done: number
  total: number
  agents: SwarmAgentLine[]
  notes: string[]
}

const FIRST_WORD = "Waiting for the model's first word"

const wholeSeconds = (from: number | undefined, to: number): number | undefined =>
  from === undefined ? undefined : Math.max(0, Math.floor((to - from) / 1000))

/** An open call in words: it has not spoken, it reasons, or it writes. */
function callLine(
  call: SwarmCall | undefined,
  now: number,
  said: { silent: string; thinking: string; writing: string },
  counted = true,
): Pick<SwarmLine, 'light' | 'words' | 'count' | 'quiet' | 'again'> {
  if (!call) return { light: 'open', words: said.silent }
  // Silence is counted from the last piece of text, and from the moment the
  // request went out while nothing has come at all.
  const since = Math.max(0, now - (call.beatAt ?? call.startedAt))
  const quiet = since >= SWARM_QUIET_MS ? Math.floor(since / 1000) : undefined
  const again = call.again ? { again: true as const } : {}
  if (call.beatAt === undefined) return { light: 'open', words: said.silent, quiet, ...again }
  return {
    light: since < SWARM_LIT_MS ? 'live' : 'open',
    words: call.thinking ? said.thinking : said.writing,
    count: counted ? countLabel(call.chars, 'character') : undefined,
    quiet,
    ...again,
  }
}

function runIsOver(run: SwarmProgress): boolean {
  return run.phase === 'done' || run.phase === 'failed' || run.phase === 'stopped'
}

function agentLine(w: SwarmWorker, run: SwarmProgress, now: number): SwarmLine {
  if (w.state === 'done') {
    const parts = ['Done']
    if (w.verdict) parts.push(`scored ${w.verdict.score} of 10`)
    if (w.cut) parts.push(AGENT_CUT_WORDS[w.cut])
    if (w.again) parts.push('on the second try')
    return { light: 'done', words: parts.join(', '), seconds: wholeSeconds(w.startedAt, w.endedAt ?? now) }
  }
  if (w.state === 'failed') {
    return { light: 'failed', words: `Failed: ${w.error || 'no reason was given'}`, seconds: wholeSeconds(w.startedAt, w.endedAt ?? now) }
  }
  // Nobody works in a run that is over.
  if (runIsOver(run)) return { light: 'stopped', words: w.state === 'waiting' ? 'Not started' : 'Not finished' }
  if (w.state === 'waiting') return { light: 'queued', words: 'Waiting for its turn' }
  const seconds = wholeSeconds(w.startedAt, now)
  if (w.state === 'checking') {
    return { ...callLine(w.call, now, { silent: 'Answer written, being checked', thinking: 'Answer written, being checked', writing: 'Answer written, being checked' }, false), seconds }
  }
  if (w.searching) return { light: 'live', words: 'Searching the web', seconds }
  return { ...callLine(w.call, now, { silent: FIRST_WORD, thinking: 'Thinking', writing: 'Writing' }), seconds }
}

function headLine(run: SwarmProgress, agents: SwarmLine[], now: number): SwarmLine {
  switch (run.phase) {
    case 'planning':
      return callLine(run.call, now, { silent: `Planning the split. ${FIRST_WORD}`, thinking: 'Planning the split', writing: 'Planning the split' })
    case 'working': {
      // A failed agent is through, and is not counted as one that finished.
      const { finished, failed } = swarmThrough(run)
      return {
        light: agents.some((a) => a.light === 'live') ? 'live' : 'open',
        words: `${finished} of ${run.workers.length} agents finished${failed ? `, ${failed} failed` : ''}`,
      }
    }
    case 'merging':
      return callLine(run.call, now, { silent: `Merging the answers. ${FIRST_WORD}`, thinking: 'Merging the answers', writing: 'Merging the answers' })
    case 'done':
      return { light: 'done', words: 'Finished' }
    case 'failed':
      return { light: 'failed', words: 'Failed' }
    case 'stopped':
      return { light: 'stopped', words: 'Stopped' }
  }
}

/** The plan is one step, each agent's work and its check are two, the merge is the last. */
function steps(run: SwarmProgress): { done: number; total: number } {
  if (run.phase === 'planning') return { done: 0, total: 0 }
  const through = run.workers.reduce(
    (n, w) => n + (w.state === 'done' || w.state === 'failed' ? 2 : w.state === 'checking' ? 1 : 0),
    0,
  )
  return { done: 1 + through + (run.phase === 'done' ? 1 : 0), total: 2 + run.workers.length * 2 }
}

export function swarmView(run: SwarmProgress, now: number, shortName: (model: string) => string = (m) => m): SwarmView {
  const agents = run.workers.map((w): SwarmAgentLine => ({
    ...agentLine(w, run, now),
    role: w.sub.role,
    model: shortName(w.model),
    goal: w.sub.goal,
    // Only while its own call is open: the check is another call, to the lead model.
    ...(w.silent && w.state === 'working' ? { silent: shortName(w.silent) } : {}),
  }))
  return { head: headLine(run, agents, now), ...steps(run), agents, notes: run.notes }
}

/** The word for the run's status line under the transcript, while it runs. */
export function swarmStatusWord(run: SwarmProgress): string | null {
  if (run.phase === 'planning') return 'Planning the split'
  if (run.phase === 'working') return 'Agents at work'
  if (run.phase === 'merging') return 'Merging the answers'
  return null
}
