// The Craft Anything row under Plugins (lib/plugins/craft.ts). Fork
// addition. A switch that starts and stops its MCP server, the choice of
// what its tools may run, and the step a start is at. In the desktop app
// only; a browser and a phone have no program to start.
//
// CraftPluginBody is everything under the switch. Settings, Agent, MCP
// Servers shows the same body under its own row (settings/BuiltinMcpServers),
// so the level and the sentences are written once.

import { Hammer } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { useCraftRuntime } from '../../lib/plugins/craft-state'
import { CRAFT_LEVELS, CRAFT_PLUGIN, craftModeLine, craftPhaseLine } from '../../lib/plugins/craft'
import { craftSetting } from '../../lib/plugins/craft-tools'
import { openExternal } from '../../api/backend'
import { HINWEIS_TEXT } from '../../lib/hinweis'
import { PluginRow } from './PluginRow'

/** What the switch says while it is off. */
export const CRAFT_SWITCH_TITLE
  = `${CRAFT_PLUGIN.name}: tools for Agent and Code that show how a website or an app works and help rebuild it (${CRAFT_PLUGIN.license})`

export function CraftPluginBody({ testId }: {
  /** The prefix of the test ids, so two places can show the body at once. */
  testId: string
}) {
  const access = useSettingsStore((s) => craftSetting(s.settings).access)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const { phase, tools, error, version, program, cleanRoom } = useCraftRuntime()
  const line = craftPhaseLine({ phase, tools, error, version })
  const modeLine = phase === 'on' ? craftModeLine(cleanRoom) : null
  const chosen = CRAFT_LEVELS.find((l) => l.id === access)
  return (
    <div className="space-y-1.5">
      <div className="space-y-0.5" role="group" aria-label="What Craft Anything's tools may run">
        {CRAFT_LEVELS.map((level) => {
          const isActive = level.id === access
          return (
            <button
              key={level.id}
              type="button"
              onClick={() => { if (!isActive) updateSettings({ craftPluginAccess: level.id }) }}
              aria-pressed={isActive}
              title={level.title}
              data-testid={`${testId}-level-${level.id}`}
              className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-left transition-colors ${
                isActive
                  ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400'
                  : 'text-gray-500 hover:bg-gray-50 dark:hover:bg-white/[0.04] hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              <span className="shrink-0 flex items-center gap-1.5">
                {isActive && <span className="w-1 h-1 rounded-full shrink-0 bg-orange-400" />}
                <span className="t-micro font-medium">{level.label}</span>
              </span>
              <span className="min-w-0 truncate t-micro text-gray-400">{level.desc}</span>
            </button>
          )
        })}
      </div>
      {chosen && (
        <div data-testid={`${testId}-level-line`} className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>
          {chosen.title}
        </div>
      )}
      {line && (
        <div
          data-testid={`${testId}-line`}
          title={phase === 'on' && program ? program : undefined}
          className={`t-micro leading-snug break-words ${phase === 'error' ? HINWEIS_TEXT.fehler : HINWEIS_TEXT.ruhig}`}
        >
          {line}
          {phase === 'missing' && (
            <>
              {' '}
              <button
                type="button"
                data-testid={`${testId}-get`}
                onClick={() => { void openExternal(CRAFT_PLUGIN.releases) }}
                className="underline underline-offset-2 hover:text-gray-300"
              >
                Get Craft Anything
              </button>
            </>
          )}
        </div>
      )}
      {modeLine && (
        <div data-testid={`${testId}-mode`} className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>
          {modeLine}
        </div>
      )}
    </div>
  )
}

export function CraftPluginRow() {
  const enabled = useSettingsStore((s) => craftSetting(s.settings).on)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  return (
    <PluginRow
      testId="plugins-craft"
      icon={Hammer}
      onColor="text-orange-400"
      name={CRAFT_PLUGIN.name}
      line="how a site or app works"
      on={enabled}
      onToggle={() => updateSettings({ craftPluginEnabled: !enabled })}
      switchLabel={CRAFT_PLUGIN.name}
      switchTestId="plugins-craft-switch"
      switchTitle={enabled ? 'Stop Craft Anything' : CRAFT_SWITCH_TITLE}
    >
      <CraftPluginBody testId="plugins-craft" />
    </PluginRow>
  )
}
