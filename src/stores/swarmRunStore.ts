// The swarm runs that are going on right now, by the id of the reply they
// write into (fork addition). Read by the live panel in that reply
// (components/chat/SwarmRunPanel.tsx).
//
// Not persisted: a run lives as long as the app runs it. What stays of a run
// is the text in its reply.
import { create } from 'zustand'
import type { SwarmProgress } from '../lib/swarm/swarm'

export const useSwarmRunStore = create<{ runs: Record<string, SwarmProgress> }>(() => ({ runs: {} }))

/** Show this state of the run that writes into `messageId`. null: the run is over. */
export function showSwarmRun(messageId: string, run: SwarmProgress | null): void {
  useSwarmRunStore.setState((s) => {
    if (run) return { runs: { ...s.runs, [messageId]: run } }
    if (!(messageId in s.runs)) return s
    const { [messageId]: _gone, ...rest } = s.runs
    void _gone
    return { runs: rest }
  })
}
