// Import projects (fork addition): the window the Plugins row opens.
//
// Everything a person does to an import is here: choose a folder, zips or a
// repository, tick what to bring, start, stop, and decide about the files of
// a copy that usually hold keys. The copying itself is Rust
// (src-tauri/src/commands/project_import.rs). The list and every sentence
// are lib/project-import/project-import.ts, and the run lives in
// stores/projectImportStore.ts, so closing the window does not end it.

import { Check, Code, FileArchive, FolderOpen, Loader2, Plus, Square, Trash2, X } from 'lucide-react'
import { projectImport } from '../../api/project-import'
import { useProjectImport } from '../../stores/projectImportStore'
import { useCodexStore } from '../../stores/codexStore'
import { useGenerationStore } from '../../stores/generationStore'
import { useAnyAgentLoopActive } from '../../stores/agentLoopStore'
import { CODEX_WORKDIR_LOCK_TITLE, codexBusyReason } from '../../lib/codex-workdir'
import { openInCode } from '../../lib/project-import/open-in-code'
import {
  IMPORT_EMPTY,
  IMPORT_FROM_AGENT,
  IMPORT_GOES_ON,
  IMPORT_INTRO,
  IMPORT_KEYS_WHY,
  IMPORT_NOT_HERE,
  IMPORT_NO_GIT,
  IMPORT_OPEN_TITLE,
  IMPORT_PRIVATE_HINT,
  IMPORT_TITLE,
  IMPORT_WHERE,
  KIND_WORD,
  droppedLine,
  isOpenRow,
  isRunning,
  keyFixWord,
  keysLine,
  leftOutLine,
  linksLine,
  missingLine,
  modeWord,
  moreKeysLine,
  morePartsLine,
  progressShare,
  rowFacts,
  rowsToRun,
  sections,
  shortSource,
  shownRows,
  startLabel,
  stateLine,
  summaryLine,
  type FolderGroup,
  type ImportRow,
  type Imported,
} from '../../lib/project-import/project-import'
import { HINWEIS_TEXT } from '../../lib/hinweis'
import { GitInstallButton } from '../ui/GitInstallButton'
import { Modal } from '../ui/Modal'

// Two greys and a red. The calm one is for what a person may know, the
// strong one for what a row has to say right now. The strong one is not the
// 700 and 300 pair other panels use: in the dark theme the stylesheet lifts
// a bare 700 to a middle grey (index.css, the rescue layer), and that rule
// wins over the dark variant, so the pair comes out dimmer than the calm tone.
const note = `t-micro leading-snug ${HINWEIS_TEXT.ruhig}`
const wrong = `t-micro leading-snug break-words ${HINWEIS_TEXT.fehler}`
const strong = 'text-gray-800 dark:text-gray-200'
const said = `t-micro leading-snug break-words ${strong}`
const btn = `flex items-center gap-1 px-2 py-0.5 rounded t-micro font-medium ${strong} bg-gray-500/10 hover:bg-gray-500/15 border border-gray-500/20 transition-colors disabled:opacity-50`
const btnGo = 'flex items-center gap-1 px-2.5 py-1 rounded t-micro font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 dark:border-emerald-500/25 transition-colors disabled:opacity-50'
const btnGone = 'flex items-center gap-1 px-2.5 py-1 rounded t-micro font-medium text-red-700 dark:text-red-300 bg-red-500/10 hover:bg-red-500/15 border border-red-500/30 transition-colors disabled:opacity-50'
const btnIcon = 'shrink-0 flex items-center justify-center w-5 h-5 rounded text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-500/10 transition-colors disabled:opacity-50'
const chip = 'px-2 py-0.5 rounded t-micro font-medium border transition-colors'
const chipOff = 'text-gray-500 border-gray-500/20 hover:bg-gray-500/10 hover:text-gray-700 dark:hover:text-gray-300'
const chipOn = `${strong} bg-gray-500/15 border-gray-500/30`
const box = 'px-3 py-2 rounded-lg border border-gray-200 dark:border-white/[0.08] bg-gray-50 dark:bg-white/[0.02]'
const field = 'min-w-0 px-2 py-1 rounded t-control bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-gray-200 placeholder-gray-400 dark:placeholder-gray-600 focus:border-gray-400 dark:focus:border-white/20 outline-none disabled:opacity-50'

/** The store's actions, read when a click happens. */
const act = () => useProjectImport.getState()

/** The mark of a button whose work runs. */
function Working() {
  return <Loader2 size={10} aria-hidden="true" className="animate-spin" />
}

/** "Open in Code" for a finished import, held while a coding run uses the folder. */
function OpenInCode({ path, testId }: { path: string; testId: string }) {
  const sendsInFlight = useCodexStore((s) => s.sendsInFlight)
  const threads = useCodexStore((s) => s.threads)
  const generating = useGenerationStore((s) => s.generating)
  const loop = useAnyAgentLoopActive()
  const held = codexBusyReason({ sendsInFlight, threads, generating, loop })
  return (
    <div className="mt-1 space-y-1">
      <button
        type="button"
        data-testid={`${testId}-open`}
        disabled={!!held}
        title={IMPORT_OPEN_TITLE}
        className={btn}
        onClick={() => { openInCode(path); act().hide() }}
      >
        <Code size={10} /> Open in Code
      </button>
      {/* A disabled button shows no tooltip, so the reason stands under it. */}
      {held && <p data-testid={`${testId}-open-held`} className={note}>{CODEX_WORKDIR_LOCK_TITLE[held]}</p>}
    </div>
  )
}

/** What a finished import says: what stayed out, what is missing, the keys. */
function Outcome({ r, result, testId }: { r: ImportRow; result: Imported; testId: string }) {
  const out = leftOutLine(result.leftOut)
  const links = linksLine(result.links)
  const missing = missingLine(result)
  const keys = keysLine(result)
  const moreKeys = moreKeysLine(result)
  return (
    <>
      {out && <p className={note}>{out}</p>}
      {links && <p className={note}>{links}</p>}
      {result.notes.map((text) => (
        <p key={text} data-testid={`${testId}-note`} className={note}>{text}</p>
      ))}
      {missing && <p data-testid={`${testId}-missing`} className={wrong}>{missing}</p>}
      {keys && !r.dropped && (
        <div data-testid={`${testId}-keys`} className="pt-1 space-y-1">
          <p className={`${said} font-medium`}>{keys}</p>
          <p className={note}>{IMPORT_KEYS_WHY}</p>
          <ul className="space-y-0.5">
            {result.keys.map((key) => (
              <li key={key.path} data-testid={`${testId}-key`} className={`${note} break-all`}>
                <span className={strong}>{key.path}</span> · {key.why} · {keyFixWord(key)}
              </li>
            ))}
            {moreKeys && <li className={note}>{moreKeys}</li>}
          </ul>
          <button
            type="button"
            data-testid={`${testId}-drop-keys`}
            disabled={r.dropping}
            className={btn}
            onClick={() => { void act().dropKeys(r.id) }}
          >
            <Trash2 size={10} /> Take them out of the copy
          </button>
        </div>
      )}
      {r.dropped && (
        <p data-testid={`${testId}-dropped`} className={r.dropped.failedCount > 0 ? wrong : note}>{droppedLine(r.dropped)}</p>
      )}
      <OpenInCode path={result.path} testId={testId} />
    </>
  )
}

function Row({ r, testId }: { r: ImportRow; testId: string }) {
  const open = isOpenRow(r)
  const waits = r.state === 'running' || r.state === 'queued'
  const facts = rowFacts(r)
  const out = r.sizes ? leftOutLine(r.sizes.leftOut) : null
  const links = r.sizes ? linksLine(r.sizes.links) : null
  const line = stateLine(r)
  const share = r.state === 'running' ? progressShare(r.progress) : null
  // Calm while it waits or was stopped, strong while it runs and once it is there.
  const lineTone = r.state === 'failed' ? wrong : r.state === 'running' || r.state === 'done' ? said : note
  return (
    <li data-testid={`${testId}-row`} data-state={r.state} className={box}>
      <div className="flex items-start gap-2">
        {/* A tick to set while the row can still be changed; a mark for what runs and for what is there. */}
        <span className="mt-1.5 w-3.5 shrink-0 flex justify-center">
          {r.state === 'done' ? (
            <Check size={12} aria-hidden="true" data-testid={`${testId}-mark-done`} className="text-emerald-500" />
          ) : r.state === 'running' ? (
            <Loader2 size={12} aria-hidden="true" data-testid={`${testId}-mark-running`} className="animate-spin text-gray-400" />
          ) : (
            <input
              type="checkbox"
              data-testid={`${testId}-tick`}
              className="accent-emerald-500"
              checked={r.ticked && !r.problem}
              disabled={!open || !!r.problem}
              onChange={() => act().toggle(r.id)}
              aria-label={`Import ${r.name.trim() || 'this project'}`}
            />
          )}
        </span>
        <div className="flex-1 min-w-0 space-y-0.5">
          {open ? (
            <input
              data-testid={`${testId}-name`}
              value={r.name}
              onChange={(e) => act().rename(r.id, e.target.value)}
              disabled={!!r.problem}
              placeholder="folder name"
              aria-label="The folder name it gets in the workspace"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className={`w-full ${field}`}
            />
          ) : (
            <p data-testid={`${testId}-name`} className="t-body font-medium truncate text-gray-900 dark:text-gray-100">{r.name}</p>
          )}
          <p className="t-micro truncate text-gray-500 dark:text-gray-400" title={r.source}>
            {KIND_WORD[r.kind]} · {shortSource(r.source)}
          </p>
          {/* The reading counts what is there; once the import answered, its own numbers stand. */}
          {!r.result && facts && <p data-testid={`${testId}-facts`} className={note}>{facts}</p>}
          {!r.result && out && <p className={note}>{out}</p>}
          {!r.result && links && <p className={note}>{links}</p>}
          {r.problem && <p data-testid={`${testId}-problem`} className={note}>{r.problem}</p>}
          {line && <p data-testid={`${testId}-state`} className={lineTone}>{line}</p>}
          {share !== null && (
            <div
              role="progressbar"
              aria-label={`Importing ${r.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(share * 100)}
              className="h-1 rounded-full overflow-hidden bg-gray-500/15"
            >
              <div className="h-full rounded-full bg-emerald-500/70" style={{ width: `${Math.round(share * 100)}%` }} />
            </div>
          )}
          {r.result && <Outcome r={r} result={r.result} testId={testId} />}
        </div>
        {!waits && (
          <button
            type="button"
            data-testid={`${testId}-remove`}
            aria-label={`Take ${r.name.trim() || 'this project'} off the list`}
            title="Take it off the list. Nothing is deleted."
            className={btnIcon}
            onClick={() => act().remove(r.id)}
          >
            <X size={10} />
          </button>
        )}
      </div>
    </li>
  )
}

/** A picked folder: its name, how it is read, and its rows. */
function Folder({ group, rows, testId }: { group: FolderGroup; rows: ImportRow[]; testId: string }) {
  const more = group.mode === 'parts' ? morePartsLine(group) : null
  const waits = rows.some((r) => r.state === 'running' || r.state === 'queued')
  return (
    <section data-testid={`${testId}-folder`} className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <p className={`flex-1 min-w-0 flex items-center gap-1 t-micro font-medium ${strong}`} title={group.source}>
          <FolderOpen size={10} className="shrink-0 text-gray-400" />
          <span className="truncate">{group.label}</span>
        </p>
        {group.parts > 0 && (
          <div role="group" aria-label={`How ${group.label} is read`} className="flex items-center gap-1">
            {(['whole', 'parts'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`${testId}-mode-${mode}`}
                aria-pressed={group.mode === mode}
                className={`${chip} ${group.mode === mode ? chipOn : chipOff}`}
                onClick={() => act().setMode(group.id, mode)}
              >
                {modeWord(group, mode)}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          data-testid={`${testId}-remove-folder`}
          disabled={waits}
          aria-label={`Take ${group.label} off the list`}
          title="Take this folder off the list. Nothing is deleted."
          className={btnIcon}
          onClick={() => act().removeGroup(group.id)}
        >
          <X size={10} />
        </button>
      </div>
      {more && <p data-testid={`${testId}-more-parts`} className={note}>{more}</p>}
      <ul className="space-y-1.5">
        {rows.map((r) => <Row key={r.id} r={r} testId={testId} />)}
      </ul>
    </section>
  )
}

export function ProjectImportPanel({ testId = 'project-import' }: { testId?: string }) {
  const available = projectImport().available()
  const list = useProjectImport((s) => s.list)
  const busy = useProjectImport((s) => s.busy)
  const error = useProjectImport((s) => s.error)
  const address = useProjectImport((s) => s.address)
  const gitInstalled = useProjectImport((s) => s.gitInstalled)
  const stopping = useProjectImport((s) => s.stopping)

  const running = isRunning(list)
  const blocks = sections(list)
  const count = rowsToRun(list).length
  const summary = summaryLine(list.rows)
  const anyDone = list.rows.some((r) => r.state === 'done')
  const tickable = shownRows(list).filter((r) => isOpenRow(r) && !r.problem)
  const allTicked = tickable.length > 0 && tickable.every((r) => r.ticked)

  return (
    <div data-testid={testId} className="space-y-2.5">
      <div className="space-y-1">
        <p className={note}>{IMPORT_INTRO}</p>
        <p className={note}>{IMPORT_FROM_AGENT}</p>
        <p className={note}>{IMPORT_WHERE}</p>
      </div>

      {!available && <p data-testid={`${testId}-not-here`} className={note}>{IMPORT_NOT_HERE}</p>}

      {available && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* A pick waits for the system's dialog and then reads what was chosen,
                which takes a while for a large folder: its button says that it works. */}
            <button type="button" data-testid={`${testId}-pick-folder`} disabled={!!busy} aria-busy={busy === 'folder'} className={btn}
              onClick={() => { void act().pickFolder() }}>
              {busy === 'folder' ? <Working /> : <FolderOpen size={10} />} Choose a folder
            </button>
            <button type="button" data-testid={`${testId}-pick-zips`} disabled={!!busy} aria-busy={busy === 'zips'} className={btn}
              onClick={() => { void act().pickZips() }}>
              {busy === 'zips' ? <Working /> : <FileArchive size={10} />} Choose zip files
            </button>
          </div>
          <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void act().addAddress() }}>
            <input
              data-testid={`${testId}-address`}
              value={address}
              onChange={(e) => act().setAddress(e.target.value)}
              disabled={gitInstalled === false}
              placeholder="https://github.com/owner/project"
              aria-label="The address of a repository"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className={`flex-1 ${field}`}
            />
            <button type="submit" data-testid={`${testId}-add-address`} className={btn}
              disabled={!!busy || !address.trim() || gitInstalled === false}>
              <Plus size={10} /> Add
            </button>
          </form>
          {gitInstalled === false ? (
            <div data-testid={`${testId}-no-git`} className="space-y-1">
              <p className={note}>{IMPORT_NO_GIT}</p>
              <GitInstallButton onReady={() => act().recheckGit()} />
            </div>
          ) : (
            <p className={note}>{IMPORT_PRIVATE_HINT}</p>
          )}
        </div>
      )}

      {error && <p data-testid={`${testId}-error`} role="alert" className={wrong}>{error}</p>}

      {available && list.rows.length === 0 && <p data-testid={`${testId}-empty`} className={note}>{IMPORT_EMPTY}</p>}

      {/* The list scrolls in itself, so the buttons under it stay in view. */}
      {blocks.length > 0 && (
        <div data-testid={`${testId}-list`} className="space-y-2.5 max-h-96 overflow-y-auto pr-1 scrollbar-thin">
          {blocks.map((block) => block.group ? (
            <Folder key={block.group.id} group={block.group} rows={block.rows} testId={testId} />
          ) : (
            <ul key={block.rows[0].id} className="space-y-1.5">
              {block.rows.map((r) => <Row key={r.id} r={r} testId={testId} />)}
            </ul>
          ))}
        </div>
      )}

      {available && list.rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <p data-testid={`${testId}-summary`} aria-live="polite" className={`flex-1 min-w-0 ${note}`}>{summary}</p>
          {!running && tickable.length > 1 && (
            <button type="button" data-testid={`${testId}-tick-all`} className={btn} onClick={() => act().tickAll(!allTicked)}>
              {allTicked ? 'Untick all' : 'Tick all'}
            </button>
          )}
          {!running && anyDone && (
            <button type="button" data-testid={`${testId}-clear`} className={btn}
              title="Takes what is imported off this list. The folders stay in the workspace."
              onClick={() => act().clearDone()}>
              Clear finished
            </button>
          )}
          {running ? (
            <button type="button" data-testid={`${testId}-stop`} disabled={stopping} className={btnGone}
              onClick={() => { void act().stop() }}>
              <Square size={10} /> {stopping ? 'Stopping' : 'Stop'}
            </button>
          ) : (
            <button type="button" data-testid={`${testId}-start`} disabled={count === 0} className={btnGo}
              onClick={() => { void act().start() }}>
              {startLabel(count)}
            </button>
          )}
        </div>
      )}

      {running && <p data-testid={`${testId}-goes-on`} className={note}>{IMPORT_GOES_ON}</p>}
    </div>
  )
}

/** The window, opened from the Plugins menu. */
export function ProjectImportDialog() {
  const open = useProjectImport((s) => s.open)
  const hide = useProjectImport((s) => s.hide)
  return (
    <Modal open={open} onClose={hide} title={IMPORT_TITLE} maxWidth="max-w-2xl">
      <ProjectImportPanel />
    </Modal>
  )
}
