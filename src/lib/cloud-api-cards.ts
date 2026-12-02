// Cloud APIs (fork addition): what the cards in Settings, AI Backends know
// about a preset. Pure, so the cards, the Providers list and the tests all ask
// the same question the same way.
//
// The cards are a second door to the one way a backend is added (the Add
// Provider flow in ProviderConfig.tsx): they pick, the list adds. Nothing here
// writes to the provider store.

import { PROVIDER_PRESETS } from '../api/providers/types'
import type { ProviderConfig, ProviderId, ProviderPreset } from '../api/providers/types'
import { sameEndpoint } from './openai-entries'

/** The preset behind the "Custom API" card: any OpenAI-compatible service by its address. */
export const CUSTOM_API_PRESET_ID = 'custom-openai'

/** The outside services, in the order of the preset list, Custom last. */
export function cloudApiPresets(): ProviderPreset[] {
  const cloud = PROVIDER_PRESETS.filter((p) => !p.isLocal)
  return [
    ...cloud.filter((p) => p.id !== CUSTOM_API_PRESET_ID),
    ...cloud.filter((p) => p.id === CUSTOM_API_PRESET_ID),
  ]
}

/** "api.deepseek.com" out of a preset's address, for the card's second line. */
export function presetHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host
  } catch {
    return ''
  }
}

/**
 * What the key field of a row should hint at: the key shape of the preset its
 * address belongs to ("gsk_..." for Groq, "tr_..." for TokenRouter.io), so
 * somebody pasting several keys in a row sees which one is expected. An
 * address no preset knows keeps the generic hint.
 */
export function keyHintFor(baseUrl: string | undefined): string {
  const preset = baseUrl
    ? PROVIDER_PRESETS.find((p) => !p.isLocal && !!p.baseUrl && sameEndpoint(p.baseUrl, baseUrl))
    : undefined
  return preset?.placeholder ?? 'sk-...'
}

/** Does the search box let this preset through. The Custom card always stays,
 *  so a service that is not listed can still be added by its address. */
export function matchesCloudApiQuery(preset: ProviderPreset, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q || preset.id === CUSTOM_API_PRESET_ID) return true
  return preset.name.toLowerCase().includes(q) || preset.baseUrl.toLowerCase().includes(q)
}

/** Where a preset that is switched on lives in the Providers list. */
export type CloudApiPlace =
  | { kind: 'slot'; id: ProviderId }
  | { kind: 'entry'; entryId: string }

/**
 * The row of a preset that is already set up and switched on, or null.
 *
 * null also for a row the user switched off and for the Custom preset: both go
 * through the normal add, which switches the first back on and gives the
 * second a fresh row each time.
 */
export function cloudApiPlace(
  preset: ProviderPreset,
  providers: Partial<Record<ProviderId, ProviderConfig>>,
  entries: readonly ProviderConfig[],
): CloudApiPlace | null {
  if (preset.providerId !== 'openai') {
    return providers[preset.providerId]?.enabled ? { kind: 'slot', id: preset.providerId } : null
  }
  if (!preset.baseUrl) return null
  const slot = providers.openai
  if (slot?.enabled && !slot.managed && sameEndpoint(slot.baseUrl, preset.baseUrl)) {
    return { kind: 'slot', id: 'openai' }
  }
  const entry = entries.find((e) => e.entryId && e.enabled && sameEndpoint(e.baseUrl, preset.baseUrl))
  return entry?.entryId ? { kind: 'entry', entryId: entry.entryId } : null
}

/** The key the Providers list uses for the open row (`entry:<id>` for an entry). */
export function placeRowKey(place: CloudApiPlace): string {
  return place.kind === 'entry' ? `entry:${place.entryId}` : place.id
}

/**
 * The field of an open row that wants the cursor: the address while there is
 * none (a Custom API), the key otherwise. These are the ids the rows in
 * ProviderConfig.tsx give their inputs.
 */
export function rowFieldId(rowKey: string, hasAddress: boolean): string {
  if (rowKey.startsWith('entry:')) {
    const entryId = rowKey.slice('entry:'.length)
    return hasAddress ? `entry-key-${entryId}` : `entry-url-${entryId}`
  }
  return hasAddress ? `provider-key-${rowKey}` : `provider-url-${rowKey}`
}
