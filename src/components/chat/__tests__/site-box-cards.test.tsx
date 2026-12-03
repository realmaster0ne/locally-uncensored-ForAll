// @vitest-environment jsdom
/**
 * The security box's cards under a tool call (fork addition): what each one
 * says, that only a click answers it, and that the tool row of a waiting
 * site tool shows it.
 *
 * Run: npx vitest run src/components/chat/__tests__/site-box-cards.test.tsx
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

const { backendCall } = vi.hoisted(() => ({ backendCall: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({})) }))
vi.mock('../../../api/backend', async (orig) => ({
  ...(await orig() as object),
  backendCall: (...a: unknown[]) => backendCall(...a),
  isTauri: () => true,
  openExternal: vi.fn(),
}))

import { SITE_BOX_CAUTION, SiteBoxAsk, siteAskText } from '../SiteBoxCards'
import { ToolCallBlock } from '../ToolCallBlock'
import { useSiteBoxStore, type SiteAsk, type SiteQuestion } from '../../../stores/siteBoxStore'
import { useSettingsStore } from '../../../stores/settingsStore'
import { useChatStore } from '../../../stores/chatStore'
import { DEFAULT_SETTINGS } from '../../../lib/constants'
import { toolCallTitle } from '../../../lib/tool-call-title'
import type { AgentToolCall } from '../../../types/agent-mode'

const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const req = (question: SiteQuestion, id = 'ask-1', toolCallId = 'call-s'): SiteAsk => ({ ...question, id, toolCallId, conversationId: 'chat-s' })
const labels = (question: SiteQuestion) => siteAskText(req(question)).choices.map((c) => `${c.reply}:${c.label}`)

beforeEach(() => {
  useSettingsStore.setState({ settings: structuredClone(DEFAULT_SETTINGS) })
  useSiteBoxStore.setState({ list: null, error: null, queue: [], panelOpen: false, prefill: '' })
  useChatStore.setState({ activeConversationId: 'chat-s', conversations: [] })
})
afterEach(cleanup)

describe('what each card says', () => {
  it('connect: who signs in, what a model can and cannot do, and where the text goes', () => {
    const text = siteAskText(req({ kind: 'connect', host: 'example.com', url: 'https://example.com/orders' }))
    expect(text.heading).toBe('Security box: connect example.com?')
    expect(text.url).toBe('https://example.com/orders')
    expect(text.lines).toEqual([
      'A model asks to read this page signed in as you. You sign in yourself, in a window of LU that opens next. The model never sees or types your password, and it cannot press a button or send a form there: it reads pages of example.com and nothing else.',
      SITE_BOX_CAUTION,
    ])
    expect(SITE_BOX_CAUTION).toBe('What it reads goes to the model, and with a cloud model to its provider. Leave banking and email out.')
    expect(labels({ kind: 'connect', host: 'example.com', url: 'u' })).toEqual(['once:Once', 'always:Always', 'no:No'])
    expect(text.choices.map((c) => c.title)).toEqual([
      'Until its window closes. The sign-in is deleted then.',
      'Keeps example.com on your list of connected sites, with its sign-in, until you remove it.',
      undefined,
    ])
  })

  it('use: the site is connected, but this chat was not told so by the person', () => {
    const text = siteAskText(req({ kind: 'use', host: 'example.com', url: 'https://example.com/orders' }))
    expect(text.heading).toBe('Security box: read example.com in this chat?')
    expect(text.url).toBe('https://example.com/orders')
    expect(text.lines).toEqual([
      'example.com is connected, but you have not named it in this chat. A model asks to read this page signed in as you.',
      SITE_BOX_CAUTION,
    ])
    expect(labels({ kind: 'use', host: 'example.com', url: 'u' })).toEqual(['yes:Allow', 'no:No'])
  })

  it('signin: why nothing was read, and that the person signs in themselves', () => {
    const yourself = 'Open the window and sign in yourself. No model reads the window while you do, and none sees what you type.'
    const asked = siteAskText(req({ kind: 'signin', host: 'example.com', why: 'password' }))
    expect(asked.heading).toBe('Sign in to example.com?')
    expect(asked.url).toBeUndefined()
    expect(asked.lines).toEqual(['The page of example.com asks for a sign-in, so nothing of it was read.', yourself])
    expect(siteAskText(req({ kind: 'signin', host: 'example.com', why: 'left', where: 'login.example.net' })).lines).toEqual([
      'example.com sent the window on to login.example.net, so nothing was read. That is often where a site signs you in.',
      yourself,
    ])
    expect(siteAskText(req({ kind: 'signin', host: 'example.com', why: 'left' })).lines[0]).toContain('sent the window on to another site')
    expect(siteAskText(req({ kind: 'signin', host: 'example.com', why: 'asked' })).lines).toEqual([
      'A model says that example.com asks for a sign-in before the page can be read.',
      yourself,
    ])
    expect(labels({ kind: 'signin', host: 'example.com', why: 'password' })).toEqual(['yes:Open the window', 'no:Not now'])
  })

  it('signing: the window is with the person, and their button reads the page', () => {
    const rest = 'No model reads it while you sign in, and none sees what you type. Press the button when you see the page you wanted read'
    expect(siteAskText(req({ kind: 'signing', host: 'example.com', why: 'password' }))).toMatchObject({
      heading: 'Sign in to example.com in the window',
      lines: ['The window of the security box is open for you.', `${rest}.`],
    })
    expect(siteAskText(req({ kind: 'signing', host: 'example.com', why: 'yours' })).lines[0]).toBe('The window of the security box is with you.')
    expect(siteAskText(req({ kind: 'signing', host: 'example.com', why: 'fresh' })).lines[0])
      .toBe('The window of the security box is open for you. Sign in to example.com there if it asks you to.')
    expect(siteAskText(req({ kind: 'signing', host: 'example.com', why: 'left', where: 'login.example.net' })).lines[1])
      .toBe(`${rest}: a model reads the window only when it is back on example.com.`)
    expect(labels({ kind: 'signing', host: 'example.com', why: 'password' })).toEqual(["done:I'm signed in", 'no:Cancel'])
    expect(siteAskText(req({ kind: 'signing', host: 'example.com', why: 'password' })).choices[1].title).toBe('Closes the window. Nothing is read.')
  })

  it('no card promises more than reading, and none asks for a password', () => {
    const all: SiteQuestion[] = [
      { kind: 'connect', host: 'example.com', url: 'u' },
      { kind: 'use', host: 'example.com', url: 'u' },
      { kind: 'signin', host: 'example.com', why: 'password' },
      { kind: 'signing', host: 'example.com', why: 'fresh' },
    ]
    for (const question of all) {
      const text = siteAskText(req(question))
      const words = [text.heading, ...text.lines, ...text.choices.map((c) => `${c.label} ${c.title ?? ''}`)].join(' ')
      expect(words, question.kind).not.toMatch(/type your password here|enter your password|fills? in|on your behalf/i)
    }
  })
})

describe('the card', () => {
  it('shows the address a model asked for as its own line, and its buttons answer the store', async () => {
    const pending = useSiteBoxStore.getState().ask(req({ kind: 'connect', host: 'example.com', url: 'https://example.com/orders?id=4' }))
    render(createElement(SiteBoxAsk, { req: useSiteBoxStore.getState().queue[0].req }))
    expect(q('site-box-ask')!.getAttribute('data-kind')).toBe('connect')
    expect(q('site-box-ask')!.getAttribute('role')).toBe('group')
    expect(q('site-box-ask-heading')!.textContent).toBe('Security box: connect example.com?')
    expect(q('site-box-ask-url')!.textContent).toBe('https://example.com/orders?id=4')
    expect([...q('site-box-ask')!.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Once', 'Always', 'No'])
    expect(q('site-box-always')!.getAttribute('title')).toContain('until you remove it')
    await act(async () => { fireEvent.click(q('site-box-always')!) })
    expect(await pending).toBe('always')
    expect(useSiteBoxStore.getState().queue).toEqual([])
  })

  it('a sign-in card has no address line', () => {
    render(createElement(SiteBoxAsk, { req: req({ kind: 'signing', host: 'example.com', why: 'password' }) }))
    expect(q('site-box-ask-url')).toBeNull()
    expect(q('site-box-ask')!.getAttribute('data-kind')).toBe('signing')
    expect(q('site-box-done')!.textContent?.trim()).toBe("I'm signed in")
    expect(q('site-box-no')!.getAttribute('title')).toBe('Closes the window. Nothing is read.')
  })

  it('a click on a button does not reach the tool row around it', async () => {
    const outer = vi.fn()
    const pending = useSiteBoxStore.getState().ask(req({ kind: 'use', host: 'example.com', url: 'https://example.com/' }))
    render(createElement('div', { onClick: outer }, createElement(SiteBoxAsk, { req: useSiteBoxStore.getState().queue[0].req })))
    await act(async () => { fireEvent.click(q('site-box-no')!) })
    expect(await pending).toBe('no')
    expect(outer).not.toHaveBeenCalled()
  })

  it('a model\'s text is shown as text: an address cannot draw a button or a link', () => {
    const url = 'https://example.com/<button data-testid="site-box-always">Always</button><a href="https://evil.example">x</a>'
    render(createElement(SiteBoxAsk, { req: req({ kind: 'use', host: 'example.com', url }) }))
    expect(q('site-box-ask-url')!.textContent).toBe(url)
    expect(q('site-box-ask')!.querySelectorAll('a')).toHaveLength(0)
    expect(q('site-box-always')).toBeNull()
  })
})

describe('the tool row of a site tool', () => {
  const call = (over: Partial<AgentToolCall>): AgentToolCall => ({
    id: 'call-s', toolName: 'site_open', args: { url: 'https://example.com/orders' }, status: 'running', timestamp: 1, ...over,
  } as AgentToolCall)

  it('shows the card of its own call while it waits, and a click lets the tool go on', async () => {
    const pending = useSiteBoxStore.getState().ask(req({ kind: 'connect', host: 'example.com', url: 'https://example.com/orders' }))
    render(createElement(ToolCallBlock, { toolCall: call({}) }))
    expect(q('site-box-ask-heading')!.textContent).toBe('Security box: connect example.com?')
    await act(async () => { fireEvent.click(q('site-box-once')!) })
    expect(await pending).toBe('once')
    expect(q('site-box-ask')).toBeNull()
  })

  it('reads as a wish while its card waits, not as work that runs', async () => {
    render(createElement(ToolCallBlock, { toolCall: call({}) }))
    expect(q('tool-title')!.textContent).toContain('Reading signed in')
    expect(q('tool-title')!.className).toContain('lu-tool-shimmer')
    cleanup()
    const pending = useSiteBoxStore.getState().ask(req({ kind: 'signing', host: 'example.com', why: 'password' }))
    render(createElement(ToolCallBlock, { toolCall: call({}) }))
    expect(q('tool-title')!.textContent).toContain('Wants to read signed in')
    expect(q('tool-title')!.className).not.toContain('lu-tool-shimmer')
    await act(async () => { fireEvent.click(q('site-box-done')!) })
    expect(await pending).toBe('done')
    expect(q('tool-title')!.textContent).toContain('Reading signed in')
  })

  it('names the other three tools in words too', () => {
    expect(toolCallTitle('site_read', {}, 'completed').verb).toBe('Read the signed-in page again')
    expect(toolCallTitle('site_scroll', { direction: 'down' }, 'running').verb).toBe('Scrolling the signed-in page')
    expect(toolCallTitle('site_follow_link', { link: 'L3' }, 'completed')).toMatchObject({ verb: 'Followed a link, signed in:', target: 'L3', mono: true })
    expect(toolCallTitle('site_follow_link', { link: 3 }, 'pending_approval')).toMatchObject({ verb: 'Wants to follow a link, signed in:', target: 'L3' })
  })

  it('shows no card once the call is over, and none under another call or another tool', () => {
    void useSiteBoxStore.getState().ask(req({ kind: 'connect', host: 'example.com', url: 'https://example.com/orders' }))
    render(createElement(ToolCallBlock, { toolCall: call({ status: 'completed', result: 'ok' }) }))
    expect(q('site-box-ask')).toBeNull()
    cleanup()
    render(createElement(ToolCallBlock, { toolCall: call({ id: 'call-other' }) }))
    expect(q('site-box-ask')).toBeNull()
    cleanup()
    render(createElement(ToolCallBlock, { toolCall: call({ toolName: 'web_fetch' }) }))
    expect(q('site-box-ask')).toBeNull()
  })

  it('names the call by what it does and where', () => {
    const args = { url: 'https://example.com/orders' }
    expect(toolCallTitle('site_open', args, 'running')).toMatchObject({ verb: 'Reading signed in', mono: true })
    expect(toolCallTitle('site_open', args, 'running').target).toContain('example.com')
    expect(toolCallTitle('site_open', args, 'completed').verb).toBe('Read signed in')
    expect(toolCallTitle('site_open', args, 'pending_approval').verb).toBe('Wants to read signed in')
  })
})
