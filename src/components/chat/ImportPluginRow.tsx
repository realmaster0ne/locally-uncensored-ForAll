// The Import projects row under Plugins (fork addition). Its switch opens
// the window (components/import/ProjectImportDialog.tsx), the way Neurons'
// switch opens its own. Nothing is set here and nothing is remembered: the
// row is on while the window is open or an import runs, and off otherwise.
//
// No tool of a model reaches the import: a person picks what comes in, in
// the system's own dialog.

import { FolderInput, PanelRightOpen } from 'lucide-react'
import { useProjectImport } from '../../stores/projectImportStore'
import { IMPORT_TITLE, isRunning, pluginLine } from '../../lib/project-import/project-import'
import { HINWEIS_TEXT } from '../../lib/hinweis'
import { PluginRow } from './PluginRow'

/** What the switch says while it is off. */
export const IMPORT_SWITCH_TITLE = `${IMPORT_TITLE}: copy folders, zips and repositories into the agent workspace, for the Coding Agent`

/** What the switch says while an import runs behind a closed window. */
export const IMPORT_RUNNING_TITLE = 'An import is running. Open its window'

/** The line under the switch while an import runs. */
export const IMPORT_RUNNING_LINE = 'An import is running. It goes on while its window is closed.'

export function ImportPluginRow({ onOpenWindow }: { onOpenWindow?: () => void }) {
  const open = useProjectImport((s) => s.open)
  const list = useProjectImport((s) => s.list)
  const show = useProjectImport((s) => s.show)
  const hide = useProjectImport((s) => s.hide)
  const running = isRunning(list)
  const on = open || running
  const openWindow = () => { show(); onOpenWindow?.() }
  return (
    <PluginRow
      testId="plugins-import"
      icon={FolderInput}
      onColor="text-emerald-400"
      name={IMPORT_TITLE}
      line={pluginLine(list)}
      on={on}
      onToggle={() => { if (open) hide(); else openWindow() }}
      switchLabel={IMPORT_TITLE}
      switchTestId="plugins-import-switch"
      switchTitle={running && !open ? IMPORT_RUNNING_TITLE : IMPORT_SWITCH_TITLE}
    >
      {/* null and not false: the row opens a body for anything that is not null. */}
      {running ? (
        <div className="flex items-start justify-between gap-2">
          <span data-testid="plugins-import-line" className={`t-micro leading-snug ${HINWEIS_TEXT.ruhig}`}>{IMPORT_RUNNING_LINE}</span>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); openWindow() }}
            data-testid="plugins-import-open"
            className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded t-micro text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
          >
            <PanelRightOpen size={9} /> Open
          </button>
        </div>
      ) : null}
    </PluginRow>
  )
}
