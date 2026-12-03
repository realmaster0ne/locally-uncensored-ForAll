// The security box's state on the app's side (fork addition): the connected
// sites as Rust last told them, whether the list is open, and the cards a
// model's tool waits on (lib/sitebox/site-tools.ts).
//
// The same promise bridge as webUrlConfirmStore: the tool awaits a reply, the
// store parks the resolver, the card under the tool call resolves it on a
// click. Stop or abort answers 'aborted' and takes the card down.

import { create } from 'zustand'
import { backendCall } from '../api/backend'
import { isTauri } from '../api/in-tauri'
import { setSiteBoxState, type SiteBoxList } from '../lib/sitebox/sitebox'

/** Why the window goes to the person. The page was not read: it showed a
 *  sign-in form (`password`) or the window was on another site (`left`,
 *  with `where`). The window was still with them from before (`yours`). They
 *  connected the site a moment ago (`fresh`). Or a model read a page that
 *  asks for a sign-in and says so (`asked`). */
export type SignInWhy = 'password' | 'left' | 'yours' | 'fresh' | 'asked'

/** What a card asks, about one site. */
export type SiteQuestion =
  /** A model asks for a site that is not connected: once, always, or no. */
  | { kind: 'connect'; host: string; url: string }
  /** A connected site the person has not named in this chat: yes or no. */
  | { kind: 'use'; host: string; url: string }
  /** A page asks for a sign-in: may the window open for the person? */
  | { kind: 'signin'; host: string; why: SignInWhy; where?: string }
  /** The window is with the person; the card waits until they are done. */
  | { kind: 'signing'; host: string; why: SignInWhy; where?: string }

export type SiteAsk = SiteQuestion & {
  id: string
  /** The tool call that waits; its card shows the question. */
  toolCallId?: string
  conversationId: string | null
}

/** `no` is the person's own no; `aborted` is a stopped run, which nobody answered. */
export type SiteReply = 'once' | 'always' | 'yes' | 'done' | 'no' | 'aborted'

interface Waiting {
  req: SiteAsk
  resolve: (reply: SiteReply) => void
}

interface SiteBoxState {
  /** What Rust last answered. Null before the first answer. */
  list: SiteBoxList | null
  /** Why the list could not be read. */
  error: string | null
  panelOpen: boolean
  /** A site for the field when the list opens (`/securitybox example.com`). */
  prefill: string
  queue: Waiting[]
  refresh: () => Promise<SiteBoxList | null>
  openPanel: (prefill?: string) => void
  closePanel: () => void
  ask: (req: SiteAsk, signal?: AbortSignal) => Promise<SiteReply>
  answer: (id: string, reply: SiteReply) => void
}

const NOT_HERE: SiteBoxList = { available: false, sites: [], window: null }

export const useSiteBoxStore = create<SiteBoxState>((set, get) => ({
  list: null,
  error: null,
  panelOpen: false,
  prefill: '',
  queue: [],

  refresh: async () => {
    // A browser has no app behind it to ask.
    if (!isTauri()) {
      set({ list: NOT_HERE, error: null })
      setSiteBoxState([], false)
      return NOT_HERE
    }
    try {
      const list = await backendCall<SiteBoxList>('sitebox_list')
      set({ list, error: null })
      setSiteBoxState(list.sites.map((s) => s.host), !!list.window)
      return list
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
      return null
    }
  },

  openPanel: (prefill = '') => set({ panelOpen: true, prefill }),
  closePanel: () => set({ panelOpen: false, prefill: '' }),

  ask: (req, signal) =>
    new Promise<SiteReply>((resolve) => {
      if (signal?.aborted) {
        resolve('aborted')
        return
      }
      const entry: Waiting = { req, resolve }
      set({ queue: [...get().queue, entry] })
      signal?.addEventListener(
        'abort',
        () => {
          if (!get().queue.includes(entry)) return
          set({ queue: get().queue.filter((w) => w !== entry) })
          resolve('aborted')
        },
        { once: true },
      )
    }),

  answer: (id, reply) => {
    const entry = get().queue.find((w) => w.req.id === id)
    if (!entry) return
    set({ queue: get().queue.filter((w) => w !== entry) })
    entry.resolve(reply)
  },
}))

/** The question a tool call's card shows: its own by id, else the oldest one
 *  that names no call. */
export function pendingSiteAskForCall(queue: readonly { req: SiteAsk }[], toolCallId: string): SiteAsk | null {
  return (queue.find((w) => w.req.toolCallId === toolCallId) ?? queue.find((w) => !w.req.toolCallId))?.req ?? null
}
