// The word in the middle of the page orbit (fork addition): the name of the
// page as the header calls it, Compare while A/B Compare holds the chat area.
import type { View } from '../../stores/uiStore'

const TITLES: Record<View, string> = {
  chat: 'Chat',
  create: 'Create',
  voice: 'Voice',
  benchmark: 'Benchmark',
  models: 'Models',
  settings: 'Settings',
  neuron: 'Neurons',
}

export function cosmicTitle(view: View, comparing: boolean): string {
  if (comparing && view === 'chat') return 'Compare'
  return TITLES[view] ?? 'LU'
}

/** Long names get a smaller label so they stay inside the core. */
export function titleFontPx(title: string): number {
  if (title.length <= 5) return 12
  if (title.length <= 7) return 10
  return 8.5
}
