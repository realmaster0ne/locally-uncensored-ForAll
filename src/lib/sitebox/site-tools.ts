// The security box as tools for a model (fork addition): open an address on
// a connected site, read the page again, scroll, follow a numbered link.
// Reading only. A model cannot type, press a button or send a form there,
// and it never sees a password: none of these four can, and nothing else
// reaches the window (src-tauri/src/commands/sitebox.rs).
//
// What this file adds to the rules in Rust:
//
// - A chat reads a connected site only where the person named the site in
//   that chat, or said yes on a card in it. A page another tool read cannot
//   send a model into the person's account: the words of a page are no yes.
// - A site that is not connected is offered to the person on a card: once,
//   always, or no. No tool call connects one.
// - An address a model put together that looks like it does something (sign
//   out, delete, pay, confirm), or that carries another address inside it,
//   waits for a yes. So does a link whose text says such a thing.
// - A page that asks for a sign-in hands the window to the person, on their
//   click. While they have it nothing is read; the card under the call
//   waits for them. A site connected a moment ago goes to them first: its
//   folder is new, so nobody is signed in there yet.
// - A sign-in that shows no password field on its first step is read like
//   any page. A model that sees one can ask for the window to go to the
//   person (`sign_in`); a card asks them, and only their click opens it.
//
// The four run only where the person sees the cards under a tool call: the
// chat with tools, Agent and Code (run.settingsCard, the surface that draws
// the card of set_setting draws these too). A voice session, a workflow step
// and a caller outside a loop are refused at once; a sub-agent inherits its
// parent's run and is refused by name in api/agents/sub-agent.ts. Nothing
// there waits for a card nobody sees.
//
// On a turn the paired phone started no card is shown either: the answer
// says what the person can do at the computer, and nothing waits. A
// watcher's run answers every card with no (lib/watchers/runner.ts), so it
// reads only a site its instruction names.

import { backendCall } from '../../api/backend'
import type { AgentRunContext } from '../../api/agent-context'
import type { MCPToolDefinition, ToolArgs } from '../../api/mcp/types'
import { isPhoneTurn } from '../remote-turn-caps'
import { normalizeUrl, urlsInText } from '../web-url-provenance'
import { useSiteBoxStore, type SignInWhy, type SiteQuestion, type SiteReply } from '../../stores/siteBoxStore'
import { useWebUrlConfirmStore } from '../../stores/webUrlConfirmStore'
import {
  addressRisk, isSiteGate, linkRisk, siteGateText, siteNamedBy, sitePageText,
  type AddressRisk, type ConnectedSite, type SiteAnswer, type SiteGate, type SiteLink, type SitePage,
} from './sitebox'

export const SITE_TOOL_DEFS: MCPToolDefinition[] = [
  {
    name: 'site_open',
    description:
      'Read a page that needs the user\'s own sign-in, in the security box: a window of LU where the user signs in themselves. '
      + 'Use it only for a site the user wants read as them, when web_fetch gets a sign-in page instead. The user is asked before a site is connected. '
      + 'Returns the page text with numbered links [L1], [L2]. Reading only: you cannot type, press a button or send a form, and you never see a password. '
      + 'If the page that comes back asks for a sign-in, call it again with sign_in true.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full https:// address on the site' },
        sign_in: { type: 'boolean', description: 'True when the page asks for a sign-in: the user is asked to sign in themselves in the window, then the page is read' },
      },
      required: ['url'],
    },
    category: 'web',
    source: 'builtin',
  },
  {
    name: 'site_read',
    description: 'Read the page that is open in the security box again, from where it is scrolled to.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    category: 'web',
    source: 'builtin',
  },
  {
    name: 'site_scroll',
    description: 'Scroll the security box one screen down (or up) and return the text from there.',
    inputSchema: {
      type: 'object',
      properties: { direction: { type: 'string', enum: ['down', 'up'], description: 'Default: down' } },
      required: [],
    },
    category: 'web',
    source: 'builtin',
  },
  {
    name: 'site_follow_link',
    description: 'Follow a link of the last security box page by its number, e.g. "L3". Only links that stay on the connected site; buttons and forms are not pressed.',
    inputSchema: {
      type: 'object',
      properties: { link: { type: 'string', description: 'The link number from the page, e.g. L3' } },
      required: ['link'],
    },
    category: 'web',
    source: 'builtin',
  },
]

/** What `sitebox_lookup` answers. */
interface Lookup {
  available: boolean
  refusal?: string
  host?: string
  site?: string | null
  once?: boolean
}

const NOT_IN_A_CHAT =
  'Error: The security box reads a site only in a chat where the user sees its cards and can say no. It does not run from a voice session, a workflow step or a sub-agent. Nothing was opened.'
const NO_PAGE = 'Error: The security box has no page open for this conversation. Call site_open with the address first.'
const STOPPED = 'Cancelled: the run was stopped while the security box waited for the user.'
const SIGN_IN_AT_THE_COMPUTER = 'The user can sign in at the computer: /securitybox opens the list of connected sites.'

const errText = (e: unknown): string => `Error: ${e instanceof Error ? e.message : String(e)}`
const newId = (kind: string): string => `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
/** An address as a card shows it: a model's own string, cut where it runs long. */
const clip = (url: string): string => (url.length > 300 ? `${url.slice(0, 300)}…` : url)

/** The sites the person allowed in a chat, by naming them or on a card.
 *  Kept in memory: after a new start of LU a chat is asked again. */
const allowed = new Map<string, Set<string>>()

/** The page a chat read last: its site, the number of that reading and its links. */
const lastPage = new Map<string, { site: string; read?: number; links: SiteLink[] }>()

function isAllowed(convId: string, site: string): boolean {
  return allowed.get(convId)?.has(site) === true
}

function allow(convId: string, site: string): void {
  const sites = allowed.get(convId) ?? new Set<string>()
  sites.add(site)
  allowed.set(convId, sites)
}

/** Forget what every chat was allowed and read. For a new start, and for tests. */
export function clearSiteChats(): void {
  allowed.clear()
  lastPage.clear()
}

/** The chat a call belongs to, on a surface that draws the box's cards under
 *  the call. Null where there is none: the call is refused before anything
 *  is asked of Rust. */
function chatOf(run: AgentRunContext | undefined): { convId: string; run: AgentRunContext } | null {
  return run?.conversationId && run.settingsCard === true ? { convId: run.conversationId, run } : null
}

/** A card can be answered where the person sits at this computer. */
function cardsHere(convId: string): boolean {
  return !isPhoneTurn(convId)
}

/** The person's own messages in a chat. The chat store is loaded when a tool
 *  runs, not with this module: the tool catalog imports this file. */
async function userTexts(convId: string): Promise<string[]> {
  try {
    const { useChatStore } = await import('../../stores/chatStore')
    const conv = useChatStore.getState().conversations.find((c) => c.id === convId)
    const out: string[] = []
    for (const m of conv?.messages ?? []) {
      if (m.role !== 'user') continue
      out.push(m.content)
      if (m.displayContent) out.push(m.displayContent)
    }
    return out
  } catch {
    return []
  }
}

function ask(question: SiteQuestion, run: AgentRunContext, stop?: AbortSignal): Promise<SiteReply> {
  return useSiteBoxStore.getState().ask(
    { ...question, id: newId('site-box'), toolCallId: run.toolCallId, conversationId: run.conversationId },
    stop,
  )
}

/** The card in front of an address or a link that looks like it does
 *  something. Null means go on; a string is the tool's answer. */
async function riskCard(risk: AddressRisk, url: string, tool: string, run: AgentRunContext, convId: string, stop?: AbortSignal): Promise<string | null> {
  if (!cardsHere(convId)) return `Error: ${url} was not opened: ${risk.model}, and the user is not at the computer to say yes.`
  const ok = await useWebUrlConfirmStore.getState().ask(
    { id: newId('site-url'), toolCallId: run.toolCallId, conversationId: convId, tool, url, reason: risk.card },
    stop,
  )
  return ok ? null : `Error: The user did not allow opening ${url}.`
}

function gateAdvice(gate: SiteGate): string {
  return gate.gate === 'password'
    ? 'Call site_open with the address again: the user is then asked to sign in.'
    : `Call site_open with an address on ${gate.site} to go back there.`
}

/** A page for a model, remembered as the page this chat read last. A page of
 *  a site the chat was not allowed is not handed over: two chats can share
 *  the window, and another one may have moved it. */
function pageFor(convId: string, page: SitePage): string {
  if (!isAllowed(convId, page.site)) return NO_PAGE
  lastPage.set(convId, { site: page.site, read: page.read, links: page.links ?? [] })
  return sitePageText(page)
}

function answerFor(convId: string, answer: SiteAnswer): string {
  if (!isSiteGate(answer)) return pageFor(convId, answer)
  lastPage.delete(convId)
  return `Error: ${siteGateText(answer)} ${gateAdvice(answer)}`
}

/**
 * Read a page, and where it asks for a sign-in, hand the window to the
 * person and wait for them. `first` is the call the tool makes; `again` is
 * what reads once the person says they are signed in.
 */
async function readThroughSignIn(o: {
  site: string
  convId: string
  run: AgentRunContext
  stop?: AbortSignal
  first: () => Promise<SiteAnswer>
  again: () => Promise<SiteAnswer>
  /**
   * The window goes to the person before anything is read, on the page
   * `url`. `fresh`: they connected the site on a card a moment ago, and the
   * window opens for them without a second question. `asked`: a model says
   * the page asks for a sign-in, and a card asks them first.
   */
  handOver?: { why: 'fresh' | 'asked'; url: string }
}): Promise<string> {
  const { site, convId, run, stop } = o
  const box = useSiteBoxStore.getState()
  let why: SignInWhy
  let where: string | undefined
  const before = await box.refresh()
  if (before?.window?.signingIn) {
    // The window is with the person already: from the list, or from a run
    // that was stopped while they signed in.
    if (before.window.site !== site) {
      return 'Error: The user is signing in to another site in the security box, and nothing is read while they do. Try again when they are done.'
    }
    if (!cardsHere(convId)) return `Error: The user is signing in to ${site} in the security box, and nothing is read while they do.`
    why = 'yours'
  } else if (o.handOver) {
    if (!cardsHere(convId)) return `Error: Nothing was opened. ${SIGN_IN_AT_THE_COMPUTER}`
    why = o.handOver.why
    if (why === 'asked') {
      const go = await ask({ kind: 'signin', host: site, why }, run, stop)
      if (go === 'aborted') return STOPPED
      if (go !== 'yes') return `Error: The user chose not to sign in to ${site} now. Do not ask for it again unless the user brings it up.`
    }
    try {
      await backendCall('sitebox_signin', { host: site, url: o.handOver.url })
    } catch (e) {
      return errText(e)
    }
    void box.refresh()
  } else {
    let answer: SiteAnswer
    try {
      answer = await o.first()
    } catch (e) {
      return errText(e)
    }
    if (!isSiteGate(answer)) {
      void box.refresh()
      return pageFor(convId, answer)
    }
    lastPage.delete(convId)
    if (!cardsHere(convId)) {
      void box.refresh()
      return `Error: ${siteGateText(answer)} ${SIGN_IN_AT_THE_COMPUTER}`
    }
    why = answer.gate
    where = answer.gate === 'left' ? answer.host : undefined
    const go = await ask({ kind: 'signin', host: site, why, where }, run, stop)
    if (go === 'aborted') return STOPPED
    if (go !== 'yes') {
      void box.refresh()
      return `Error: ${siteGateText(answer)} The user chose not to sign in now. Do not ask for it again unless the user brings it up.`
    }
    try {
      await backendCall('sitebox_signin', { host: site })
    } catch (e) {
      return errText(e)
    }
    void box.refresh()
  }
  const reply = await ask({ kind: 'signing', host: site, why, where }, run, stop)
  // A stopped run leaves the window with the person: they may be in the
  // middle of it. The next call finds it theirs and waits again.
  if (reply === 'aborted') return STOPPED
  if (reply !== 'done') {
    await backendCall('sitebox_close').catch(() => {})
    void box.refresh()
    return `Error: The user did not sign in to ${site}. The window was closed and nothing was read.`
  }
  let answer: SiteAnswer
  try {
    await backendCall('sitebox_signin_done')
    answer = await o.again()
  } catch (e) {
    void box.refresh()
    return errText(e)
  }
  void box.refresh()
  if (!isSiteGate(answer)) return pageFor(convId, answer)
  lastPage.delete(convId)
  const next = answer.gate === 'left'
    ? `If the user wants ${answer.host || 'that site'} read, call site_open with an address there: they are asked to connect it.`
    : 'Tell the user that; do not open it again on your own.'
  return `Error: ${siteGateText(answer)} The user said they are done signing in. ${next}`
}

/** The window a chat may work on: open, on a site the chat was allowed, and
 *  not in the person's hands. A string is the tool's answer. */
async function windowFor(given: AgentRunContext | undefined): Promise<{ site: string; convId: string; run: AgentRunContext } | string> {
  const here = chatOf(given)
  if (!here) return NOT_IN_A_CHAT
  const { convId, run } = here
  const box = useSiteBoxStore.getState()
  const list = await box.refresh()
  if (!list) return `Error: ${useSiteBoxStore.getState().error ?? 'The security box did not answer.'}`
  const w = list.window
  if (!w || !isAllowed(convId, w.site)) return NO_PAGE
  if (w.signingIn) {
    return `Error: The user is signing in to ${w.site} in the security box, and nothing is read while they do. Call site_open with the address you need: it waits for them.`
  }
  return { site: w.site, convId, run }
}

export const SITE_EXECUTORS: Record<string, (args: ToolArgs, run?: AgentRunContext, signal?: AbortSignal) => Promise<string>> = {
  site_open: async (args, given, signal) => {
    const url = typeof args.url === 'string' ? args.url.trim() : ''
    if (!url) return 'Error: site_open needs a url.'
    const here = chatOf(given)
    if (!here) return NOT_IN_A_CHAT
    const { convId, run } = here
    const stop = signal ?? run.abortSignal
    let look: Lookup
    try {
      look = await backendCall<Lookup>('sitebox_lookup', { url })
    } catch (e) {
      return errText(e)
    }
    if (look.refusal || !look.host) return `Error: ${look.refusal ?? 'This address cannot be opened in the security box.'}`
    const texts = await userTexts(convId)
    let site = look.site ?? null
    let fresh = false
    if (!site) {
      if (!cardsHere(convId)) {
        return `Error: ${look.host} is not connected in the security box. Only the user can connect a site, at the computer: /securitybox opens the list.`
      }
      const reply = await ask({ kind: 'connect', host: look.host, url: clip(url) }, run, stop)
      if (reply === 'aborted') return STOPPED
      if (reply !== 'once' && reply !== 'always') {
        return `Error: The user did not connect ${look.host} to the security box. Do not ask for it again unless the user brings it up.`
      }
      try {
        site = reply === 'always'
          ? (await backendCall<ConnectedSite>('sitebox_add', { host: look.host })).host
          : (await backendCall<{ host: string }>('sitebox_allow_once', { host: look.host })).host
      } catch (e) {
        return errText(e)
      }
      fresh = true
    } else if (!isAllowed(convId, site) && !siteNamedBy(texts, site)) {
      if (!cardsHere(convId)) {
        return `Error: ${site} is connected in the security box, but the user has not named it in this conversation, so it was not read. Ask the user whether they want it read.`
      }
      const reply = await ask({ kind: 'use', host: site, url: clip(url) }, run, stop)
      if (reply === 'aborted') return STOPPED
      if (reply !== 'yes') return `Error: The user did not allow reading ${site} in this conversation.`
    }
    allow(convId, site)
    // An address the person wrote is theirs to open. One a model put
    // together is looked at first.
    const typed = normalizeUrl(url)
    const wrote = typed !== null && texts.some((t) => urlsInText(t).includes(typed))
    const risk = wrote ? null : addressRisk(url, site)
    if (risk) {
      const refused = await riskCard(risk, clip(url), 'site_open', run, convId, stop)
      if (refused) return refused
    }
    const open = () => backendCall<SiteAnswer>('sitebox_open', { url })
    // A model that writes its arguments as text hands over "true".
    const asked = args.sign_in === true || args.sign_in === 'true'
    const handOver = fresh ? { why: 'fresh' as const, url } : asked ? { why: 'asked' as const, url } : undefined
    return readThroughSignIn({ site, convId, run, stop, handOver, first: open, again: open })
  },

  site_read: async (_args, run) => {
    const w = await windowFor(run)
    if (typeof w === 'string') return w
    try {
      return answerFor(w.convId, await backendCall<SiteAnswer>('sitebox_read'))
    } catch (e) {
      return errText(e)
    }
  },

  site_scroll: async (args, run) => {
    const w = await windowFor(run)
    if (typeof w === 'string') return w
    try {
      return answerFor(w.convId, await backendCall<SiteAnswer>('sitebox_scroll', { direction: args.direction === 'up' ? 'up' : 'down' }))
    } catch (e) {
      return errText(e)
    }
  },

  site_follow_link: async (args, run, signal) => {
    const given = (typeof args.link === 'string' ? args.link : String(args.link ?? '')).trim()
    const n = /^l?(\d+)$/i.exec(given)
    if (!n) return 'Error: site_follow_link needs a link number like L3.'
    const ref = `L${Number(n[1])}`
    const w = await windowFor(run)
    if (typeof w === 'string') return w
    const stop = signal ?? w.run.abortSignal
    const page = lastPage.get(w.convId)
    const link = page && page.site === w.site ? page.links.find((l) => l.ref === ref) : undefined
    if (!page || !link) return `Error: ${ref} is not on the page this conversation read last. Read it again with site_read.`
    if (!link.onSite) {
      return `Error: ${ref} leaves ${w.site}. The security box reads the connected site only; a public page opens with web_fetch.`
    }
    const risk = linkRisk(link, w.site)
    if (risk) {
      const refused = await riskCard(risk, link.href, 'site_follow_link', w.run, w.convId, stop)
      if (refused) return refused
    }
    return readThroughSignIn({
      site: w.site,
      convId: w.convId,
      run: w.run,
      stop,
      first: () => backendCall<SiteAnswer>('sitebox_follow', { link: ref, read: page.read }),
      again: () => backendCall<SiteAnswer>('sitebox_read'),
    })
  },
}
