// Cloud APIs (fork addition): how a card in the Cloud APIs section asks the
// Providers list to add or show a backend.
//
// The Providers list (ProviderConfig.tsx) owns the add: the cloud notice, the
// choice between the shared slot and an entry of its own, the key field. The
// cards sit in another section of the same page, so they hand the preset over
// here instead of repeating any of that.
//
// One listener at a time, because there is one Providers list. A request made
// while the list is not on screen (its section folded) waits for it.

type Listener = (presetId: string) => void

let listener: Listener | null = null
let waiting: string | null = null

/** Ask the Providers list for this preset. */
export function requestProviderPreset(presetId: string): void {
  if (listener) listener(presetId)
  else waiting = presetId
}

/** The Providers list listens while it is mounted. Returns the way to stop. */
export function onProviderPresetRequest(next: Listener): () => void {
  listener = next
  if (waiting !== null) {
    const presetId = waiting
    waiting = null
    next(presetId)
  }
  return () => {
    if (listener === next) listener = null
  }
}

/** For tests: forget a request nobody collected. */
export function clearProviderPresetRequest(): void {
  waiting = null
}
