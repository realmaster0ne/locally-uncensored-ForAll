// Cloud APIs (fork addition): the outside services whose keys the user brings
// along (OpenRouter, DeepSeek, OpenAI and the rest of the preset list), as
// cards at the top of Settings, AI Backends.
//
// Why it exists: the same list was only reachable through the small Add
// Provider button, below seventeen local backends, and the one section that
// carries "API Keys" in its name is about another thing (keys of the LU Cloud
// service). Somebody looking for "where do my own API keys go" found neither.
//
// A card adds nothing itself. It hands its preset to the Providers list right
// below (lib/provider-add-request.ts), which owns the cloud notice, the slot
// or entry decision and the key field, and which then brings the new row into
// view with the cursor in its key field.

import { useState } from 'react'
import { Check, KeyRound, Plus } from 'lucide-react'
import { useProviderStore } from '../../stores/providerStore'
import {
  CUSTOM_API_PRESET_ID,
  cloudApiPlace,
  cloudApiPresets,
  matchesCloudApiQuery,
  presetHost,
} from '../../lib/cloud-api-cards'
import { requestProviderPreset } from '../../lib/provider-add-request'
import { sectionAnchorId } from './settings-nav'

/** What a card says about its service. */
export type CloudApiCardState = 'new' | 'needs-key' | 'ready'

const STATE_LABEL: Record<CloudApiCardState, string> = {
  new: 'Add',
  'needs-key': 'Needs key',
  ready: 'Key saved',
}

/** The row a card asks for lives in the Providers section: unfold it if the
 *  user folded it. Its head is the button Section draws under this anchor. */
function unfoldProviders(): void {
  if (typeof document === 'undefined') return
  const head = document.querySelector<HTMLButtonElement>(`#${sectionAnchorId('Providers')} > button[aria-expanded="false"]`)
  head?.click()
}

export function CloudApiCards() {
  const providers = useProviderStore((s) => s.providers)
  const entries = useProviderStore((s) => s.openaiEntries)
  const getProviderApiKey = useProviderStore((s) => s.getProviderApiKey)
  const getOpenAIEntryApiKey = useProviderStore((s) => s.getOpenAIEntryApiKey)
  const [query, setQuery] = useState('')

  const all = cloudApiPresets()
  const shown = all.filter((p) => matchesCloudApiQuery(p, query))

  const stateOf = (preset: (typeof shown)[number]): CloudApiCardState => {
    const place = cloudApiPlace(preset, providers, entries)
    if (!place) return 'new'
    const key = place.kind === 'entry' ? getOpenAIEntryApiKey(place.entryId) : getProviderApiKey(place.id)
    return key ? 'ready' : 'needs-key'
  }

  const pick = (presetId: string) => {
    unfoldProviders()
    requestProviderPreset(presetId)
  }

  return (
    <div className="space-y-2" data-testid="cloud-apis">
      <p className="text-[0.6rem] text-gray-500 leading-relaxed">
        Use your own key from an outside service. Pick the service here, then paste its key into the row that
        opens under Providers. A service that is not listed goes in as Custom API, by its address.
      </p>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search services…"
        aria-label="Search cloud APIs"
        className="w-full px-2 py-1 rounded bg-white dark:bg-white/5 border border-gray-200 dark:border-white/8 text-[0.65rem] text-gray-800 dark:text-gray-300 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:border-gray-400 dark:focus:border-white/20"
      />
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2" data-testid="cloud-api-grid">
        {shown.map((preset) => {
          const custom = preset.id === CUSTOM_API_PRESET_ID
          const state = stateOf(preset)
          const name = custom ? 'Custom API' : preset.name
          const second = custom ? 'Any OpenAI-compatible service' : presetHost(preset.baseUrl)
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => pick(preset.id)}
              data-preset={preset.id}
              data-state={state}
              // One of six lights in the cosmic look. It follows the service's
              // place in the whole list, so a search does not recolour a card.
              data-hue={(all.indexOf(preset) % 6) + 1}
              title={custom ? 'Add a service that is not listed, by its address and key' : `${preset.name}, ${preset.baseUrl}`}
              className={`lu-api-card flex min-w-0 flex-col items-start gap-0.5 rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                custom ? 'border-dashed ' : ''
              }${
                state === 'new'
                  ? 'bg-gray-50 dark:bg-white/[0.03] border-gray-200 dark:border-white/[0.06] hover:bg-gray-100 dark:hover:bg-white/[0.06]'
                  : 'bg-gray-200 dark:bg-white/10 border-gray-400 dark:border-white/20'
              }`}
            >
              <span data-api-name className="w-full truncate text-[0.7rem] font-medium text-gray-800 dark:text-gray-200">{name}</span>
              <span data-api-host className="w-full truncate text-[0.55rem] font-mono text-gray-500">{second}</span>
              <span
                data-api-state
                className={`mt-1 inline-flex items-center gap-1 text-[0.55rem] font-medium ${
                  state === 'ready'
                    ? 'text-green-700 dark:text-green-400'
                    : state === 'needs-key'
                      ? 'text-gray-800 dark:text-gray-200'
                      : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {state === 'ready' ? <Check size={10} /> : state === 'needs-key' ? <KeyRound size={10} /> : <Plus size={10} />}
                {STATE_LABEL[state]}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
