// @vitest-environment jsdom
/**
 * Cloud APIs (fork addition): the cards for the user's own API keys at the top
 * of Settings, AI Backends, and their hand-over to the Providers list.
 *
 * What is pinned here: the cards list the outside services and nothing local,
 * a card adds its service through the one Add Provider flow (cloud notice
 * included) and leaves the cursor in the key field, a service that is already
 * set up is shown without a second notice, and the section stands where the
 * rail says it stands.
 *
 * Run: npx vitest run src/components/settings/__tests__/cloud-api-cards.test.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import type { ProviderConfig, ProviderId } from '../../../api/providers/types'

vi.mock('../../../api/backend', () => ({
  backendCall: vi.fn(async () => ({})),
  isTauri: () => false,
  isMacOS: () => false,
  openExternal: vi.fn(),
  secretGet: vi.fn().mockRejectedValue(new Error('no keychain here')),
  secretSet: vi.fn(),
  secretDelete: vi.fn(),
  secretParkGet: vi.fn().mockRejectedValue(new Error('keychain unavailable (web build)')),
  secretParkSet: vi.fn().mockRejectedValue(new Error('keychain unavailable (web build)')),
  secretParkDelete: vi.fn().mockRejectedValue(new Error('keychain unavailable (web build)')),
}))
vi.mock('../../../api/builtin-ensure', () => ({
  readBuiltinSlotStatus: vi.fn(async () => null),
  diagnoseBuiltinEngine: vi.fn(async () => ({ ok: false, reason: '' })),
}))
vi.mock('../../../api/providers', async () => {
  const actual = await vi.importActual<typeof import('../../../api/providers')>('../../../api/providers')
  const client = { checkConnection: vi.fn(async () => true), listModels: vi.fn(async () => []) }
  return { ...actual, getProvider: () => client, getOpenAIEntryProvider: () => client }
})

const { ProviderSettings } = await import('../ProviderConfig')
const { CloudApiCards } = await import('../CloudApiCards')
const { useProviderStore } = await import('../../../stores/providerStore')
const { PROVIDER_PRESETS } = await import('../../../api/providers/types')
const {
  CUSTOM_API_PRESET_ID, cloudApiPlace, cloudApiPresets, keyHintFor, matchesCloudApiQuery, placeRowKey, presetHost, rowFieldId,
} = await import('../../../lib/cloud-api-cards')
const { clearProviderPresetRequest, onProviderPresetRequest, requestProviderPreset } = await import('../../../lib/provider-add-request')
const { sectionsFor } = await import('../settings-nav')

const slot = (id: ProviderId, name: string, baseUrl: string, extra: Partial<ProviderConfig> = {}): ProviderConfig =>
  ({ id, name, enabled: false, baseUrl, apiKey: '', isLocal: false, ...extra })

const engine = slot('openai', 'LU Engine', 'http://127.0.0.1:8127/v1', { enabled: true, isLocal: true, managed: true })

function baseline(openai: ProviderConfig = engine, entries: ProviderConfig[] = []) {
  useProviderStore.setState({
    providers: {
      ollama: slot('ollama', 'Ollama', 'http://localhost:11434', { isLocal: true }),
      openai,
      anthropic: slot('anthropic', 'Anthropic', 'https://api.anthropic.com'),
      'lu-cloud': slot('lu-cloud', 'LU Cloud', 'https://lu-labs.ai/api/inference/v1'),
    },
    openaiEntries: entries,
    engineOptedOut: false,
  })
}

const preset = (id: string) => PROVIDER_PRESETS.find((p) => p.id === id)!
const card = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="cloud-api-grid"] [data-preset="${id}"]`)!
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })

beforeEach(() => { baseline(); clearProviderPresetRequest() })
afterEach(cleanup)

describe('which services get a card', () => {
  it('lists the outside services and nothing that runs on this machine', () => {
    const list = cloudApiPresets()
    expect(list.every((p) => !p.isLocal)).toBe(true)
    const ids = list.map((p) => p.id)
    for (const id of ['openrouter', 'deepseek', 'openai', 'anthropic']) expect(ids).toContain(id)
    for (const id of ['builtin', 'ollama', 'lmstudio', 'airllm']) expect(ids).not.toContain(id)
    expect(list).toHaveLength(PROVIDER_PRESETS.filter((p) => !p.isLocal).length)
  })

  it('keeps the Custom card last, and the search never hides it', () => {
    const list = cloudApiPresets()
    expect(list[list.length - 1].id).toBe(CUSTOM_API_PRESET_ID)
    expect(matchesCloudApiQuery(preset(CUSTOM_API_PRESET_ID), 'no such service')).toBe(true)
    expect(matchesCloudApiQuery(preset('deepseek'), 'deep')).toBe(true)
    expect(matchesCloudApiQuery(preset('deepseek'), 'DEEPSEEK.COM')).toBe(true)
    expect(matchesCloudApiQuery(preset('openrouter'), 'deep')).toBe(false)
  })

  it('shows the host of the address as the second line', () => {
    expect(presetHost('https://api.deepseek.com/v1')).toBe('api.deepseek.com')
    expect(presetHost('')).toBe('')
  })
})

describe('where a service that is set up lives', () => {
  const providers = () => useProviderStore.getState().providers

  it('is nowhere while nothing is set up, also with the LU Engine in the slot', () => {
    expect(cloudApiPlace(preset('deepseek'), providers(), [])).toBeNull()
    expect(cloudApiPlace(preset('anthropic'), providers(), [])).toBeNull()
  })

  it('is the entry with the same address, while that entry is switched on', () => {
    const entry = slot('openai', 'DeepSeek', 'https://api.deepseek.com/v1/', { enabled: true, entryId: 'deepseek-1' })
    expect(cloudApiPlace(preset('deepseek'), providers(), [entry])).toEqual({ kind: 'entry', entryId: 'deepseek-1' })
    expect(cloudApiPlace(preset('deepseek'), providers(), [{ ...entry, enabled: false }])).toBeNull()
    expect(cloudApiPlace(preset('openrouter'), providers(), [entry])).toBeNull()
  })

  it('is the shared slot when that slot serves the address itself', () => {
    baseline(slot('openai', 'OpenRouter', 'https://openrouter.ai/api/v1', { enabled: true }))
    expect(cloudApiPlace(preset('openrouter'), providers(), [])).toEqual({ kind: 'slot', id: 'openai' })
    expect(cloudApiPlace(preset('deepseek'), providers(), [])).toBeNull()
  })

  it('is the Anthropic slot once that is switched on', () => {
    useProviderStore.getState().setProviderConfig('anthropic', { enabled: true })
    expect(cloudApiPlace(preset('anthropic'), providers(), [])).toEqual({ kind: 'slot', id: 'anthropic' })
  })

  it('is never an existing row for the Custom card: each pick is a new service', () => {
    const custom = slot('openai', 'Somewhere', '', { enabled: true, entryId: 'custom-1' })
    expect(cloudApiPlace(preset(CUSTOM_API_PRESET_ID), providers(), [custom])).toBeNull()
  })

  it('names the row and the field the Providers list gives them', () => {
    expect(placeRowKey({ kind: 'entry', entryId: 'deepseek-1' })).toBe('entry:deepseek-1')
    expect(placeRowKey({ kind: 'slot', id: 'anthropic' })).toBe('anthropic')
    expect(rowFieldId('entry:deepseek-1', true)).toBe('entry-key-deepseek-1')
    expect(rowFieldId('entry:custom-1', false)).toBe('entry-url-custom-1')
    expect(rowFieldId('anthropic', true)).toBe('provider-key-anthropic')
  })

  it('hints at the key shape of the service an address belongs to', () => {
    expect(keyHintFor('https://api.groq.com/openai/v1')).toBe('gsk_...')
    expect(keyHintFor('https://api.tokenrouter.io/v1')).toBe('tr_...')
    expect(keyHintFor('https://api.tokenrouter.io/v1/')).toBe('tr_...')
    // An address no preset knows, and no address at all, keep the generic hint.
    expect(keyHintFor('https://llm.example.org/v1')).toBe('sk-...')
    expect(keyHintFor('')).toBe('sk-...')
    expect(keyHintFor(undefined)).toBe('sk-...')
    // A local server's address is never read as a cloud service.
    expect(keyHintFor('http://127.0.0.1:8127/v1')).toBe('sk-...')
  })

  it('lists TokenRouter as the two services that carry the name', () => {
    const io = preset('tokenrouter-io')
    const com = preset('tokenrouter-com')
    expect([io.name, presetHost(io.baseUrl)]).toEqual(['TokenRouter.io', 'api.tokenrouter.io'])
    expect([com.name, presetHost(com.baseUrl)]).toEqual(['TokenRouter.com', 'api.tokenrouter.com'])
    expect(cloudApiPresets().filter((p) => matchesCloudApiQuery(p, 'tokenrouter')).map((p) => p.id))
      .toEqual(['tokenrouter-io', 'tokenrouter-com', CUSTOM_API_PRESET_ID])
  })
})

describe('the hand-over to the Providers list', () => {
  it('delivers at once while the list listens, and stops when it leaves', () => {
    const got: string[] = []
    const stop = onProviderPresetRequest((id) => got.push(id))
    requestProviderPreset('deepseek')
    expect(got).toEqual(['deepseek'])
    stop()
    requestProviderPreset('openrouter')
    expect(got).toEqual(['deepseek'])
    clearProviderPresetRequest()
  })

  it('keeps a request for a list that is not on screen yet', () => {
    requestProviderPreset('openrouter')
    const got: string[] = []
    const stop = onProviderPresetRequest((id) => got.push(id))
    expect(got).toEqual(['openrouter'])
    stop()
  })
})

describe('the cards in Settings, AI Backends', () => {
  it('draws one card per outside service, all still to add', () => {
    render(<CloudApiCards />)
    const cards = [...document.querySelectorAll('[data-testid="cloud-api-grid"] .lu-api-card')]
    expect(cards).toHaveLength(cloudApiPresets().length)
    expect(cards.every((c) => c.getAttribute('data-state') === 'new')).toBe(true)
    expect(card(CUSTOM_API_PRESET_ID).textContent).toContain('Custom API')
    expect(card('deepseek').textContent).toContain('api.deepseek.com')
  })

  it('narrows to what is typed in the search box', () => {
    render(<CloudApiCards />)
    fireEvent.change(screen.getByLabelText('Search cloud APIs'), { target: { value: 'openr' } })
    const ids = [...document.querySelectorAll('[data-testid="cloud-api-grid"] .lu-api-card')].map((c) => c.getAttribute('data-preset'))
    expect(ids).toEqual(['openrouter', CUSTOM_API_PRESET_ID])
  })

  it('gives a card one of six lights and keeps it while the search narrows the list', () => {
    render(<CloudApiCards />)
    const all = cloudApiPresets()
    const light = (id: string) => card(id).getAttribute('data-hue')
    for (const [i, p] of all.entries()) expect(light(p.id)).toBe(String((i % 6) + 1))
    const before = light('xai')
    fireEvent.change(screen.getByLabelText('Search cloud APIs'), { target: { value: 'x' } })
    expect(light('xai')).toBe(before)
  })

  it('names the parts the cosmic look colours', () => {
    render(<CloudApiCards />)
    const c = card('deepseek')
    expect(c.querySelector('[data-api-name]')?.textContent).toBe('DeepSeek')
    expect(c.querySelector('[data-api-host]')?.textContent).toBe('api.deepseek.com')
    expect(c.querySelector('[data-api-state]')?.textContent).toBe('Add')
  })

  it('adds a service through the Providers list and leaves the cursor in its key field', async () => {
    render(<><CloudApiCards /><ProviderSettings /></>)
    await settle()
    fireEvent.click(card('deepseek'))
    // The cloud notice of the Add Provider flow, not a second one of our own.
    expect(screen.getByText('Enable Cloud Provider')).toBeTruthy()
    expect(useProviderStore.getState().openaiEntries).toHaveLength(0)
    await act(async () => { fireEvent.click(screen.getByText('Continue')); await new Promise((r) => setTimeout(r, 60)) })

    const st = useProviderStore.getState()
    expect(st.providers.openai).toMatchObject({ name: 'LU Engine', enabled: true, managed: true })
    expect(st.openaiEntries).toHaveLength(1)
    expect(st.openaiEntries[0]).toMatchObject({ name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', enabled: true })
    const keyField = document.getElementById(`entry-key-${st.openaiEntries[0].entryId}`) as HTMLInputElement
    expect(keyField).toBeTruthy()
    expect(document.activeElement).toBe(keyField)
    expect(card('deepseek').getAttribute('data-state')).toBe('needs-key')

    fireEvent.change(keyField, { target: { value: 'sk-example' } })
    expect(card('deepseek').getAttribute('data-state')).toBe('ready')
  })

  it('shows a service that is already set up without asking again', async () => {
    baseline(engine, [slot('openai', 'OpenRouter', 'https://openrouter.ai/api/v1', { enabled: true, entryId: 'openrouter-1' })])
    render(<><CloudApiCards /><ProviderSettings /></>)
    await settle()
    expect(card('openrouter').getAttribute('data-state')).toBe('needs-key')
    await act(async () => { fireEvent.click(card('openrouter')); await new Promise((r) => setTimeout(r, 60)) })
    expect(screen.queryByText('Enable Cloud Provider')).toBeNull()
    expect(useProviderStore.getState().openaiEntries).toHaveLength(1)
    expect(document.activeElement?.id).toBe('entry-key-openrouter-1')
    // The row says which kind of key it waits for.
    expect((document.activeElement as HTMLInputElement).placeholder).toBe('sk-or-...')
  })

  it('adds a TokenRouter service by its own address and key shape', async () => {
    render(<><CloudApiCards /><ProviderSettings /></>)
    await settle()
    fireEvent.click(card('tokenrouter-io'))
    await act(async () => { fireEvent.click(screen.getByText('Continue')); await new Promise((r) => setTimeout(r, 60)) })
    const [entry] = useProviderStore.getState().openaiEntries
    expect(entry).toMatchObject({ name: 'TokenRouter.io', baseUrl: 'https://api.tokenrouter.io/v1', enabled: true, isLocal: false })
    const keyField = document.activeElement as HTMLInputElement
    expect(keyField.id).toBe(`entry-key-${entry.entryId}`)
    expect(keyField.placeholder).toBe('tr_...')
  })

  it('gives the Custom card a fresh row with the cursor in the address', async () => {
    render(<><CloudApiCards /><ProviderSettings /></>)
    await settle()
    fireEvent.click(card(CUSTOM_API_PRESET_ID))
    await act(async () => { fireEvent.click(screen.getByText('Continue')); await new Promise((r) => setTimeout(r, 60)) })
    const [entry] = useProviderStore.getState().openaiEntries
    expect(entry).toMatchObject({ baseUrl: '', enabled: true, isLocal: false })
    expect(document.activeElement?.id).toBe(`entry-url-${entry.entryId}`)
  })

  it('unfolds a folded Providers section, and the list picks the request up when it appears', async () => {
    const onHead = vi.fn()
    render(
      <>
        <CloudApiCards />
        <div id="set-providers"><button aria-expanded="false" onClick={onHead}>Providers</button></div>
      </>,
    )
    fireEvent.click(card('openrouter'))
    expect(onHead).toHaveBeenCalledTimes(1)
    // Nobody listened: the request waits for the list.
    render(<ProviderSettings />)
    await settle()
    expect(screen.getByText('Enable Cloud Provider')).toBeTruthy()
  })
})

describe('where the section stands', () => {
  const page = readFileSync(resolve(__dirname, '..', 'SettingsPage.tsx'), 'utf8')

  it('is the first section of AI Backends, right above Providers', () => {
    const cards = page.indexOf('<Section title="Cloud APIs" defaultOpen>')
    const providers = page.indexOf('<Section title="Providers" defaultOpen>')
    expect(cards).toBeGreaterThan(page.indexOf("tab === 'backends'"))
    expect(providers).toBeGreaterThan(cards)
    const flags = { gpuPicker: true, builtinExpert: true, comfyui: true, agentMode: true, agentWorkflows: true, mediaTimeouts: true, chatTimeout: true, watchers: true, siteBox: true }
    expect(sectionsFor('backends', flags).slice(0, 2)).toEqual(['Cloud APIs', 'Providers'])
  })

  it('is pointed at from the section about LU Cloud keys, which is another thing', () => {
    const keys = page.slice(page.indexOf('<Section title="Cloud API Keys">'))
    const section = keys.slice(0, keys.indexOf('</Section>'))
    expect(section).toContain('data-testid="own-keys-pointer"')
    expect(section).toContain('onClick={openCloudApis}')
  })
})
