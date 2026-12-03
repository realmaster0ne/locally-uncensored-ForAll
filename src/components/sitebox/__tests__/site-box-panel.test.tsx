// @vitest-environment jsdom
/**
 * The connected sites of the security box (fork addition): the list
 * `/securitybox` opens and Settings, Agent shows. Everything a person does
 * to the box is a button here.
 *
 * Run: npx vitest run src/components/sitebox/__tests__/site-box-panel.test.tsx
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'

const { backendCall, where } = vi.hoisted(() => ({
  backendCall: vi.fn(async (_cmd: string, _args?: Record<string, unknown>): Promise<unknown> => ({})),
  where: { tauri: true },
}))
vi.mock('../../../api/backend', async (orig) => ({
  ...(await orig() as object),
  backendCall: (cmd: string, args?: Record<string, unknown>) => backendCall(cmd, args),
}))
vi.mock('../../../api/in-tauri', () => ({ isTauri: () => where.tauri }))

import {
  SITE_BOX_EMPTY, SITE_BOX_INTRO, SITE_BOX_KEEP, SITE_BOX_WHERE,
  SiteBoxModal, SiteBoxPanel, siteRowLine, siteWindowLine,
} from '../SiteBoxPanel'
import { SITE_BOX_NOT_HERE, setSiteBoxState, type SiteBoxList } from '../../../lib/sitebox/sitebox'
import { useSiteBoxStore } from '../../../stores/siteBoxStore'

const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const all = (id: string) => [...document.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[]

const github = { id: 'a'.repeat(32), host: 'github.com', added: '2026-12-01' }
const forum = { id: 'b'.repeat(32), host: 'forum.example.org', added: '2026-12-03' }

let list: SiteBoxList
let calls: [string, Record<string, unknown> | undefined][]

beforeEach(() => {
  where.tauri = true
  list = { available: true, sites: [], window: null }
  calls = []
  backendCall.mockReset()
  backendCall.mockImplementation(async (cmd, args) => {
    calls.push([cmd, args])
    switch (cmd) {
      case 'sitebox_list':
        return structuredClone(list)
      case 'sitebox_add': {
        const site = { id: 'c'.repeat(32), host: String(args?.host), added: '2026-12-03' }
        list.sites.push(site)
        return site
      }
      case 'sitebox_remove':
        list.sites = list.sites.filter((s) => s.id !== args?.id)
        return { removed: true }
      case 'sitebox_signin':
        list.window = { site: String(args?.host), signingIn: true, once: false }
        return { window: list.window }
      case 'sitebox_signin_done':
        if (list.window) list.window = { ...list.window, signingIn: false }
        return { window: list.window }
      case 'sitebox_close':
        list.window = null
        return { window: null }
      default:
        throw new Error(`unknown command ${cmd}`)
    }
  })
  setSiteBoxState([], false)
  useSiteBoxStore.setState({ list: null, error: null, queue: [], panelOpen: false, prefill: '' })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const called = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a)

async function shown(testId = 'site-box') {
  render(createElement(SiteBoxPanel, testId === 'site-box' ? {} : { testId }))
  await waitFor(() => expect(useSiteBoxStore.getState().list).not.toBeNull())
}

describe('what the list says about itself', () => {
  it('who signs in, what a model can do, where the text goes and where a sign-in lives', () => {
    expect(SITE_BOX_INTRO).toBe('Websites a model may read signed in as you. You sign in yourself, in a window of LU. A model never sees or types a password, and it cannot press a button or send a form there. It reads the pages of a site you connected, and only in a chat where you named that site or said yes on a card.')
    expect(SITE_BOX_WHERE).toBe('What a model reads becomes part of that chat, and with a cloud model it goes to the provider. Leave banking and email out. Each site keeps its sign-in in a folder of its own on this computer, and removing the site deletes it.')
    expect(SITE_BOX_KEEP).toBe('Tick "keep me signed in" on the site where it offers that. A site that forgets you when its window closes asks again next time.')
    expect(SITE_BOX_EMPTY).toBe('No site is connected yet. Type one above, or let a model ask: when it needs a page behind a sign-in, a card in the chat offers to connect the site.')
  })

  it('the line under a site says when it was connected and what its window does', () => {
    expect(siteRowLine(github, null)).toBe('Connected 2026-12-01')
    expect(siteRowLine(github, { site: 'forum.example.org', signingIn: true, once: false })).toBe('Connected 2026-12-01')
    expect(siteRowLine(github, { site: 'github.com', signingIn: true, once: false })).toBe('Connected 2026-12-01 · you are signing in')
    expect(siteRowLine(github, { site: 'github.com', signingIn: false, once: false })).toBe('Connected 2026-12-01 · its window is open')
  })

  it('the window block says who has the window, and when a sign-in goes with it', () => {
    expect(siteWindowLine({ site: 'github.com', signingIn: true, once: false }))
      .toBe('You are signing in to github.com. No model reads the window while you do.')
    expect(siteWindowLine({ site: 'github.com', signingIn: false, once: false }))
      .toBe('The window is open on github.com. A model reads it in a chat where you named github.com or said yes.')
    expect(siteWindowLine({ site: 'github.com', signingIn: false, once: true }))
      .toBe('The window is open on github.com. A model reads it in a chat where you named github.com or said yes. Allowed once: its sign-in is deleted when the window closes.')
  })
})

describe('where the box is not built', () => {
  it('says so, and offers nothing to press', async () => {
    where.tauri = false
    await shown()
    expect(q('site-box-not-here')!.textContent).toBe(SITE_BOX_NOT_HERE)
    expect(q('site-box-host')).toBeNull()
    expect(q('site-box-connect')).toBeNull()
    expect(q('site-box-empty')).toBeNull()
    expect(q('site-box')!.textContent).toContain(SITE_BOX_INTRO)
    expect(backendCall).not.toHaveBeenCalled()
  })

  it('the desktop app on another system says the same', async () => {
    list = { available: false, sites: [], window: null }
    await shown()
    expect(q('site-box-not-here')!.textContent).toBe(SITE_BOX_NOT_HERE)
    expect(q('site-box-host')).toBeNull()
  })
})

describe('connecting a site', () => {
  it('an empty list says how a site gets on it', async () => {
    await shown()
    expect(q('site-box-empty')!.textContent).toBe(SITE_BOX_EMPTY)
    expect(q('site-box-list')).toBeNull()
    expect(q('site-box')!.textContent).toContain(SITE_BOX_KEEP)
    expect((q('site-box-connect') as HTMLButtonElement).disabled).toBe(true)
  })

  it('the button connects what was typed, and the field is empty again', async () => {
    await shown()
    const field = q('site-box-host') as HTMLInputElement
    expect(field.getAttribute('aria-label')).toBe('A website to connect')
    fireEvent.change(field, { target: { value: '  forum.example.org ' } })
    await act(async () => { fireEvent.click(q('site-box-connect')!) })
    await waitFor(() => expect(all('site-box-site')).toHaveLength(1))
    expect(called('sitebox_add')).toEqual([{ host: 'forum.example.org' }])
    expect((q('site-box-host') as HTMLInputElement).value).toBe('')
    expect(q('site-box-site')!.textContent).toContain('forum.example.org')
    expect(q('site-box-empty')).toBeNull()
  })

  it('Enter in the field is the same button', async () => {
    await shown()
    fireEvent.change(q('site-box-host')!, { target: { value: 'github.com' } })
    await act(async () => { fireEvent.submit(q('site-box-host')!.closest('form')!) })
    await waitFor(() => expect(called('sitebox_add')).toEqual([{ host: 'github.com' }]))
  })

  it('what Rust refuses stands under the field, and the typed site stays', async () => {
    await shown()
    backendCall.mockImplementationOnce(async () => { throw new Error('A site is connected by its name, not by a number address.') })
    fireEvent.change(q('site-box-host')!, { target: { value: '203.0.113.7' } })
    await act(async () => { fireEvent.click(q('site-box-connect')!) })
    await waitFor(() => expect(q('site-box-error')!.textContent).toBe('A site is connected by its name, not by a number address.'))
    expect((q('site-box-host') as HTMLInputElement).value).toBe('203.0.113.7')
  })

  it('`/securitybox example.com` puts the site into the field and connects nothing by itself', async () => {
    useSiteBoxStore.getState().openPanel('example.com')
    render(createElement(SiteBoxModal))
    await waitFor(() => expect(q('site-box-modal-host')).not.toBeNull())
    expect((q('site-box-modal-host') as HTMLInputElement).value).toBe('example.com')
    expect(called('sitebox_add')).toEqual([])
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Security box')
  })

  it('the dialog is not drawn until the command opens it', () => {
    render(createElement(SiteBoxModal))
    expect(q('site-box-modal')).toBeNull()
    expect(backendCall).not.toHaveBeenCalled()
  })
})

describe('a connected site', () => {
  beforeEach(() => { list.sites = [github, forum] })

  it('has a row with its name, its day, Sign in and Remove', async () => {
    await shown()
    expect(all('site-box-site').map((li) => li.querySelector('p')!.textContent)).toEqual(['github.com', 'forum.example.org'])
    expect(all('site-box-signin')).toHaveLength(2)
    expect(all('site-box-remove').map((b) => b.getAttribute('aria-label'))).toEqual(['Remove github.com', 'Remove forum.example.org'])
    expect(all('site-box-signin')[0].getAttribute('title')).toBe('Opens a window of LU on github.com for you to sign in. No model reads it while you do.')
  })

  it('Sign in opens the window in the person\'s hands, and Done signing in gives it back to reading', async () => {
    await shown()
    await act(async () => { fireEvent.click(all('site-box-signin')[0]) })
    await waitFor(() => expect(q('site-box-window')).not.toBeNull())
    expect(called('sitebox_signin')).toEqual([{ host: 'github.com' }])
    expect(q('site-box-window')!.textContent).toContain('You are signing in to github.com. No model reads the window while you do.')
    expect(all('site-box-site')[0].textContent).toContain('you are signing in')
    await act(async () => { fireEvent.click(q('site-box-signin-done')!) })
    await waitFor(() => expect(q('site-box-signin-done')).toBeNull())
    expect(called('sitebox_signin_done')).toHaveLength(1)
    expect(q('site-box-window')!.textContent).toContain('The window is open on github.com.')
  })

  it('Close window closes it', async () => {
    list.window = { site: 'github.com', signingIn: false, once: false }
    await shown()
    await act(async () => { fireEvent.click(q('site-box-close-window')!) })
    await waitFor(() => expect(q('site-box-window')).toBeNull())
    expect(called('sitebox_close')).toHaveLength(1)
  })

  it('Remove asks once more, and Keep changes nothing', async () => {
    await shown()
    await act(async () => { fireEvent.click(all('site-box-remove')[0]) })
    expect(q('site-box-remove-yes')!.textContent?.trim()).toBe('Remove and delete its sign-in')
    expect(called('sitebox_remove')).toEqual([])
    await act(async () => { fireEvent.click(q('site-box-remove-no')!) })
    expect(q('site-box-remove-yes')).toBeNull()
    expect(called('sitebox_remove')).toEqual([])
    expect(all('site-box-site')).toHaveLength(2)
  })

  it('the second click removes that site and no other', async () => {
    await shown()
    await act(async () => { fireEvent.click(all('site-box-remove')[1]) })
    await act(async () => { fireEvent.click(q('site-box-remove-yes')!) })
    await waitFor(() => expect(all('site-box-site')).toHaveLength(1))
    expect(called('sitebox_remove')).toEqual([{ id: forum.id }])
    expect(q('site-box-site')!.textContent).toContain('github.com')
  })

  it('a window the person closed by its own button is noticed while the list is open', async () => {
    list.window = { site: 'github.com', signingIn: false, once: false }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await shown()
    expect(q('site-box-window')).not.toBeNull()
    list.window = null
    await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
    await waitFor(() => expect(q('site-box-window')).toBeNull())
  })

  it('a list that cannot be read says why', async () => {
    backendCall.mockImplementation(async () => { throw new Error('The list of connected sites is damaged. It was left as it is.') })
    render(createElement(SiteBoxPanel))
    await waitFor(() => expect(q('site-box-error')!.textContent).toBe('The list of connected sites is damaged. It was left as it is.'))
    expect(q('site-box-host')).toBeNull()
  })
})
