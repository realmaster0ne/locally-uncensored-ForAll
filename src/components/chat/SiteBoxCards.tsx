// The security box's questions under a tool call (fork addition): connect a
// site, read a connected site in this chat, and the two steps of signing in.
// Drawn from the request the tool made (stores/siteBoxStore.ts), never from
// text a model wrote. Only a click answers one.

import { Check, KeyRound, ShieldCheck, X } from 'lucide-react'
import { useSiteBoxStore, type SiteAsk, type SiteReply } from '../../stores/siteBoxStore'

const box = 'mt-1 mb-1.5 max-w-xl rounded-lg border border-gray-200 dark:border-white/[0.1] bg-gray-50 dark:bg-white/[0.03]'
const btnYes = 'flex items-center gap-1 px-2.5 py-1 rounded t-micro font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 dark:border-emerald-500/25 transition-colors'
const btnNo = 'flex items-center gap-1 px-2.5 py-1 rounded t-micro font-medium text-gray-700 dark:text-gray-300 bg-gray-500/10 hover:bg-gray-500/15 border border-gray-500/20 transition-colors'

/** What every card of the box says about where a page's text goes. */
export const SITE_BOX_CAUTION = 'What it reads goes to the model, and with a cloud model to its provider. Leave banking and email out.'

interface Choice {
  reply: SiteReply
  label: string
  /** The tooltip: what the choice does. */
  title?: string
  yes?: boolean
}

/** What one card says: its heading, its lines and its buttons. Kept apart
 *  from the drawing so that the words can be tested without a renderer. */
export function siteAskText(req: SiteAsk): { heading: string; url?: string; lines: string[]; choices: Choice[] } {
  const host = req.host
  switch (req.kind) {
    case 'connect':
      return {
        heading: `Security box: connect ${host}?`,
        url: req.url,
        lines: [
          `A model asks to read this page signed in as you. You sign in yourself, in a window of LU that opens next. The model never sees or types your password, and it cannot press a button or send a form there: it reads pages of ${host} and nothing else.`,
          SITE_BOX_CAUTION,
        ],
        choices: [
          { reply: 'once', label: 'Once', title: `Until its window closes. The sign-in is deleted then.`, yes: true },
          { reply: 'always', label: 'Always', title: `Keeps ${host} on your list of connected sites, with its sign-in, until you remove it.`, yes: true },
          { reply: 'no', label: 'No' },
        ],
      }
    case 'use':
      return {
        heading: `Security box: read ${host} in this chat?`,
        url: req.url,
        lines: [
          `${host} is connected, but you have not named it in this chat. A model asks to read this page signed in as you.`,
          SITE_BOX_CAUTION,
        ],
        choices: [
          { reply: 'yes', label: 'Allow', title: `For this chat, until LU is closed.`, yes: true },
          { reply: 'no', label: 'No' },
        ],
      }
    case 'signin':
      return {
        heading: `Sign in to ${host}?`,
        lines: [
          req.why === 'left'
            ? `${host} sent the window on to ${req.where || 'another site'}, so nothing was read. That is often where a site signs you in.`
            : req.why === 'asked'
              ? `A model says that ${host} asks for a sign-in before the page can be read.`
              : `The page of ${host} asks for a sign-in, so nothing of it was read.`,
          'Open the window and sign in yourself. No model reads the window while you do, and none sees what you type.',
        ],
        choices: [
          { reply: 'yes', label: 'Open the window', yes: true },
          { reply: 'no', label: 'Not now' },
        ],
      }
    case 'signing':
      return {
        heading: `Sign in to ${host} in the window`,
        lines: [
          req.why === 'yours'
            ? 'The window of the security box is with you.'
            : req.why === 'fresh'
              ? `The window of the security box is open for you. Sign in to ${host} there if it asks you to.`
              : 'The window of the security box is open for you.',
          `No model reads it while you sign in, and none sees what you type. Press the button when you see the page you wanted read${req.why === 'left' ? `: a model reads the window only when it is back on ${host}` : ''}.`,
        ],
        choices: [
          { reply: 'done', label: 'I\'m signed in', yes: true },
          { reply: 'no', label: 'Cancel', title: 'Closes the window. Nothing is read.' },
        ],
      }
  }
}

export function SiteBoxAsk({ req }: { req: SiteAsk }) {
  const answer = useSiteBoxStore((s) => s.answer)
  const text = siteAskText(req)
  const Icon = req.kind === 'signin' || req.kind === 'signing' ? KeyRound : ShieldCheck
  return (
    <div role="group" aria-label="Security box" data-testid="site-box-ask" data-kind={req.kind} className={`${box} px-3 py-2.5`}>
      <div className="flex items-center gap-1.5">
        <Icon size={13} className="shrink-0 text-gray-500 dark:text-gray-400" />
        <p className="t-body font-medium text-gray-900 dark:text-gray-100" data-testid="site-box-ask-heading">{text.heading}</p>
      </div>
      {text.url && <p className="mt-1 t-body break-all text-gray-900 dark:text-gray-100" data-testid="site-box-ask-url">{text.url}</p>}
      {text.lines.map((line) => (
        <p key={line} className="mt-0.5 t-micro text-gray-600 dark:text-gray-400">{line}</p>
      ))}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {text.choices.map((c) => (
          <button
            key={c.reply}
            type="button"
            data-testid={`site-box-${c.reply}`}
            title={c.title}
            className={c.yes ? btnYes : btnNo}
            onClick={(e) => { e.stopPropagation(); answer(req.id, c.reply) }}
          >
            {c.yes ? <Check size={10} /> : <X size={10} />} {c.label}
          </button>
        ))}
      </div>
    </div>
  )
}
