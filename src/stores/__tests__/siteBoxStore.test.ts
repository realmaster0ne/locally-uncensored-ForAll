/**
 * The security box's store (fork addition): what Rust last said about the
 * connected sites, the dialog `/securitybox` opens, and the cards a tool
 * waits on.
 *
 * Run: npx vitest run src/stores/__tests__/siteBoxStore.test.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { backendCall, where } = vi.hoisted(() => ({
  backendCall: vi.fn(async (_cmd: string, _args?: Record<string, unknown>): Promise<unknown> => ({})),
  where: { tauri: true },
}))
vi.mock('../../api/backend', async (orig) => ({
  ...(await orig() as object),
  backendCall: (cmd: string, args?: Record<string, unknown>) => backendCall(cmd, args),
}))
vi.mock('../../api/in-tauri', () => ({ isTauri: () => where.tauri }))

import { pendingSiteAskForCall, useSiteBoxStore, type SiteAsk } from '../siteBoxStore'
import { setSiteBoxState, siteToolsFor, siteTurn } from '../../lib/sitebox/sitebox'
import { SITE_BOX_AT_THE_COMPUTER, runSiteBoxCommand } from '../../lib/sitebox/sitebox-command'
import { clearTurnCaps, setTurnCaps } from '../../lib/remote-turn-caps'

const ask = (id: string, toolCallId?: string): SiteAsk => ({ id, kind: 'use', host: 'example.com', url: 'https://example.com/', toolCallId, conversationId: 'chat-1' })

beforeEach(() => {
  where.tauri = true
  backendCall.mockReset()
  setSiteBoxState([], false)
  useSiteBoxStore.setState({ list: null, error: null, queue: [], panelOpen: false, prefill: '' })
})

describe('what Rust last said', () => {
  it('is asked for with one command and kept', async () => {
    const list = { available: true, sites: [{ id: 'a'.repeat(32), host: 'github.com', added: '2026-12-03' }], window: null }
    backendCall.mockResolvedValue(list)
    expect(await useSiteBoxStore.getState().refresh()).toEqual(list)
    expect(backendCall.mock.calls).toEqual([['sitebox_list', undefined]])
    expect(useSiteBoxStore.getState().list).toEqual(list)
    expect(useSiteBoxStore.getState().error).toBeNull()
  })

  it('tells the tool selection which sites are connected and whether the window is open', async () => {
    expect(siteTurn('check github for me')).toBe(false)
    backendCall.mockResolvedValue({ available: true, sites: [{ id: 'a'.repeat(32), host: 'github.com', added: '2026-12-03' }], window: null })
    await useSiteBoxStore.getState().refresh()
    expect(siteTurn('check github for me')).toBe(true)
    expect(siteToolsFor('and the next page?', false)).toEqual([])

    backendCall.mockResolvedValue({ available: true, sites: [], window: { site: 'example.com', signingIn: false, once: true } })
    await useSiteBoxStore.getState().refresh()
    expect(siteTurn('check github for me')).toBe(false)
    expect(siteToolsFor('and the next page?', false)).toHaveLength(4)
  })

  it('a list that cannot be read is an error, and the last good list stays', async () => {
    const list = { available: true, sites: [], window: null }
    backendCall.mockResolvedValueOnce(list)
    await useSiteBoxStore.getState().refresh()
    backendCall.mockRejectedValueOnce(new Error('The list of connected sites is damaged. It was left as it is.'))
    expect(await useSiteBoxStore.getState().refresh()).toBeNull()
    expect(useSiteBoxStore.getState().error).toBe('The list of connected sites is damaged. It was left as it is.')
    expect(useSiteBoxStore.getState().list).toEqual(list)
    // The next good answer clears it.
    backendCall.mockResolvedValueOnce(list)
    await useSiteBoxStore.getState().refresh()
    expect(useSiteBoxStore.getState().error).toBeNull()
  })

  it('in a browser there is no app to ask: the box is not there, and nothing is called', async () => {
    where.tauri = false
    setSiteBoxState(['github.com'], true)
    expect(await useSiteBoxStore.getState().refresh()).toEqual({ available: false, sites: [], window: null })
    expect(backendCall).not.toHaveBeenCalled()
    expect(siteTurn('check github for me')).toBe(false)
    expect(siteToolsFor('and the next page?', false)).toEqual([])
  })
})

describe('the dialog', () => {
  it('opens with a site for its field and forgets it when it closes', () => {
    useSiteBoxStore.getState().openPanel('example.com')
    expect(useSiteBoxStore.getState()).toMatchObject({ panelOpen: true, prefill: 'example.com' })
    useSiteBoxStore.getState().closePanel()
    expect(useSiteBoxStore.getState()).toMatchObject({ panelOpen: false, prefill: '' })
    useSiteBoxStore.getState().openPanel()
    expect(useSiteBoxStore.getState()).toMatchObject({ panelOpen: true, prefill: '' })
  })

  it('/securitybox opens it and calls nothing: only the button there connects a site', () => {
    expect(runSiteBoxCommand('chat-1', '  example.com ')).toBeNull()
    expect(useSiteBoxStore.getState()).toMatchObject({ panelOpen: true, prefill: 'example.com' })
    expect(backendCall).not.toHaveBeenCalled()
    useSiteBoxStore.getState().closePanel()
    expect(runSiteBoxCommand(null, '')).toBeNull()
    expect(useSiteBoxStore.getState()).toMatchObject({ panelOpen: true, prefill: '' })
  })

  it('a turn the paired phone started gets a line instead of a dialog on a screen nobody looks at', () => {
    setTurnCaps('chat-1', { agent: true, files: false, terminal: false, create: false })
    try {
      expect(runSiteBoxCommand('chat-1', 'example.com')).toBe(SITE_BOX_AT_THE_COMPUTER)
      expect(useSiteBoxStore.getState().panelOpen).toBe(false)
      // Another chat at the computer is not held back by it.
      expect(runSiteBoxCommand('chat-2', '')).toBeNull()
    } finally {
      clearTurnCaps('chat-1')
    }
  })
})

describe('the cards a tool waits on', () => {
  it('a click answers the card it belongs to and takes it down', async () => {
    const first = useSiteBoxStore.getState().ask(ask('one'))
    const second = useSiteBoxStore.getState().ask(ask('two'))
    expect(useSiteBoxStore.getState().queue.map((w) => w.req.id)).toEqual(['one', 'two'])
    useSiteBoxStore.getState().answer('two', 'yes')
    expect(await second).toBe('yes')
    expect(useSiteBoxStore.getState().queue.map((w) => w.req.id)).toEqual(['one'])
    useSiteBoxStore.getState().answer('one', 'no')
    expect(await first).toBe('no')
    expect(useSiteBoxStore.getState().queue).toEqual([])
  })

  it('an answer for a card that is gone does nothing', () => {
    useSiteBoxStore.getState().answer('nobody', 'yes')
    expect(useSiteBoxStore.getState().queue).toEqual([])
  })

  it('a stopped run takes its card down, and that is no answer of the person', async () => {
    const stop = new AbortController()
    const pending = useSiteBoxStore.getState().ask(ask('one'), stop.signal)
    expect(useSiteBoxStore.getState().queue).toHaveLength(1)
    stop.abort()
    expect(await pending).toBe('aborted')
    expect(useSiteBoxStore.getState().queue).toEqual([])
  })

  it('a run that is already stopped shows no card', async () => {
    const stop = new AbortController()
    stop.abort()
    expect(await useSiteBoxStore.getState().ask(ask('one'), stop.signal)).toBe('aborted')
    expect(useSiteBoxStore.getState().queue).toEqual([])
  })

  it('a stop after the click changes nothing', async () => {
    const stop = new AbortController()
    const pending = useSiteBoxStore.getState().ask(ask('one'), stop.signal)
    useSiteBoxStore.getState().answer('one', 'once')
    stop.abort()
    expect(await pending).toBe('once')
  })

  it('a tool call shows its own card, else the oldest one that names no call', () => {
    const queue = [{ req: ask('free') }, { req: ask('mine', 'call-7') }, { req: ask('other', 'call-8') }]
    expect(pendingSiteAskForCall(queue, 'call-7')?.id).toBe('mine')
    expect(pendingSiteAskForCall(queue, 'call-9')?.id).toBe('free')
    expect(pendingSiteAskForCall([{ req: ask('other', 'call-8') }], 'call-9')).toBeNull()
    expect(pendingSiteAskForCall([], 'call-9')).toBeNull()
  })
})
