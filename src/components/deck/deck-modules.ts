// What the Nebula Deck shows: one module per place in the app, plus a clock.
import type { DeckModuleSpec } from '../../deck/holodeck'
import type { View } from '../../stores/uiStore'

export interface AppDeckModule extends DeckModuleSpec {
  /** The view a double tap opens; absent for widgets. */
  view?: View
}

export const DECK_MODULES: AppDeckModule[] = [
  { id: 'chat', title: 'Chat', glyph: 'CH', kind: 'rings', hue: 190, view: 'chat' },
  { id: 'swarm', title: 'Swarm', glyph: 'SW', kind: 'orbits', hue: 215, view: 'chat', line: 'Plugins ▸ Swarm in any chat' },
  { id: 'create', title: 'Create', glyph: 'CR', kind: 'hex', hue: 300, view: 'create', line: 'Images and video' },
  { id: 'models', title: 'Models', glyph: 'MD', kind: 'bars', hue: 160, view: 'models' },
  { id: 'voice', title: 'Voice', glyph: 'VO', kind: 'pulse', hue: 35, view: 'voice', line: 'Talk to your model' },
  { id: 'benchmark', title: 'Benchmark', glyph: 'BM', kind: 'radar', hue: 120, view: 'benchmark', line: 'Measure tokens per second' },
  { id: 'settings', title: 'Settings', glyph: 'ST', kind: 'helix', hue: 265, view: 'settings' },
  { id: 'clock', title: 'Time', glyph: 'TM', kind: 'clock', hue: 190, openable: false },
]

export function deckViewFor(id: string): View | null {
  return DECK_MODULES.find((m) => m.id === id)?.view ?? null
}
