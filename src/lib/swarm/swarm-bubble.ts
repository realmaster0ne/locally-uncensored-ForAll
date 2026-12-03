// What a running swarm writes into its reply, and when (fork addition).
//
// Two bugs sat here from the first build of Swarm, and together they are why
// the owner could not tell a swarm that works from one that quit:
//
//   1. Every state change handed frameFlush its own copy of the run. While a
//      frame is pending, frameFlush drops the next write, and state changes
//      come in pairs (an agent finishes, the next one starts, in the same
//      turn of the event loop). So the reply showed the first of each pair
//      and ran one step behind: two agents at work stood there as waiting.
//   2. The run's last state (the merged answer, "stopped", "failed") was
//      scheduled as a frame like the others, and the caller closed the frames
//      in the same breath, which drops a pending frame. The answer was never
//      written. The reply stopped at "4/4 agents finished" for good.
//
// Now the frame reads the newest state when it fires, and the end of a run
// closes the frames first and then writes its state directly, the way every
// other writer of a reply does (lib/frame-flush.ts).
//
// Beside the text, the same states go to the live panel (`show`), which also
// gets the numbers that move while text streams: how much each agent has
// written, and when its last piece came.
import { frameFlush } from '../frame-flush'
import { renderSwarm, type SwarmProgress } from './swarm'

/** While text streams, the live numbers are looked at this often at most. */
export const SWARM_BEAT_MS = 250

/** The reply of a round from the moment it is sent until its run reports. */
export const SWARM_STARTING = '🛰️ **Swarm** · starting…'

/** The reply of a round that Stop took out of the queue before an agent ran. */
export const SWARM_STOPPED_IN_QUEUE = '🛰️ **Swarm** · stopped before it started'

export interface SwarmBubbleSinks {
  /** Put this text into the reply. */
  write: (markdown: string) => void
  /** Show this state live. null takes the live view away: the run is over. */
  show: (run: SwarmProgress | null) => void
  shortName?: (model: string) => string
}

export interface SwarmBubble {
  /** A state of the run changed. */
  onProgress: (run: SwarmProgress) => void
  /** Text arrived in an open call; `take` gives the run as it is when asked. */
  onBeat: (take: () => SwarmProgress) => void
  /** The run is over, in whichever state it ended. */
  end: (run: SwarmProgress) => void
  /** The run threw instead of ending. */
  fail: (err: unknown) => void
}

export function swarmBubble(sinks: SwarmBubbleSinks): SwarmBubble {
  const frames = frameFlush()
  let latest: SwarmProgress | null = null
  let written: string | null = null
  let look: (() => SwarmProgress) | null = null
  let beat: ReturnType<typeof setTimeout> | null = null
  let over = false

  const close = () => {
    over = true
    if (beat !== null) clearTimeout(beat)
    beat = null
    frames.close()
  }

  return {
    onProgress(run) {
      if (over) return
      latest = run
      sinks.show(run)
      frames.schedule(() => {
        if (!latest) return
        const text = renderSwarm(latest, sinks.shortName)
        if (text === written) return
        written = text
        sinks.write(text)
      })
    },
    onBeat(take) {
      if (over) return
      look = take
      if (beat !== null) return
      beat = setTimeout(() => {
        beat = null
        if (!over && look) sinks.show(look())
      }, SWARM_BEAT_MS)
    },
    end(run) {
      close()
      sinks.write(renderSwarm(run, sinks.shortName))
      sinks.show(null)
    },
    fail(err) {
      close()
      sinks.write(`🛰️ **Swarm** · failed: ${err instanceof Error ? err.message : String(err)}`)
      sinks.show(null)
    },
  }
}
