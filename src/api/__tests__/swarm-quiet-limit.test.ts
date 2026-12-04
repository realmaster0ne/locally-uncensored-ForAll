/**
 * Fork, 2026-12-03. How long one swarm call may bring nothing before the
 * swarm calls it off and asks again (`swarmQuietMs`, api/swarm-run.ts).
 *
 * Two rules, and which one applies is decided by where the model runs:
 *
 * - A hosted model gets five minutes. Its request had no limit at all while
 *   the first line of the response did not come.
 * - A model on this machine or in the LAN follows Chat Reply Timeout from
 *   Settings, because it loads only when the request arrives. The transport
 *   ends that wait itself, with its own words, and that answer is final; the
 *   swarm's limit lies a little behind it so it never asks a second time for
 *   a window that has already been waited. Off there is Off here.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { swarmQuietMs, SWARM_OWN_BACKEND_GRACE_MS } from '../swarm-run'
import { STREAM_FIRST_CHUNK_TIMEOUT_MS } from '../stream-idle'
import { CHAT_FIRST_REPLY_DEFAULT_S } from '../../lib/chat-reply-timeout'
import { useProviderStore } from '../../stores/providerStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { DEFAULT_SETTINGS } from '../../lib/constants'

const HOSTED = STREAM_FIRST_CHUNK_TIMEOUT_MS
const OWN_DEFAULT = CHAT_FIRST_REPLY_DEFAULT_S * 1000 + SWARM_OWN_BACKEND_GRACE_MS

function slot(baseUrl: string, isLocal: boolean): void {
  useProviderStore.setState((s) => ({
    providers: { ...s.providers, openai: { ...s.providers.openai, baseUrl, isLocal, enabled: true } },
  }))
}

function chatReplyTimeout(seconds: number): void {
  useSettingsStore.setState((s) => ({ settings: { ...s.settings, chatFirstReplyTimeoutSeconds: seconds } }))
}

beforeEach(() => {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } })
  useProviderStore.getState().resetProvidersToDefaults()
  useProviderStore.setState({ openaiEntries: [] })
  slot('https://api.openai.com/v1', false)
})

describe('a hosted model', () => {
  it('gets the five minutes the stream reader allows a first chunk', () => {
    expect(HOSTED).toBe(300_000)
    expect(swarmQuietMs('anthropic::claude-sonnet')).toBe(HOSTED)
    expect(swarmQuietMs('lu-cloud::some-model')).toBe(HOSTED)
    expect(swarmQuietMs('openai::gpt-4o')).toBe(HOSTED)
  })

  it('keeps them whatever Chat Reply Timeout says: that setting is about a model that has to load', () => {
    chatReplyTimeout(0)
    expect(swarmQuietMs('anthropic::claude-sonnet')).toBe(HOSTED)
    expect(swarmQuietMs('openai::gpt-4o')).toBe(HOSTED)
    chatReplyTimeout(3_600)
    expect(swarmQuietMs('openai::gpt-4o')).toBe(HOSTED)
  })

  it('also when it is an added OpenAI-compatible server or an extra slot with a public address', () => {
    const entry = useProviderStore.getState().addOpenAIEntry({ name: 'Router', baseUrl: 'https://api.example.com/v1', isLocal: false })
    expect(swarmQuietMs(`openai:${entry}::some-model`)).toBe(HOSTED)
    const extra = useProviderStore.getState().addCompatProvider({ slug: 'router', name: 'Router', baseUrl: 'https://api.example.com/v1' })
    expect(extra).toBe('openai-router')
    expect(swarmQuietMs(`${extra}::some-model`)).toBe(HOSTED)
  })
})

describe('a model on this machine or in the LAN', () => {
  it('follows Chat Reply Timeout, a little behind the transport that enforces it', () => {
    expect(SWARM_OWN_BACKEND_GRACE_MS).toBeGreaterThan(0)
    // Ollama: a name without a provider in front.
    expect(swarmQuietMs('llama3.1:8b')).toBe(OWN_DEFAULT)
    chatReplyTimeout(1_800)
    expect(swarmQuietMs('llama3.1:8b')).toBe(1_800_000 + SWARM_OWN_BACKEND_GRACE_MS)
  })

  it('has no limit when Chat Reply Timeout is Off', () => {
    chatReplyTimeout(0)
    expect(swarmQuietMs('llama3.1:8b')).toBe(0)
    slot('http://127.0.0.1:8127/v1', true)
    expect(swarmQuietMs('openai::built-in')).toBe(0)
  })

  it('is what the OpenAI-compatible slot holds when that is marked local or has a private address', () => {
    slot('http://127.0.0.1:8127/v1', true)
    expect(swarmQuietMs('openai::built-in')).toBe(OWN_DEFAULT)
    // Not marked, but the address says it: LM Studio on another machine at home.
    slot('http://192.168.1.20:1234/v1', false)
    expect(swarmQuietMs('openai::some-model')).toBe(OWN_DEFAULT)
  })

  it('is asked about its own server: an added entry does not answer for the slot, nor the slot for it', () => {
    const own = useProviderStore.getState().addOpenAIEntry({ name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', isLocal: true })
    const far = useProviderStore.getState().addOpenAIEntry({ name: 'Router', baseUrl: 'https://api.example.com/v1', isLocal: false })
    // The slot is hosted here (beforeEach).
    expect(swarmQuietMs('openai::gpt-4o')).toBe(HOSTED)
    expect(swarmQuietMs(`openai:${own}::some-model`)).toBe(OWN_DEFAULT)
    expect(swarmQuietMs(`openai:${far}::some-model`)).toBe(HOSTED)

    slot('http://127.0.0.1:8127/v1', true)
    expect(swarmQuietMs('openai::built-in')).toBe(OWN_DEFAULT)
    expect(swarmQuietMs(`openai:${far}::some-model`)).toBe(HOSTED)
  })

  it('is an extra slot with a private address', () => {
    const extra = useProviderStore.getState().addCompatProvider({ slug: 'home', name: 'Home server', baseUrl: 'http://10.0.0.5:8000/v1' })
    expect(extra).toBe('openai-home')
    expect(swarmQuietMs(`${extra}::some-model`)).toBe(OWN_DEFAULT)
  })
})
