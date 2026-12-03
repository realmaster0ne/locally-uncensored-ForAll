// The connected sites of the security box (fork addition): what
// `/securitybox` opens, and the section "Connected sites" under Settings,
// Agent.
//
// Everything a person does to the box is here: connect a site, sign in to
// it, remove it, and take the window back or close it. No tool of a model
// reaches these commands (src-tauri/src/commands/sitebox.rs); a model can
// only ask, on a card in the chat (components/chat/SiteBoxCards.tsx).

import { useEffect, useState } from 'react'
import { KeyRound, Plus, Trash2, X } from 'lucide-react'
import { backendCall } from '../../api/backend'
import { useSiteBoxStore } from '../../stores/siteBoxStore'
import { SITE_BOX_NOT_HERE, type ConnectedSite, type SiteBoxWindow } from '../../lib/sitebox/sitebox'
import { HINWEIS_TEXT } from '../../lib/hinweis'
import { Modal } from '../ui/Modal'

/** What the box is, above the list. */
export const SITE_BOX_INTRO =
  'Websites a model may read signed in as you. You sign in yourself, in a window of LU. A model never sees or types a password, and it cannot press a button or send a form there. It reads the pages of a site you connected, and only in a chat where you named that site or said yes on a card.'

/** Where what is read goes, and where a sign-in lives. */
export const SITE_BOX_WHERE =
  'What a model reads becomes part of that chat, and with a cloud model it goes to the provider. Leave banking and email out. Each site keeps its sign-in in a folder of its own on this computer, and removing the site deletes it.'

/** Why a site may ask again. */
export const SITE_BOX_KEEP =
  'Tick "keep me signed in" on the site where it offers that. A site that forgets you when its window closes asks again next time.'

export const SITE_BOX_EMPTY =
  'No site is connected yet. Type one above, or let a model ask: when it needs a page behind a sign-in, a card in the chat offers to connect the site.'

const btn = 'flex items-center gap-1 px-2 py-0.5 rounded t-micro font-medium text-gray-700 dark:text-gray-300 bg-gray-500/10 hover:bg-gray-500/15 border border-gray-500/20 transition-colors disabled:opacity-50'
const btnGo = 'flex items-center gap-1 px-2.5 py-1 rounded t-micro font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 dark:border-emerald-500/25 transition-colors disabled:opacity-50'
const btnGone = 'flex items-center gap-1 px-2 py-0.5 rounded t-micro font-medium text-red-700 dark:text-red-300 bg-red-500/10 hover:bg-red-500/15 border border-red-500/30 transition-colors disabled:opacity-50'
const row = 'px-3 py-2 rounded-lg border border-gray-200 dark:border-white/[0.08] bg-gray-50 dark:bg-white/[0.02]'

/** The line under a site's name. */
export function siteRowLine(site: ConnectedSite, open: SiteBoxWindow | null): string {
  const here = open && open.site === site.host
  return `Connected ${site.added}${here ? (open.signingIn ? ' · you are signing in' : ' · its window is open') : ''}`
}

/** What the open window is doing, in a sentence. */
export function siteWindowLine(w: SiteBoxWindow): string {
  const line = w.signingIn
    ? `You are signing in to ${w.site}. No model reads the window while you do.`
    : `The window is open on ${w.site}. A model reads it in a chat where you named ${w.site} or said yes.`
  return w.once ? `${line} Allowed once: its sign-in is deleted when the window closes.` : line
}

export function SiteBoxPanel({ testId = 'site-box' }: { testId?: string }) {
  const list = useSiteBoxStore((s) => s.list)
  const error = useSiteBoxStore((s) => s.error)
  const refresh = useSiteBoxStore((s) => s.refresh)
  // `/securitybox example.com` puts the site into the field. Only a click connects it.
  const [host, setHost] = useState(() => useSiteBoxStore.getState().prefill)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  /** The site whose removal waits for the second click. */
  const [removing, setRemoving] = useState<string | null>(null)
  const windowOpen = !!list?.window

  useEffect(() => { void refresh() }, [refresh])
  // The person can close the window by its own button: the list learns of
  // it by asking, for as long as a window is open.
  useEffect(() => {
    if (!windowOpen) return
    const timer = setInterval(() => { void refresh() }, 2000)
    return () => clearInterval(timer)
  }, [windowOpen, refresh])

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(null)
    try {
      await run()
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      void refresh()
    }
  }
  const connect = () => {
    const typed = host.trim()
    if (!typed) return
    void act(async () => {
      await backendCall('sitebox_add', { host: typed })
      setHost('')
    })
  }

  return (
    <div data-testid={testId} className="space-y-2.5">
      <div className="space-y-1">
        <p className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{SITE_BOX_INTRO}</p>
        <p className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{SITE_BOX_WHERE}</p>
      </div>

      {list && !list.available && (
        <p data-testid={`${testId}-not-here`} className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{SITE_BOX_NOT_HERE}</p>
      )}

      {list?.available && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => { e.preventDefault(); connect() }}
        >
          <input
            data-testid={`${testId}-host`}
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="example.com"
            aria-label="A website to connect"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="flex-1 min-w-0 px-2 py-1 rounded t-control bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-gray-200 placeholder-gray-400 dark:placeholder-gray-600 focus:border-gray-400 dark:focus:border-white/20 outline-none"
          />
          <button type="submit" data-testid={`${testId}-connect`} disabled={busy || !host.trim()} className={btnGo}>
            <Plus size={10} /> Connect
          </button>
        </form>
      )}

      {(failed || error) && (
        <p data-testid={`${testId}-error`} className={`t-micro leading-snug break-words ${HINWEIS_TEXT.fehler}`}>{failed || error}</p>
      )}

      {list?.window && (
        <div data-testid={`${testId}-window`} className={row}>
          <p className="t-micro leading-snug text-gray-700 dark:text-gray-300">{siteWindowLine(list.window)}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {list.window.signingIn && (
              <button type="button" data-testid={`${testId}-signin-done`} disabled={busy} className={btnGo}
                onClick={() => { void act(() => backendCall('sitebox_signin_done')) }}>
                Done signing in
              </button>
            )}
            <button type="button" data-testid={`${testId}-close-window`} disabled={busy} className={btn}
              onClick={() => { void act(() => backendCall('sitebox_close')) }}>
              <X size={10} /> Close window
            </button>
          </div>
        </div>
      )}

      {list?.available && list.sites.length === 0 && (
        <p data-testid={`${testId}-empty`} className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{SITE_BOX_EMPTY}</p>
      )}

      {list && list.sites.length > 0 && (
        <ul data-testid={`${testId}-list`} className="space-y-1.5">
          {list.sites.map((site) => (
            <li key={site.id} data-testid={`${testId}-site`} className={row}>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <p className="t-body font-medium truncate text-gray-900 dark:text-gray-100">{site.host}</p>
                  <p className="t-micro text-gray-500 dark:text-gray-400">{siteRowLine(site, list.window)}</p>
                </div>
                {removing === site.id ? (
                  <>
                    <button type="button" data-testid={`${testId}-remove-yes`} disabled={busy} className={btnGone}
                      onClick={() => { setRemoving(null); void act(() => backendCall('sitebox_remove', { id: site.id })) }}>
                      <Trash2 size={10} /> Remove and delete its sign-in
                    </button>
                    <button type="button" data-testid={`${testId}-remove-no`} className={btn} onClick={() => setRemoving(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <>
                    {list.available && (
                      <button type="button" data-testid={`${testId}-signin`} disabled={busy} className={btn}
                        title={`Opens a window of LU on ${site.host} for you to sign in. No model reads it while you do.`}
                        onClick={() => { void act(() => backendCall('sitebox_signin', { host: site.host })) }}>
                        <KeyRound size={10} /> Sign in
                      </button>
                    )}
                    <button type="button" data-testid={`${testId}-remove`} disabled={busy} className={btn}
                      aria-label={`Remove ${site.host}`} onClick={() => setRemoving(site.id)}>
                      <Trash2 size={10} /> Remove
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {list?.available && <p className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{SITE_BOX_KEEP}</p>}
    </div>
  )
}

/** The list as a dialog, opened by `/securitybox` from any chat. */
export function SiteBoxModal() {
  const open = useSiteBoxStore((s) => s.panelOpen)
  const close = useSiteBoxStore((s) => s.closePanel)
  return (
    <Modal open={open} onClose={close} title="Security box" maxWidth="max-w-xl">
      <SiteBoxPanel testId="site-box-modal" />
    </Modal>
  )
}
