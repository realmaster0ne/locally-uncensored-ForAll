/**
 * What a model gets of Craft Anything's tools and results, and which calls
 * LU does not pass on (fork addition, lib/plugins/craft-model.ts).
 *
 * Craft Anything asks its person before a tool runs code or changes a
 * device. Its MCP server also offers the tools that move those limits, for
 * the coding agents that sit beside its own window. Measured on 0.6.1: a
 * tool that answered `consent_required` ran after one call of `settings_set`
 * that nothing asked about. A model in LU has no window of Craft Anything's
 * beside it, so those tools are not handed to it, and the few calls that
 * would give an approval or raise a budget through another tool are refused.
 *
 * Run: npx vitest run src/lib/plugins/__tests__/craft-keeps-approvals-with-the-person.test.ts
 */
import { describe, it, expect } from 'vitest'
import {
  CRAFT_HIDDEN_TOOLS, CRAFT_RESULT_MAX, craftCallRefusal, craftOffered, craftResultForModel, craftToolForModel,
} from '../craft-model'
import { CRAFT_SERVER_ID } from '../craft-tools'
import type { MCPToolDefinition } from '../../../api/mcp/types'

function tool(name: string, schema: Record<string, unknown> = {}, description = name): MCPToolDefinition {
  return {
    name, description,
    inputSchema: { type: 'object', properties: {}, ...schema } as unknown as MCPToolDefinition['inputSchema'],
    category: 'mcp', source: 'external', serverId: CRAFT_SERVER_ID,
  }
}

describe('the tools a model is offered', () => {
  it('none of the tools that move Craft Anything\'s own limits', () => {
    for (const hidden of ['settings_set', 'project_approvals_set', 'project_questions_set', 'core_action_approve',
      'core_person_ask', 'ai_model_set', 'assets_key_set', 'plugins_add', 'setup_apply', 'setup_uninstall']) {
      expect(CRAFT_HIDDEN_TOOLS.has(hidden), hidden).toBe(true)
    }
    const offered = craftOffered([tool('list_toolsets'), tool('settings_set'), tool('web_site_open'), tool('core_action_approve')])
    expect(offered.map((t) => t.name)).toEqual(['list_toolsets', 'web_site_open'])
  })

  it('reading a setting stays possible, changing one does not', () => {
    expect(CRAFT_HIDDEN_TOOLS.has('settings_show')).toBe(false)
    expect(CRAFT_HIDDEN_TOOLS.has('core_session_show')).toBe(false)
  })

  it('a schema loses what only a validator reads and always says what is required', () => {
    const got = craftToolForModel(tool('web_site_open', {
      $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'WebSiteOpenParams',
      properties: { url: { type: 'string', title: 'kept: this one is a field' } },
    }))
    const schema = got.inputSchema as unknown as Record<string, unknown>
    expect(schema.$schema).toBeUndefined()
    expect(schema.title).toBeUndefined()
    expect(schema.required).toEqual([])
    expect(schema.properties).toEqual({ url: { type: 'string', title: 'kept: this one is a field' } })
  })

  it('enable_toolset is offered without "all": 323 schemas at once fill any window', () => {
    const got = craftToolForModel(tool('enable_toolset', {
      properties: { toolset: { type: 'string', enum: ['browser', 'projects', 'all'] } }, required: ['toolset'],
    }))
    const schema = got.inputSchema as unknown as { properties: { toolset: { enum: string[] } }; required: string[] }
    expect(schema.properties.toolset.enum).toEqual(['browser', 'projects'])
    expect(schema.required).toEqual(['toolset'])
  })

  it('the server\'s own instructions ride along with the tool a Craft Anything turn starts from', () => {
    const guide = 'Start with list_toolsets. ' + 'x'.repeat(5000)
    const [first, second] = craftOffered([tool('list_toolsets', {}, 'List the toolsets.'), tool('web_site_open')], guide)
    expect(first.description.startsWith('List the toolsets.\n\nHow Craft Anything is used: Start with list_toolsets.')).toBe(true)
    expect(first.description.length).toBeLessThanOrEqual('List the toolsets.\n\nHow Craft Anything is used: '.length + 2000)
    expect(second.description).toBe('web_site_open')
  })
})

describe('calls LU does not pass on', () => {
  it('an approval is the person\'s to give', () => {
    expect(craftCallRefusal('project_inbox_answer', { id: 'q1', allow: true })).toMatch(/person's to give/)
    expect(craftCallRefusal('project_inbox_answer', { id: 'q1', always: 'true' })).toMatch(/person's to give/)
    // The answer to a question is no approval.
    expect(craftCallRefusal('project_inbox_answer', { id: 'q1', choice: 'b' })).toBeNull()
    expect(craftCallRefusal('project_inbox_answer', { id: 'q1', allow: false })).toBeNull()
  })

  it('what a project may spend is set by the person', () => {
    expect(craftCallRefusal('project_assets_allow', { allow: true })).toMatch(/switched on by the person/)
    expect(craftCallRefusal('project_assets_allow', {})).toBeNull()
    expect(craftCallRefusal('project_assets_budget', { budget_usd: 50 })).toMatch(/set by the person/)
    expect(craftCallRefusal('project_assets_budget', { budget_usd: 0 })).toMatch(/set by the person/)
    expect(craftCallRefusal('project_assets_budget', {})).toBeNull()
    expect(craftCallRefusal('rebuild_start', { generate_assets: true })).toMatch(/without `generate_assets`/)
    expect(craftCallRefusal('rebuild_start', { generate_assets: false })).toBeNull()
  })

  it('toolsets are enabled one at a time', () => {
    expect(craftCallRefusal('enable_toolset', { toolset: 'all' })).toMatch(/one at a time/)
    expect(craftCallRefusal('enable_toolset', { toolset: ' ALL ' })).toMatch(/one at a time/)
    expect(craftCallRefusal('enable_toolset', { toolset: 'browser' })).toBeNull()
  })

  it('a website tool is not pointed at the browser the person started, with their sign-ins in it', () => {
    for (const name of ['web_pages_list', 'web_page_show', 'web_page_screenshot_take', 'web_browser_connect']) {
      expect(craftCallRefusal(name, { cdp_endpoint: 'http://127.0.0.1:9222' }), name).toMatch(/sign-ins/)
      expect(craftCallRefusal(name, { cdp_endpoint: 9222 }), name).toMatch(/sign-ins/)
      expect(craftCallRefusal(name, { cdp_endpoint: null }), name).toBeNull()
      expect(craftCallRefusal(name, { cdp_endpoint: '  ' }), name).toBeNull()
      expect(craftCallRefusal(name, {}), name).toBeNull()
    }
    // An Electron app the person started to have it examined is another matter.
    expect(craftCallRefusal('js_electron_pages_list', { cdp_endpoint: 'http://127.0.0.1:9333' })).toBeNull()
  })

  it('any other call goes through, whatever its arguments look like', () => {
    expect(craftCallRefusal('web_site_open', { url: 'https://example.com' })).toBeNull()
    expect(craftCallRefusal('core_note_add', null)).toBeNull()
    expect(craftCallRefusal('core_note_add', 'text')).toBeNull()
  })
})

describe('a result as a model gets it', () => {
  const consent = JSON.stringify({ error: { category: 'missing', code: 'consent_required', details: { tool: 'web_site_open' },
    message: 'Open a website runs code or changes a device, so it needs your OK first.',
    remediation: 'Approve it when asked, or allow it for this project in Settings.', retryable: false } })

  it('a refusal for consent says who can lift it, at the level it was refused at', () => {
    const none = craftResultForModel(consent, 'none')
    expect(none.startsWith(consent)).toBe(true)
    expect(none).toMatch(/\[LU: Craft Anything is set to run nothing here\..*the level Websites.*A model cannot change the level\./)
    const sites = craftResultForModel(consent, 'websites')
    expect(sites).toMatch(/\[LU: Craft Anything wants its person's OK for this, in Craft Anything itself\. A model cannot give it\./)
  })

  it('Clean room and the restricted level each get their own sentence', () => {
    const clean = JSON.stringify({ error: { code: 'feature_missing', details: { reason: 'clean_room' }, remediation: 'Turn on Deep mode: `settings_set deep_mode true`.' } })
    expect(craftResultForModel(clean, 'everything')).toMatch(/\[LU: Clean room or Deep mode is the person's choice, and settings_set is not offered here\./)
    const restricted = JSON.stringify({ error: { code: 'feature_missing', details: { reason: 'restricted_mode' } } })
    expect(craftResultForModel(restricted, 'websites')).toMatch(/\[LU: at the level Websites only the tools that open and capture sites run\./)
  })

  it('an ordinary result is handed on as it came', () => {
    const ok = JSON.stringify({ result: { title: 'Example Domain' } })
    expect(craftResultForModel(ok, 'websites')).toBe(ok)
    expect(craftResultForModel('plain words, no JSON', 'websites')).toBe('plain words, no JSON')
    // Another error keeps Craft Anything's own remedy and gets no note.
    const bad = JSON.stringify({ error: { code: 'bad_input', message: 'url is missing' } })
    expect(craftResultForModel(bad, 'none')).toBe(bad)
  })

  it('a long result is cut, and says where the whole record is', () => {
    const long = JSON.stringify({ result: { evidence_id: 'ev_0042', text: 'y'.repeat(CRAFT_RESULT_MAX + 500) } })
    const got = craftResultForModel(long, 'websites')
    expect(got.length).toBeLessThan(long.length)
    expect(got.startsWith(long.slice(0, CRAFT_RESULT_MAX))).toBe(true)
    expect(got).toMatch(new RegExp(`\\[LU cut this result at ${CRAFT_RESULT_MAX} of ${long.length} characters\\. Craft Anything keeps the whole record as ev_0042: read it in parts with core_evidence_browse\\.\\]$`))
    const noId = 'z'.repeat(CRAFT_RESULT_MAX + 1)
    expect(craftResultForModel(noId, 'websites')).toMatch(/Ask the tool for a summary or a smaller page for the rest\.\]$/)
  })
})
