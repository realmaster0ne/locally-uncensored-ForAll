/**
 * Craft Anything as a plugin (fork addition, lib/plugins/craft-tools.ts).
 *
 * Its server lists about thirty tools when it starts (measured on 0.6.1:
 * 28 at the level Websites, some 28,000 characters of schemas). Offered on
 * every turn, as LU offers the tools of every other MCP server, that is some
 * 7,000 tokens in front of a question that has nothing to do with them, paid
 * for on every step with a hosted model. So a turn gets them when its words
 * point at Craft Anything, and then all the server lists; past a budget, the
 * ones the words name. Its calls also wait far longer than the minute a tool
 * call gets otherwise, because a site capture or a build takes minutes.
 *
 * Run: npx vitest run src/lib/plugins/__tests__/craft-offers-its-tools-on-a-craft-turn.test.ts
 */
import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CRAFT_ACCESS_DEFAULT, CRAFT_CALL_WAIT_MAX_MS, CRAFT_CALL_WAIT_MS, CRAFT_SERVER_ID, CRAFT_TOOLS_BUDGET,
  craftAccess, craftCallWaitMs, craftSetting, craftToolSize, craftToolsFor, craftTurn, gateCraftTools,
  isCraftTool, setCraftToolNames,
} from '../craft-tools'
import { selectRelevantTools } from '../../tool-selection'
import { toolCallCapMs } from '../../tool-timeout'
import { DEFAULT_PERMISSIONS, type MCPToolDefinition } from '../../../api/mcp/types'
import { DEFAULT_SETTINGS } from '../../constants'

afterEach(() => setCraftToolNames([]))

function tool(name: string, serverId: string, descriptionLength = 20): MCPToolDefinition {
  return {
    name, description: 'd'.repeat(descriptionLength),
    inputSchema: { type: 'object', properties: {}, required: [] },
    category: 'mcp', source: 'external', serverId,
  }
}

/** The names the server lists at the start, as 0.6.1 does. */
const BASE = ['list_toolsets', 'enable_toolset', 'core_session_show', 'core_target_list', 'core_evidence_browse',
  'core_note_add', 'web_site_open', 'web_site_capture', 'web_site_close', 'project_list', 'rebuild_start']

describe('the access level', () => {
  it('a fresh profile opens websites and nothing else', () => {
    expect(CRAFT_ACCESS_DEFAULT).toBe('websites')
  })

  it('a word LU does not know is the narrowest level, never a wider one', () => {
    expect(craftAccess('everything')).toBe('everything')
    expect(craftAccess('websites')).toBe('websites')
    expect(craftAccess('none')).toBe('none')
    for (const odd of ['all', 'Everything', '', undefined, null, 3, true, {}]) expect(craftAccess(odd)).toBe('none')
  })

  it('a profile from before the plugin gets it on at the default level; only a real false is off', () => {
    expect(craftSetting({})).toEqual({ on: true, access: 'websites' })
    expect(craftSetting({ craftPluginEnabled: undefined, craftPluginAccess: null })).toEqual({ on: true, access: 'websites' })
    expect(craftSetting({ craftPluginEnabled: false, craftPluginAccess: 'everything' })).toEqual({ on: false, access: 'everything' })
    expect(craftSetting({ craftPluginEnabled: true, craftPluginAccess: 'root' })).toEqual({ on: true, access: 'none' })
  })
})

describe('which turn is about Craft Anything', () => {
  it('its name, its word for how it works, a copy of a site, or how a site works', () => {
    for (const yes of [
      'use Craft Anything on example.com',
      'use craft-anything to look at this page',
      'do a clean room study of the shop',
      'clone this website for me: https://example.com',
      'Recreate the landing page of that bakery',
      'remake the game from the screenshot',
      'how does this website work?',
      'How is that site built',
    ]) expect(craftTurn(yes), yes).toBe(true)
  })

  it('other turns are not, and git keeps its word', () => {
    for (const no of [
      'write me a poem about autumn',
      'fix the failing test in auth.ts',
      'git clone the app repo and build it',
      'clone the repo of the site',
      "clone the app's repository",
      'clone the website repo into ~/src',
      'what is a good craft beer',
    ]) expect(craftTurn(no), no).toBe(false)
  })

  it('a site that is cloned and then put in a repo is still a copy of a site', () => {
    expect(craftTurn('clone this website and put it in a repo')).toBe(true)
  })
})

describe('the tools a turn gets', () => {
  const tools = BASE.map((n) => tool(n, CRAFT_SERVER_ID))

  it('none on a turn about something else, all the server lists on a Craft Anything turn', () => {
    expect(craftToolsFor('write a unit test for the parser', tools)).toEqual([])
    expect(craftToolsFor('clone this website', tools)).toEqual(BASE)
  })

  it('past the budget the essentials stay, then the tools the words name, then what fits', () => {
    // One big toolset on top of the base, as Deep mode's native tools are.
    const big = Array.from({ length: 40 }, (_, i) => tool(`native_thing_${i}`, CRAFT_SERVER_ID, 2400))
    const named = tool('native_strings_search', CRAFT_SERVER_ID, 2400)
    const all = [...big, named, ...tools]
    expect(all.reduce((sum, t) => sum + craftToolSize(t), 0)).toBeGreaterThan(CRAFT_TOOLS_BUDGET)
    const got = craftToolsFor('use craft anything: search the strings of the program', all)
    for (const must of ['list_toolsets', 'enable_toolset', 'core_session_show', 'core_evidence_browse', 'native_strings_search']) {
      expect(got, must).toContain(must)
    }
    expect(got.length).toBeLessThan(all.length)
    const size = all.filter((t) => got.includes(t.name)).reduce((sum, t) => sum + craftToolSize(t), 0)
    expect(size).toBeLessThanOrEqual(CRAFT_TOOLS_BUDGET)
    // The server's own order is kept in what is offered.
    expect(got).toEqual(all.map((t) => t.name).filter((n) => got.includes(n)))
  })

  it('the three lists measured on 0.6.1 fit the budget together', () => {
    // Base 27,815 characters at the level Websites, its Websites toolset
    // 9,262 and its Projects toolset 30,641 (measured on the real program).
    expect(27_815 + 9_262 + 30_641).toBeLessThanOrEqual(CRAFT_TOOLS_BUDGET)
  })

  it('the agent selection: other servers keep all their tools, Craft Anything only on its turns', () => {
    const all = [...tools, tool('other_server_tool', 'srv-1')]
    const plain = selectRelevantTools('summarize the meeting notes in notes.md', all, DEFAULT_PERMISSIONS)
    expect(plain.map((t) => t.name)).toContain('other_server_tool')
    expect(plain.filter((t) => t.serverId === CRAFT_SERVER_ID)).toEqual([])
    const craft = selectRelevantTools('clone this website: https://example.com', all, DEFAULT_PERMISSIONS)
    expect(craft.filter((t) => t.serverId === CRAFT_SERVER_ID).map((t) => t.name)).toEqual(BASE)
    expect(craft.map((t) => t.name)).toContain('other_server_tool')
  })

  it('the conversation counts, not only the newest message', () => {
    const all = [...tools, tool('other_server_tool', 'srv-1')]
    const followUp = selectRelevantTools('go on', all, DEFAULT_PERMISSIONS, undefined, 'clone this website: https://example.com\ngo on')
    expect(followUp.filter((t) => t.serverId === CRAFT_SERVER_ID).length).toBe(BASE.length)
  })
})

describe('the lists a model gets whole (Code with a hosted model, and the prompt of a model without tool calls)', () => {
  const defs = [...BASE.map((n) => ({ name: n, description: 'x', parameters: {} })), { name: 'file_read', description: 'x', parameters: {} }]

  it('lose Craft Anything on a turn about something else, keep everything else', () => {
    setCraftToolNames(BASE)
    expect(gateCraftTools(defs, 'refactor the parser').map((t) => t.name)).toEqual(['file_read'])
    expect(gateCraftTools(defs, 'clone this website').map((t) => t.name)).toEqual([...BASE, 'file_read'])
  })

  it('a tool named verbatim stays', () => {
    setCraftToolNames(BASE)
    expect(gateCraftTools(defs, 'call web_site_open on it').map((t) => t.name)).toEqual(['web_site_open', 'file_read'])
  })

  it('is the same list while Craft Anything is not running', () => {
    expect(gateCraftTools(defs, 'refactor the parser')).toBe(defs)
  })

  it('Code runs both of its lists through it', () => {
    const src = readFileSync(join(__dirname, '../../../hooks/useCodex.ts'), 'utf8')
    // After the routing and its two gates, so it holds for the list a hosted
    // model gets whole as well as for the routed ones, and what goes on to
    // the model is the gated list.
    expect(src).toMatch(/const craftGated = gateCraftTools\(gatedDefs, reaText\)/)
    expect(src).toMatch(/withSelfControlTools\(craftGated, codexTools, lastUserMsg\)/)
    expect(src).not.toMatch(/withSelfControlTools\(gatedDefs,/)
    expect(src).toMatch(/const hermesTools = gateCraftTools\(gateCreateTools\(/)
  })
})

describe('how long a call may take', () => {
  it('eleven minutes, or the call\'s own limit and a minute, never more than two hours and a minute', () => {
    expect(craftCallWaitMs({})).toBe(CRAFT_CALL_WAIT_MS)
    expect(craftCallWaitMs(undefined)).toBe(11 * 60_000)
    expect(craftCallWaitMs({ timeout_secs: 30 })).toBe(CRAFT_CALL_WAIT_MS)
    expect(craftCallWaitMs({ timeout_secs: 1800 })).toBe(31 * 60_000)
    expect(craftCallWaitMs({ wait_minutes: 45 })).toBe(46 * 60_000)
    expect(craftCallWaitMs({ timeout_secs: 999_999 })).toBe(CRAFT_CALL_WAIT_MAX_MS)
    expect(craftCallWaitMs({ timeout_secs: 'soon' })).toBe(CRAFT_CALL_WAIT_MS)
  })

  it('the agent loop waits behind the client, and only for a tool that is Craft Anything\'s', () => {
    expect(isCraftTool('web_site_capture')).toBe(false)
    const before = toolCallCapMs('web_site_capture', {}, DEFAULT_SETTINGS)
    setCraftToolNames(['web_site_capture'])
    expect(isCraftTool('web_site_capture')).toBe(true)
    expect(toolCallCapMs('web_site_capture', {}, DEFAULT_SETTINGS)).toBe(CRAFT_CALL_WAIT_MS + 15_000)
    expect(toolCallCapMs('web_site_capture', { timeout_secs: 3600 }, DEFAULT_SETTINGS)).toBe(61 * 60_000 + 15_000)
    expect(before).toBeLessThan(CRAFT_CALL_WAIT_MS)
    setCraftToolNames([])
    expect(toolCallCapMs('web_site_capture', {}, DEFAULT_SETTINGS)).toBe(before)
  })
})
