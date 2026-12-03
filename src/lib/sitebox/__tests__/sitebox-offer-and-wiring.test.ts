/**
 * The security box in the rest of the app (fork addition): which turn is
 * offered its tools, that they exist only where the box does, how long a
 * call may wait, that its folder is off limits to every other tool, the
 * `/securitybox` command, and that the pieces are wired where they belong.
 *
 * Run: npx vitest run src/lib/sitebox/__tests__/sitebox-offer-and-wiring.test.ts
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const { here } = vi.hoisted(() => ({ here: { box: false } }))
vi.mock('../sitebox', async (orig) => ({
  ...(await orig() as object),
  siteBoxExistsHere: () => here.box,
}))

import { SITE_TOOL_NAMES, setSiteBoxState } from '../sitebox'
import { SITE_TOOL_DEFS } from '../site-tools'
import { gateCreateTools, selectRelevantTools, selectRelevantToolsAsync, SMALL_MODEL_MAX_TOOLS } from '../../tool-selection'
import { NO_PRACTICAL_CAP_MS, toolCallCapMs } from '../../tool-timeout'
import { secretAccessOf, secretPathReason } from '../../secret-paths'
import { AGENT_COMMANDS, commandInScope, matchAgentCommands, parseAgentCommand } from '../../agent-commands'
import { MOBILE_SLASH_COMMANDS } from '../../mobile-tools'
import { sectionsFor, type SettingsSectionFlags } from '../../../components/settings/settings-nav'
import { ToolRegistry } from '../../../api/mcp/tool-registry'
import { deriveSideEffectKey } from '../../../api/agents/side-effect-key'
import { clearEmbeddingCache } from '../../../api/agents/embedding-router'
import { APPROVE_ALL, executeParallel } from '../../../api/agents/tool-executor'
import { registerBuiltinTools } from '../../../api/mcp/builtin-tools'
import { DEFAULT_PERMISSIONS, type MCPToolDefinition, type PermissionMap } from '../../../api/mcp/types'

const ROOT = resolve(__dirname, '..', '..', '..', '..')
const src = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8')

const T = (name: string, category: MCPToolDefinition['category']): MCPToolDefinition => ({
  name, description: name, inputSchema: { type: 'object', properties: {}, required: [] }, category, source: 'builtin',
})

/** A catalog like the app's, in its order: the box's tools are registered last. */
const BASE: MCPToolDefinition[] = [
  T('web_search', 'web'), T('web_research', 'web'), T('web_fetch', 'web'),
  T('file_read', 'filesystem'), T('file_write', 'filesystem'), T('file_edit', 'filesystem'),
  T('file_list', 'filesystem'), T('file_search', 'filesystem'),
  T('shell_execute', 'terminal'), T('code_execute', 'terminal'),
  T('system_info', 'system'), T('todo_write', 'system'),
  T('image_generate', 'image'), T('browser_open', 'web'),
]
const ALL: MCPToolDefinition[] = [...BASE, ...SITE_TOOL_DEFS]
const PERMS: PermissionMap = { ...DEFAULT_PERMISSIONS }
const FOUR = [...SITE_TOOL_NAMES]

const siteNames = (defs: { name: string }[]) => defs.map((t) => t.name).filter((n) => n.startsWith('site_'))
const offered = (msg: string, catalog = ALL, perms = PERMS, max?: number) => siteNames(selectRelevantTools(msg, catalog, perms, max))

afterEach(() => {
  setSiteBoxState([], false)
  here.box = false
})

describe('which turn of the agent is offered the box', () => {
  it('a turn that reads the web carries site_open, so a model that meets a sign-in page can ask', () => {
    expect(offered('fetch https://news.example.org/today and summarise it')).toEqual(['site_open'])
    expect(offered('what is the capital of France')).toEqual(['site_open'])
  })

  it('a turn about files or code carries none of them', () => {
    expect(offered('fix the failing test in auth.ts')).toEqual([])
    expect(offered('refactor src/app.ts and run the tests')).toEqual([])
  })

  it('a turn about the box or a page behind a sign-in carries all four', () => {
    expect(offered('open my security box and read the orders page')).toEqual(FOUR)
    expect(offered('read the forum, I am logged in there')).toEqual(FOUR)
  })

  it('a turn that names a connected site carries all four, by its address or by its name', () => {
    expect(offered('fix the readme of my github repo')).toEqual([])
    setSiteBoxState(['github.com'], false)
    expect(offered('fix the readme of my github repo')).toEqual(FOUR)
    expect(offered('what is on github.com/notifications')).toEqual(FOUR)
  })

  it('while the window is open every turn carries all four', () => {
    setSiteBoxState([], true)
    expect(offered('and what does the next page say?')).toEqual(FOUR)
    expect(offered('fix the failing test in auth.ts')).toEqual(FOUR)
  })

  it('the conversation\'s recent words count where the caller hands them over', () => {
    setSiteBoxState(['github.com'], false)
    expect(siteNames(selectRelevantTools('and the second one?', ALL, PERMS, undefined, 'my github notifications\nand the second one?'))).toEqual(FOUR)
    expect(siteNames(selectRelevantTools('refactor src/app.ts', ALL, PERMS, undefined, 'refactor src/app.ts'))).toEqual([])
  })

  it('a tool named verbatim is offered', () => {
    expect(offered('refactor src/app.ts, then call site_read')).toEqual(['site_read'])
  })

  it('with the web switched off there is no box', () => {
    const perms: PermissionMap = { ...PERMS, web: 'blocked' }
    expect(offered('open my security box and read the orders page', ALL, perms)).toEqual([])
    setSiteBoxState([], true)
    expect(offered('and the next page?', ALL, perms)).toEqual([])
  })

  it('a catalog without the box (another system) is never given its names', () => {
    setSiteBoxState(['github.com'], true)
    const got = selectRelevantTools('open my security box and check github', BASE, PERMS)
    expect(siteNames(got)).toEqual([])
    expect(got.every((t) => BASE.includes(t))).toBe(true)
  })

  it('under a small model\'s cap a turn about the box keeps the box, and a web turn loses only site_open', async () => {
    const cap = SMALL_MODEL_MAX_TOOLS
    expect(offered('read the forum, I am logged in there', ALL, PERMS, cap)).toEqual(FOUR)
    const web = selectRelevantTools('what is the capital of France', ALL, PERMS, cap).map((t) => t.name)
    expect(web).toHaveLength(cap)
    expect(web).not.toContain('site_open')
    expect(web).toContain('web_fetch')
    // The same on the path the agent takes.
    const asyncPick = await selectRelevantToolsAsync('read the forum, I am logged in there', ALL, PERMS, { maxTools: cap })
    expect(siteNames(asyncPick)).toEqual(FOUR)
    // An open window alone pins nothing past the cap.
    setSiteBoxState([], true)
    expect(selectRelevantTools('what is the capital of France', ALL, PERMS, cap)).toHaveLength(cap)
  })

  it('a likeness of words does not offer them: the ranking by meaning follows the same rule', async () => {
    clearEmbeddingCache()
    // An embedder that finds the box's four tools closest to every question.
    const embed = async (texts: string[]) => texts.map((t) => (/security box/i.test(t) || t === 'QUESTION' ? [1, 0] : [0, 1]))
    const pick = (msg: string) => selectRelevantToolsAsync(msg, ALL, PERMS, { embed: async (texts) => embed(texts.map((t) => (t === msg ? 'QUESTION' : t))), embeddingThreshold: 1, topN: 4 })
    // A turn about files: the ranking wants all four, the rule gives none.
    expect(siteNames(await pick('rename the files in my notes folder'))).toEqual([])
    // A turn that reads the web keeps the one that may ride along.
    expect(siteNames(await pick('look up the weather in Paris on the web'))).toEqual(['site_open'])
    // A turn about the box has all four, as without the ranking.
    expect(siteNames(await pick('read the forum, I am logged in there'))).toEqual(FOUR)
    clearEmbeddingCache()
  })
})

describe('which step of the Code tab is offered the box', () => {
  const defs = ALL.map((t) => ({ name: t.name }))

  it('a coding step carries none of them, although it has web_fetch', () => {
    const got = gateCreateTools(defs, 'fix the failing test in auth.ts')
    expect(siteNames(got)).toEqual([])
    expect(got.map((t) => t.name)).toContain('web_fetch')
  })

  it('a step about the box or a connected site carries all four', () => {
    expect(siteNames(gateCreateTools(defs, 'read my security box page and put the numbers into data.json'))).toEqual(FOUR)
    setSiteBoxState(['github.com'], false)
    expect(siteNames(gateCreateTools(defs, 'look at the open issues on github and fix the first'))).toEqual(FOUR)
  })

  it('all four while the window is open, and a tool named verbatim', () => {
    expect(siteNames(gateCreateTools(defs, 'now use site_scroll'))).toEqual(['site_scroll'])
    setSiteBoxState([], true)
    expect(siteNames(gateCreateTools(defs, 'go on'))).toEqual(FOUR)
  })

  it('the create gate reopening for the run does not bring the box along', () => {
    expect(siteNames(gateCreateTools(defs, 'fix the failing test in auth.ts', true))).toEqual([])
    expect(siteNames(gateCreateTools(defs, 'fix the failing test in auth.ts', ['image_generate']))).toEqual([])
  })

  it('a catalog without the box is filtered as before', () => {
    const base = BASE.map((t) => ({ name: t.name }))
    setSiteBoxState(['github.com'], true)
    expect(gateCreateTools(base, 'check github').map((t) => t.name)).toEqual(gateCreateTools(base, 'check gitlab').map((t) => t.name))
  })
})

describe('the tools exist only where the box does', () => {
  it('the Windows desktop app registers the four, every other system none', () => {
    here.box = false
    const without = new ToolRegistry()
    registerBuiltinTools(without)
    expect(siteNames(without.getAll())).toEqual([])

    here.box = true
    const withBox = new ToolRegistry()
    registerBuiltinTools(withBox)
    expect(siteNames(withBox.getAll())).toEqual(FOUR)
    for (const n of FOUR) expect(withBox.getToolByName(n)?.category).toBe('web')
    // Nothing else came or went with them.
    expect(withBox.getAll().length - without.getAll().length).toBe(4)
  })

  it('the connected sites are asked for once at the start, and only where the box exists', () => {
    const index = src('src', 'api', 'mcp', 'index.ts')
    expect(index).toContain('if (siteBoxExistsHere()) void useSiteBoxStore.getState().refresh()')
  })

  it('the list of connected sites is never put into a prompt', () => {
    for (const file of ['sitebox.ts', 'site-tools.ts']) {
      const code = src('src', 'lib', 'sitebox', file)
      expect(code, file).not.toMatch(/systemPrompt|system_prompt|renderToolRoster/)
    }
    expect(SITE_TOOL_DEFS.map((d) => d.description).join(' ')).not.toMatch(/github|example\.com/)
  })
})

describe('how long a call may wait', () => {
  it('the two that can stop at a card wait for the person, the two that only read do not', () => {
    expect(toolCallCapMs('site_open', { url: 'https://example.com/' }, {})).toBe(NO_PRACTICAL_CAP_MS)
    expect(toolCallCapMs('site_follow_link', { link: 'L1' }, {})).toBe(NO_PRACTICAL_CAP_MS)
    expect(toolCallCapMs('site_read', {}, {})).toBe(60_000)
    expect(toolCallCapMs('site_scroll', {}, {})).toBe(60_000)
  })
})

describe('one window, one call at a time', () => {
  it('the four share one queue, whatever their arguments', () => {
    for (const n of SITE_TOOL_NAMES) expect(deriveSideEffectKey(n, { url: 'https://example.com/', link: 'L1' }), n).toBe('sitebox')
    expect(deriveSideEffectKey('web_fetch', { url: 'https://example.com/' })).toBeUndefined()
  })

  it('two pages asked for in one turn are read one after the other, in the order written', async () => {
    const log: string[] = []
    const results = await executeParallel(
      [
        { id: 'a', toolName: 'site_open', args: { url: 'https://example.com/a' } },
        { id: 'b', toolName: 'site_open', args: { url: 'https://example.com/b' } },
        { id: 'c', toolName: 'site_read', args: {} },
        { id: 'd', toolName: 'web_fetch', args: { url: 'https://example.org/' } },
      ],
      {
        getTool: (name) => ({ name }),
        awaitApproval: APPROVE_ALL,
        execute: async (name, args) => {
          const what = `${name} ${typeof args.url === 'string' ? args.url : ''}`.trim()
          log.push(`start ${what}`)
          // The first page is the slowest: side by side it would end last.
          await new Promise((r) => setTimeout(r, what.endsWith('/a') ? 40 : 5))
          log.push(`end ${what}`)
          return 'ok'
        },
      },
    )
    expect(results.map((r) => r.status)).toEqual(['completed', 'completed', 'completed', 'completed'])
    expect(log.filter((l) => l.includes('site_'))).toEqual([
      'start site_open https://example.com/a', 'end site_open https://example.com/a',
      'start site_open https://example.com/b', 'end site_open https://example.com/b',
      'start site_read', 'end site_read',
    ])
    // A public page of the same turn does not wait behind the box.
    expect(log.indexOf('end web_fetch https://example.org/')).toBeLessThan(log.indexOf('end site_open https://example.com/a'))
  })

  it('Rust lets one call of a model at the window at a time, and never the person\'s buttons wait', () => {
    const rust = src('src-tauri', 'src', 'commands', 'sitebox.rs')
    const body = (name: string) => {
      const from = rust.indexOf(`pub async fn ${name}(`)
      expect(from, name).toBeGreaterThan(-1)
      const next = rust.indexOf('#[tauri::command]', from)
      return rust.slice(from, next === -1 ? rust.indexOf('#[cfg(test)]', from) : next)
    }
    for (const name of ['sitebox_open', 'sitebox_read', 'sitebox_scroll', 'sitebox_follow']) {
      expect(body(name), name).toContain('let _turn = TURN.lock().await;')
    }
    for (const name of ['sitebox_list', 'sitebox_add', 'sitebox_remove', 'sitebox_allow_once', 'sitebox_signin', 'sitebox_signin_done', 'sitebox_close', 'sitebox_lookup']) {
      expect(body(name), name).not.toContain('TURN')
    }
  })

  it('a page is not handed over when the person took the window while it loaded', () => {
    const rust = src('src-tauri', 'src', 'commands', 'sitebox.rs')
    const from = rust.indexOf('async fn read_page(')
    const read = rust.slice(from, rust.indexOf('\n}\n', from))
    const guards = [...read.matchAll(/not_for_a_model\(win\)/g)].map((m) => m.index!)
    // Once before the page is asked, once after it answered.
    expect(guards).toHaveLength(2)
    const asked = read.indexOf('eval(win, gate_script())')
    expect(guards[0]).toBeLessThan(asked)
    expect(guards[1]).toBeGreaterThan(asked)
    expect(guards[1]).toBeLessThan(read.indexOf('page_from(site, &raw)'))
  })
})

describe('the folder with the sign-ins', () => {
  const inside = [
    'lu-sitebox/sites.json',
    '%LOCALAPPDATA%\\app\\lu-sitebox\\data\\0a1b2c\\EBWebView\\Default\\Preferences',
    '~/AppData/Local/app/lu-sitebox',
    'C:\\x\\LU-Sitebox\\once\\9f\\History',
  ]

  it('is off limits to the file and shell tools, whatever they want there', () => {
    for (const p of inside) expect(secretPathReason(p), p).toBe('the sign-ins of the security box')
    // The cookie file in there was refused before the box existed, under its own name.
    expect(secretPathReason('lu-sitebox/data/0a1b2c/EBWebView/Default/Network/Cookies')).toBeTruthy()
    expect(secretAccessOf('file_read', { path: inside[0] })?.why).toBe('the sign-ins of the security box')
    expect(secretAccessOf('file_write', { path: inside[0], content: '{"sites":[]}' })?.why).toBe('the sign-ins of the security box')
    expect(secretAccessOf('file_list', { path: inside[2] })).toBeTruthy()
    expect(secretAccessOf('shell_execute', { command: 'type "%LOCALAPPDATA%\\app\\lu-sitebox\\sites.json"' })).toBeTruthy()
  })

  it('a file that only sounds like it passes', () => {
    for (const p of ['notes/lu-sitebox.md', 'src/lib/sitebox/sitebox.ts', 'src-tauri/src/commands/sitebox.rs', 'my-lu-sitebox-notes/a.txt']) {
      expect(secretPathReason(p), p).toBeNull()
    }
  })

  it('Rust keeps the same name, for the window and for the phone\'s tools', () => {
    expect(src('src-tauri', 'src', 'commands', 'sitebox.rs')).toContain('const FOLDER: &str = "lu-sitebox";')
    expect(src('src-tauri', 'src', 'secret_paths.rs')).toContain('if s.contains(&"lu-sitebox") { return Some("the sign-ins of the security box"); }')
  })
})

describe('/securitybox', () => {
  it('is a command of every chat, handled by the app and never sent to a model', () => {
    const cmd = AGENT_COMMANDS.find((c) => c.name === 'securitybox')!
    expect(cmd.handledLocally).toBe(true)
    expect(cmd.readOnly).toBeUndefined()
    expect(commandInScope(cmd, 'chat')).toBe(true)
    expect(commandInScope(cmd, 'agent')).toBe(true)
    expect(cmd.summary).toBe('Open the security box: websites a model may read signed in as you')
    expect(cmd.argHint).toBe('[site to connect]')
  })

  it('is parsed with and without a site, in any case', () => {
    expect(parseAgentCommand('/securitybox', 'chat')).toMatchObject({ args: '', expanded: 'securitybox' })
    expect(parseAgentCommand('/SecurityBox  github.com ', 'chat')).toMatchObject({ args: 'github.com', expanded: 'securitybox github.com' })
    expect(parseAgentCommand('/securitybox https://example.com/login', 'agent')?.args).toBe('https://example.com/login')
    expect(parseAgentCommand('open the /securitybox', 'chat')).toBeNull()
  })

  it('stands in the menu beside /security', () => {
    expect(matchAgentCommands('/sec').map((c) => c.name).sort()).toEqual(['security', 'securitybox'])
    expect(matchAgentCommands('/securityb', 'chat').map((c) => c.name)).toEqual(['securitybox'])
  })

  it('is not offered on a phone, where there is no box', () => {
    expect(MOBILE_SLASH_COMMANDS.has('securitybox')).toBe(false)
  })

  it('both chat hooks answer it before a model, a chat or a lane is needed', () => {
    const chat = src('src', 'hooks', 'useChat.ts')
    const code = src('src', 'hooks', 'useCodex.ts')
    for (const [name, hook] of [['useChat.ts', chat], ['useCodex.ts', code]] as const) {
      expect(hook, name).toContain("import { runSiteBoxCommand } from '../lib/sitebox/sitebox-command'")
      expect(hook, name).toContain("command.name === 'securitybox'")
    }
    // In the chat hook: ahead of every other command and of the agent hand-over.
    expect(chat.indexOf("cmd?.command.name === 'securitybox'")).toBeLessThan(chat.indexOf("cmd?.command.name === 'usage'"))
    // In the Code hook: before a conversation is made and before the lane is asked for.
    const at = code.indexOf("slash.command.name === 'securitybox'")
    expect(at).toBeGreaterThan(code.indexOf('const slash = parseAgentCommand(rawInstruction)'))
    expect(at).toBeLessThan(code.indexOf('// Ensure conversation exists'))
    expect(at).toBeLessThan(code.indexOf('const laneOutcome = await runInLane('))
  })
})

describe('where a person finds the box', () => {
  const flags = (siteBox: boolean, agentMode = true): SettingsSectionFlags => ({
    gpuPicker: true, builtinExpert: true, comfyui: true, agentMode, agentWorkflows: true,
    mediaTimeouts: true, chatTimeout: true, watchers: true, siteBox,
  })

  it('Settings, Agent has "Connected sites" right under the MCP servers, where the box exists', () => {
    const agent = sectionsFor('agent', flags(true))
    expect(agent[agent.indexOf('MCP Servers') + 1]).toBe('Connected sites')
    expect(sectionsFor('agent', flags(false))).not.toContain('Connected sites')
    expect(sectionsFor('agent', flags(true, false))).not.toContain('Connected sites')
    for (const tab of ['general', 'backends', 'voice-remote'] as const) expect(sectionsFor(tab, flags(true))).not.toContain('Connected sites')
  })

  it('the page draws that section on the same condition, with the list the command opens', () => {
    const page = src('src', 'components', 'settings', 'SettingsPage.tsx')
    expect(page).toContain('siteBox: siteBoxExistsHere(),')
    expect(page).toMatch(/\{FEATURE_FLAGS\.AGENT_MODE && sectionFlags\.siteBox && \(\s*<Section title="Connected sites">\s*<SiteBoxPanel testId="site-box-settings" \/>/)
  })

  it('the dialog of /securitybox is mounted once, in the shell', () => {
    const shell = src('src', 'components', 'layout', 'AppShell.tsx')
    expect(shell.match(/<SiteBoxModal \/>/g)).toHaveLength(1)
    const mounts = readdirSync(join(ROOT, 'src', 'components'), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx$/.test(f) && !f.includes('__tests__'))
      .filter((f) => src('src', 'components', f).includes('<SiteBoxModal'))
    expect(mounts.map((f) => f.replace(/\\/g, '/'))).toEqual(['layout/AppShell.tsx'])
  })
})

describe('what stays out of the box\'s reach', () => {
  it('no tool of a model calls a command that connects, removes or signs in', () => {
    const tools = src('src', 'lib', 'sitebox', 'site-tools.ts')
    const commands = [...tools.matchAll(/backendCall(?:<[^>]*>)?\('([a-z_]+)'/g)].map((m) => m[1])
    expect(new Set(commands)).toEqual(new Set([
      'sitebox_lookup', 'sitebox_add', 'sitebox_allow_once', 'sitebox_signin', 'sitebox_signin_done', 'sitebox_close',
      'sitebox_open', 'sitebox_read', 'sitebox_scroll', 'sitebox_follow',
    ]))
    expect(commands).not.toContain('sitebox_remove')
    // Connecting and the window going to the person each stand behind a card.
    for (const cmd of ['sitebox_add', 'sitebox_allow_once']) {
      expect(tools.indexOf(`'${cmd}'`), cmd).toBeGreaterThan(tools.indexOf("ask({ kind: 'connect'"))
    }
    expect(tools).toContain("if (reply !== 'once' && reply !== 'always') {")
  })

  it('a page of the box does not make its links known to the public web tools', () => {
    const provenance = src('src', 'lib', 'web-url-provenance.ts')
    const webTools = /const WEB_TOOLS = new Set\(\[([^\]]*)\]\)/.exec(provenance)![1]
    for (const n of SITE_TOOL_NAMES) expect(webTools, n).not.toContain(n)
    const tools = src('src', 'lib', 'sitebox', 'site-tools.ts')
    expect(tools).not.toContain('rememberUrls')
    expect(tools).not.toContain('guardWebUrl')
  })

  it('a surface that draws no card neither offers the four nor runs them', () => {
    // The tools refuse by the run (site-tools.test.ts); these lists keep a
    // model from being offered what would only be refused.
    expect(src('src', 'api', 'voice-session.ts')).toContain('.filter((tool) => !isSiteToolName(tool.name))')
    expect(src('src', 'lib', 'workflow-engine.ts')).toContain('!isSelfControlToolName(t.function.name) && !isSiteToolName(t.function.name))')
    const sub = src('src', 'api', 'agents', 'sub-agent.ts')
    expect(sub).toContain('.filter((t) => !isSiteToolName(t.name))')
    expect(sub).toMatch(/isSiteToolName\(name\)\s*\? Promise\.resolve\(SITE_BOX_NOT_FOR_SUB_AGENTS\)/)
    // One test of the surface for every way into the tools.
    const tools = src('src', 'lib', 'sitebox', 'site-tools.ts')
    expect(tools).toContain('return run?.conversationId && run.settingsCard === true ? { convId: run.conversationId, run } : null')
    expect(tools.match(/chatOf\(given\)/g)).toHaveLength(2)
    expect(tools).not.toMatch(/run\?\.conversationId\) return/)
  })

  it('a run nobody watches answers the box\'s cards with no', () => {
    const runner = src('src', 'lib', 'watchers', 'runner.ts')
    expect(runner).toContain("for (const w of useSiteBoxStore.getState().queue) if (w.req.conversationId === convId) useSiteBoxStore.getState().answer(w.req.id, 'no')")
    expect(runner).toContain('useSiteBoxStore.subscribe(answerAll)')
  })

  it('the twelve commands are in the desktop app only, and the window has no capability', () => {
    const lib = src('src-tauri', 'src', 'lib.rs')
    const names = [...lib.matchAll(/commands::sitebox::(sitebox_[a-z_]+)/g)].map((m) => m[1])
    expect(names.sort()).toEqual([
      'sitebox_add', 'sitebox_allow_once', 'sitebox_close', 'sitebox_follow', 'sitebox_list', 'sitebox_lookup',
      'sitebox_open', 'sitebox_read', 'sitebox_remove', 'sitebox_scroll', 'sitebox_signin', 'sitebox_signin_done',
    ])
    expect(src('src-tauri', 'src', 'commands', 'mod.rs')).toMatch(/#\[cfg\(desktop\)\]\s*pub mod sitebox;/)
    const caps = join(ROOT, 'src-tauri', 'capabilities')
    for (const f of readdirSync(caps)) expect(readFileSync(join(caps, f), 'utf8'), f).not.toContain('lu-sitebox')
  })
})
