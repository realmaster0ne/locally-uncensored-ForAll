// A running swarm, live, in the reply it writes into (fork addition).
//
// The owner asked for a sign that the agents are working: the reply showed a
// list that stood still for minutes, and nobody could tell a swarm at work
// from one that had quit. Each agent has a line here with a light, what it is
// doing in words, how much it has written and how long it has been at it.
//
// The light is lit only while text really arrives (lib/swarm/swarm-view.ts),
// so a still panel means a still model, and the line beside it says what it
// waits for, for how long, and whether the swarm has asked the model again.
// Shown while the run is going; what stays afterwards is the text of the
// reply.
import { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import { useSwarmRunStore } from '../../stores/swarmRunStore'
import { swarmView, type SwarmLight, type SwarmLine } from '../../lib/swarm/swarm-view'
import { displayModelName } from '../../api/providers/model-name'
import { formatElapsed } from '../../lib/format-elapsed'
import { HINWEIS_TEXT, PUNKT_FARBE } from '../../lib/hinweis'

/** The light's own name, for a pointer that rests on it and a screen reader. */
export const SWARM_LIGHT_NAME: Record<SwarmLight, string> = {
  queued: 'Waiting for its turn',
  live: 'Text is arriving',
  open: 'Waiting for the model',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
}

/** The glow of a lit lamp, in the lamp's own colour. */
const GLOW = '0 0 0 2px rgb(16 185 129 / 0.16), 0 0 8px rgb(16 185 129 / 0.8)'

function Light({ state }: { state: SwarmLight }) {
  const name = SWARM_LIGHT_NAME[state]
  if (state === 'done' || state === 'failed') {
    return (
      <span role="img" aria-label={name} title={name} data-light={state} className="inline-flex shrink-0">
        {state === 'done'
          ? <Check size={12} aria-hidden="true" className="text-emerald-500" />
          : <X size={12} aria-hidden="true" className="text-red-500" />}
      </span>
    )
  }
  const on = state === 'live' || state === 'open'
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      data-light={state}
      className={`inline-block shrink-0 w-2.5 h-2.5 rounded-full ${on ? PUNKT_FARBE.an : PUNKT_FARBE.aus}${state === 'live' ? ' motion-safe:animate-pulse' : ''}${state === 'open' ? ' opacity-40' : ''}`}
      style={state === 'live' ? { boxShadow: GLOW } : undefined}
    />
  )
}

/** The colour of a line's words: lit lines in the lamp's green, a failure in red, the rest quiet. */
function wordTone(light: SwarmLight): string {
  if (light === 'failed') return HINWEIS_TEXT.fehler
  if (light === 'live' || light === 'done') return 'text-emerald-600 dark:text-emerald-400'
  return HINWEIS_TEXT.ruhig
}

/** What a line says after its light: the words, the count that grows, that the call is a second try, and how long nothing has come. */
function LineWords({ line, testId, silent }: { line: SwarmLine; testId: string; silent?: string }) {
  return (
    <>
      <span data-testid={testId} className={wordTone(line.light)}>{line.words}</span>
      {line.count && <span className={`lu-hud-num ${HINWEIS_TEXT.ruhig}`}>{line.count}</span>}
      {line.again && <span className={HINWEIS_TEXT.ruhig}>{silent ? `second try, ${silent} did not answer` : 'second try'}</span>}
      {line.quiet !== undefined && <span className={HINWEIS_TEXT.ruhig}>nothing new for {formatElapsed(line.quiet)}</span>}
    </>
  )
}

export function SwarmRunPanel({ messageId }: { messageId: string }) {
  const run = useSwarmRunStore((s) => s.runs[messageId])
  // The clocks and the lights follow the time, not only the run: a light has
  // to go out when nothing arrives, and then no update comes that could tell.
  const [now, setNow] = useState(() => Date.now())
  const running = !!run
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])

  if (!run) return null
  const view = swarmView(run, now, displayModelName)
  const share = view.total > 0 ? Math.min(100, (view.done / view.total) * 100) : 0

  return (
    <div
      role="group"
      aria-label="Swarm at work"
      data-testid="swarm-run-panel"
      data-phase={run.phase}
      className="w-xl max-w-full rounded-lg border border-gray-200 dark:border-white/[0.1] bg-gray-50 dark:bg-white/[0.03] px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 t-control">
        <span className="inline-flex w-3 shrink-0 justify-center">
          <Light state={view.head.light} />
        </span>
        <span className="font-medium text-gray-900 dark:text-gray-100">Swarm</span>
        <LineWords line={view.head} testId="swarm-run-head" />
      </div>
      <div
        role="progressbar"
        aria-label="Steps of this swarm run that are through"
        aria-valuemin={0}
        aria-valuemax={view.total}
        aria-valuenow={view.done}
        data-testid="swarm-run-bar"
        className="mt-2 h-1 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden"
      >
        <span
          className={`block h-full rounded-full transition-[width] duration-[var(--motion-slow)] ${PUNKT_FARBE.an}`}
          style={{ width: `${share}%` }}
        />
      </div>
      {view.agents.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {view.agents.map((agent, i) => (
            <li key={i} data-testid="swarm-agent" data-light={agent.light} className="flex items-start gap-2">
              <span className="mt-1 inline-flex w-3 shrink-0 justify-center">
                <Light state={agent.light} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate t-control text-gray-900 dark:text-gray-100" title={`${agent.role}: ${agent.goal}`}>
                  <span className="font-medium">{agent.role}</span>
                  <span className={HINWEIS_TEXT.ruhig}>: {agent.goal}</span>
                </p>
                <p className="flex flex-wrap items-baseline gap-x-2 t-micro">
                  <span className={HINWEIS_TEXT.ruhig}>{agent.model}</span>
                  <LineWords line={agent} testId="swarm-agent-words" silent={agent.silent} />
                </p>
              </div>
              {agent.seconds !== undefined && (
                <span aria-hidden="true" className={`lu-hud-num t-micro shrink-0 ${HINWEIS_TEXT.ruhig}`}>{formatElapsed(agent.seconds)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {view.notes.map((note) => (
        <p key={note} className={`mt-1.5 t-micro ${HINWEIS_TEXT.ruhig}`}>{note}</p>
      ))}
    </div>
  )
}
