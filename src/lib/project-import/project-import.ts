// Import projects into the agent workspace (fork addition): the list a
// person builds in the dialog, and every sentence the dialog says.
//
// Pure: no store, no backend, no clock. The Rust half
// (src-tauri/src/commands/project_import.rs) reads, copies, unpacks and
// clones; this file only arranges what it answered. The shapes below mirror
// that file's structs, field for field.

export type ImportKind = 'folder' | 'zip' | 'git'

export interface LeftOut {
  name: string
  count: number
}

/** What a reading of a source found. */
export interface Sizes {
  files: number
  bytes: number
  leftOut: LeftOut[]
  links: number
  /** The reading stopped counting: there is more than this. */
  capped: boolean
}

/** One thing a pick answered with: a folder or a zip. */
export interface Candidate {
  source: string
  name: string
  sizes: Sizes
  mark: string | null
  problem: string | null
}

export interface FolderReading {
  whole: Candidate
  parts: Candidate[]
  moreParts: number
  suggestParts: boolean
}

export interface PickedFolder {
  label: string
  reading: FolderReading
}

export interface GitAddress {
  url: string
  name: string
}

export interface KeyFile {
  path: string
  why: string
  fix: 'trash' | 'clean'
}

export interface Imported {
  name: string
  path: string
  files: number
  bytes: number
  leftOut: LeftOut[]
  links: number
  missing: string[]
  missingCount: number
  keys: KeyFile[]
  keysCount: number
  notes: string[]
}

export interface Dropped {
  trashed: number
  cleaned: number
  /** The first of the paths that could not be handled, each with its reason. */
  failed: string[]
  failedCount: number
}

export type ImportPhase = 'count' | 'copy' | 'unpack' | 'clone' | 'check'

export interface ImportProgress {
  job: string
  phase: ImportPhase
  files: number
  totalFiles: number
  bytes: number
  totalBytes: number
  note: string
}

// ── The list ────────────────────────────────────────────────────────────────

export type RowState = 'ready' | 'queued' | 'running' | 'done' | 'failed' | 'stopped'

/** One line of the list: a project that can be imported, or was. */
export interface ImportRow {
  id: string
  kind: ImportKind
  /** What the import command takes back: a path, or a repository address. */
  source: string
  /** The picked folder this row came from. */
  group: string | null
  /** `whole`: a picked folder as one project. `part`: one folder inside it. */
  role: 'whole' | 'part' | 'single'
  /** The folder name it gets in the workspace. The person can change it. */
  name: string
  ticked: boolean
  sizes: Sizes | null
  mark: string | null
  problem: string | null
  state: RowState
  progress: ImportProgress | null
  result: Imported | null
  error: string | null
  /** What taking the keys out of the copy did. */
  dropped: Dropped | null
  dropping: boolean
}

/** A picked folder: read as one project, or as a holder of projects. */
export interface FolderGroup {
  id: string
  label: string
  source: string
  mode: 'whole' | 'parts'
  parts: number
  moreParts: number
}

export interface ImportList {
  rows: ImportRow[]
  groups: FolderGroup[]
}

export const EMPTY_LIST: ImportList = { rows: [], groups: [] }

function row(kind: ImportKind, id: string, c: { source: string; name: string; problem?: string | null; sizes?: Sizes | null; mark?: string | null }): ImportRow {
  return {
    id,
    kind,
    source: c.source,
    group: null,
    role: 'single',
    name: c.name,
    ticked: !c.problem,
    sizes: c.sizes ?? null,
    mark: c.mark ?? null,
    problem: c.problem ?? null,
    state: 'ready',
    progress: null,
    result: null,
    error: null,
    dropped: null,
    dropping: false,
  }
}

/** A row that already ran keeps its place: a pick never replaces a result. */
function settled(r: ImportRow): boolean {
  return r.state !== 'ready'
}

/**
 * Put a picked folder on the list. Picking the same folder again reads it
 * again; what was imported from it before stays on the list.
 */
export function addFolder(list: ImportList, picked: PickedFolder, id: string): ImportList {
  const source = picked.reading.whole.source
  const old = list.groups.find((g) => g.source === source)
  const kept = list.rows.filter((r) => !old || r.group !== old.id || settled(r))
  const done = new Set(kept.filter((r) => old && r.group === old.id).map((r) => r.source))
  const mode: FolderGroup['mode'] = picked.reading.suggestParts ? 'parts' : 'whole'
  const whole: ImportRow = { ...row('folder', `${id}:whole`, picked.reading.whole), group: id, role: 'whole' }
  const parts: ImportRow[] = picked.reading.parts.map((part, at) => ({
    ...row('folder', `${id}:part:${at}`, part),
    group: id,
    role: 'part',
  }))
  const fresh = [whole, ...parts].filter((r) => !done.has(r.source))
  const group: FolderGroup = {
    id,
    label: picked.label || picked.reading.whole.name,
    source,
    mode,
    parts: picked.reading.parts.length,
    moreParts: picked.reading.moreParts,
  }
  return {
    groups: [...list.groups.filter((g) => g !== old), group],
    rows: [...kept.map((r) => (old && r.group === old.id ? { ...r, group: id } : r)), ...fresh],
  }
}

/** Put picked zips on the list. One that is there already is not added twice. */
export function addZips(list: ImportList, zips: Candidate[], id: string): ImportList {
  const known = new Set(list.rows.filter((r) => r.kind === 'zip').map((r) => r.source))
  const fresh = zips.filter((z) => !known.has(z.source)).map((z, at) => row('zip', `${id}:${at}`, z))
  return { ...list, rows: [...list.rows, ...fresh] }
}

/** Put a repository on the list. False when that address is there already. */
export function addRepository(list: ImportList, address: GitAddress, id: string): { list: ImportList; added: boolean } {
  if (list.rows.some((r) => r.kind === 'git' && r.source === address.url && r.state !== 'done')) {
    return { list, added: false }
  }
  return { list: { ...list, rows: [...list.rows, row('git', id, { source: address.url, name: address.name })] }, added: true }
}

/** The rows the dialog shows: of a picked folder, the reading that is chosen. */
export function shownRows(list: ImportList): ImportRow[] {
  return list.rows.filter((r) => {
    if (r.role === 'single' || settled(r)) return true
    const group = list.groups.find((g) => g.id === r.group)
    return !!group && (group.mode === 'whole' ? r.role === 'whole' : r.role === 'part')
  })
}

export function setMode(list: ImportList, groupId: string, mode: FolderGroup['mode']): ImportList {
  return { ...list, groups: list.groups.map((g) => (g.id === groupId ? { ...g, mode } : g)) }
}

export function patchRow(list: ImportList, id: string, patch: Partial<ImportRow>): ImportList {
  return { ...list, rows: list.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }
}

/** Take a row off the list. A folder whose last row goes, goes with it. */
export function removeRow(list: ImportList, id: string): ImportList {
  const rows = list.rows.filter((r) => r.id !== id)
  return { rows, groups: list.groups.filter((g) => rows.some((r) => r.group === g.id)) }
}

/** Take a picked folder off the list. What was imported from it stays. */
export function removeGroup(list: ImportList, groupId: string): ImportList {
  const rows = list.rows.filter((r) => r.group !== groupId || settled(r)).map((r) => (r.group === groupId ? { ...r, group: null, role: 'single' as const } : r))
  return { rows, groups: list.groups.filter((g) => g.id !== groupId) }
}

/** Whether a start would take this row. */
export function willRun(r: ImportRow): boolean {
  return r.ticked && !r.problem && r.name.trim() !== '' && isOpenRow(r)
}

/** The rows a start runs, in the order of the list. */
export function rowsToRun(list: ImportList): ImportRow[] {
  return shownRows(list).filter(willRun)
}

export function isRunning(list: ImportList): boolean {
  return list.rows.some((r) => r.state === 'running' || r.state === 'queued')
}

/** Tick or untick every row of the list that can be imported. */
export function tickAll(list: ImportList, ticked: boolean): ImportList {
  const shown = new Set(shownRows(list).filter((r) => !r.problem && !settled(r)).map((r) => r.id))
  return { ...list, rows: list.rows.map((r) => (shown.has(r.id) ? { ...r, ticked } : r)) }
}

/** Forget what is finished, so the list is ready for the next pick. */
export function clearDone(list: ImportList): ImportList {
  const rows = list.rows.filter((r) => r.state !== 'done')
  return { rows, groups: list.groups.filter((g) => rows.some((r) => r.group === g.id)) }
}

/** One block of the list: a picked folder with its rows, or rows that stand alone. */
export interface ImportSection {
  group: FolderGroup | null
  rows: ImportRow[]
}

/**
 * The list in the order things were put on it. A picked folder stands once,
 * where its first row stands, also while none of its rows is shown, so its
 * reading can still be changed and it can be taken off.
 */
export function sections(list: ImportList): ImportSection[] {
  const shown = shownRows(list)
  const out: ImportSection[] = []
  const seen = new Set<string>()
  for (const r of list.rows) {
    const group = r.group ? list.groups.find((g) => g.id === r.group) ?? null : null
    if (group) {
      if (seen.has(group.id)) continue
      seen.add(group.id)
      out.push({ group, rows: shown.filter((s) => s.group === group.id) })
      continue
    }
    if (!shown.includes(r)) continue
    const last = out[out.length - 1]
    if (last && !last.group) last.rows.push(r)
    else out.push({ group: null, rows: [r] })
  }
  return out
}

/** Whether the person may still change a row: its tick and its name. */
export function isOpenRow(r: ImportRow): boolean {
  return r.state === 'ready' || r.state === 'failed' || r.state === 'stopped'
}

// ── Sentences ───────────────────────────────────────────────────────────────

export const IMPORT_TITLE = 'Import projects'

export const IMPORT_INTRO =
  'Copy projects into the agent workspace, where the Coding Agent can work on them. The original is only read: nothing is moved, changed or deleted there.'

/** How projects get out of another AI agent, which LU cannot reach into. */
export const IMPORT_FROM_AGENT =
  'From another AI agent: if it keeps your projects on this computer, choose the folder that holds them. If it keeps them on its own servers, download each one there as a zip, or let it push them to GitHub and paste the address here.'

export const IMPORT_WHERE =
  'Each project gets a folder of its own in ~/agent-workspace, and a name that is taken gets a number. What is downloaded or rebuilt anyway stays out: node_modules, Python environments, caches.'

export const IMPORT_EMPTY = 'Nothing is on the list. Choose a folder, choose zip files, or paste the address of a repository.'

export const IMPORT_NOT_HERE = 'Importing projects needs the desktop app: a browser cannot read folders or run Git.'

/** Under the repository field while Git is not installed. */
export const IMPORT_NO_GIT = 'Git is not installed on this computer, so an address cannot be cloned. Folders and zips work without it.'

/** Above the files of a copy that usually hold keys. */
export const IMPORT_KEYS_WHY =
  "LU's agent tools refuse to open these files by name. A command an agent runs in the folder can still read them, and with a cloud model what it reads leaves this computer. Taking them out changes only the copy: the originals stay where they are."

/** What a private repository needs, under the address field. */
export const IMPORT_PRIVATE_HINT =
  'A private repository opens the sign-in window of Git on this computer, if Git has one. LU never sees what you type there.'

/** What a stopped import answers with (STOPPED in the Rust half). */
export const IMPORT_STOPPED = 'Stopped. Nothing was imported.'

/** A repository address that is typed a second time. */
export const IMPORT_ON_LIST = 'That repository is on the list already.'

/** Under the list while an import runs. */
export const IMPORT_GOES_ON = 'You can close this window. The import goes on, and Plugins brings the window back.'

/** What "Open in Code" does, on the button. */
export const IMPORT_OPEN_TITLE = 'Makes this folder the working folder of the Code tab and goes there.'

/** The two ways a picked folder can be read, on its two buttons. */
export function modeWord(group: FolderGroup, mode: FolderGroup['mode']): string {
  return mode === 'whole' ? 'As one project' : `Each folder inside (${formatCount(group.parts)})`
}

/** Folders of a picked folder that the list does not show, or null. */
export function morePartsLine(group: FolderGroup): string | null {
  if (group.moreParts <= 0) return null
  return group.moreParts === 1
    ? '1 more folder is in there and not listed. Choose it on its own.'
    : `${formatCount(group.moreParts)} more folders are in there and not listed. Choose them one at a time.`
}

export const PHASE_WORD: Record<ImportPhase, string> = {
  count: 'Counting',
  copy: 'Copying',
  unpack: 'Unpacking',
  clone: 'Cloning',
  check: 'Finishing',
}

export const KIND_WORD: Record<ImportKind, string> = {
  folder: 'Folder',
  zip: 'Zip',
  git: 'Repository',
}

export function formatCount(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('en-US')
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`
}

export function filesWord(n: number): string {
  return plural(n, 'file')
}

/** A size the way the Rust half writes it into its own messages. */
export function humanBytes(bytes: number): string {
  const KB = 1024
  const b = Math.max(0, bytes)
  if (b < KB * KB) return `${Math.max(1, Math.round(b / KB))} KB`
  if (b < KB * KB * KB) return `${Math.round(b / (KB * KB))} MB`
  return `${(b / (KB * KB * KB)).toFixed(1)} GB`
}

/** "1,204 files · 3 MB", or "more than …" when the reading stopped counting. */
export function sizesLine(sizes: Sizes): string {
  return `${sizes.capped ? 'more than ' : ''}${filesWord(sizes.files)} · ${humanBytes(sizes.bytes)}`
}

/** "Stays out: node_modules (2), .next", or null. */
export function leftOutLine(leftOut: LeftOut[]): string | null {
  if (leftOut.length === 0) return null
  return `Stays out: ${leftOut.map((l) => (l.count > 1 ? `${l.name} (${formatCount(l.count)})` : l.name)).join(', ')}`
}

export function linksLine(links: number): string | null {
  if (links <= 0) return null
  return links === 1 ? '1 link is not copied.' : `${formatCount(links)} links are not copied.`
}

/** What a row says under its name before it runs. */
export function rowFacts(r: ImportRow): string {
  if (r.kind === 'git') return 'Cloned with its history'
  // A source that could not be read was not counted: its reason stands alone.
  if (!r.sizes || (r.problem && r.sizes.files === 0)) return ''
  const mark = r.mark ? ` · ${r.mark}` : ''
  return `${sizesLine(r.sizes)}${mark}`
}

/** A path or an address, shortened from the left so its end stays readable. */
export function shortSource(source: string, max = 56): string {
  if (source.length <= max) return source
  return `…${source.slice(source.length - (max - 1))}`
}

/** Where a running import stands, in words. */
export function progressLine(p: ImportProgress | null): string {
  if (!p) return 'Starting'
  switch (p.phase) {
    case 'count':
      return `Counting: ${filesWord(p.files)}`
    case 'copy':
    case 'unpack':
      return p.totalFiles > 0
        ? `${PHASE_WORD[p.phase]} ${formatCount(p.files)} of ${filesWord(p.totalFiles)}`
        : PHASE_WORD[p.phase]
    case 'clone':
      return p.note.trim() || 'Cloning'
    case 'check':
      return 'Finishing'
  }
}

/** How far a running import is, 0 to 1, or null when it cannot be told. */
export function progressShare(p: ImportProgress | null): number | null {
  if (!p || (p.phase !== 'copy' && p.phase !== 'unpack')) return null
  const share = p.totalBytes > 0 ? p.bytes / p.totalBytes : p.totalFiles > 0 ? p.files / p.totalFiles : null
  return share === null ? null : Math.min(1, Math.max(0, share))
}

export function doneLine(r: Imported): string {
  return `In the workspace as ${r.name} · ${filesWord(r.files)} · ${humanBytes(r.bytes)}`
}

/** What a row says about its run, or null before it ran. */
export function stateLine(r: ImportRow): string | null {
  switch (r.state) {
    case 'ready':
      return null
    case 'queued':
      return 'Waiting for its turn'
    case 'running':
      return progressLine(r.progress)
    case 'done':
      return r.result ? doneLine(r.result) : 'Imported'
    case 'failed':
      return r.error || 'The import failed.'
    case 'stopped':
      return IMPORT_STOPPED
  }
}

/** The files that did not make it, or null. */
export function missingLine(r: Imported): string | null {
  if (r.missingCount <= 0) return null
  const more = r.missingCount - r.missing.length
  const names = r.missing.join(', ') + (more > 0 ? ` and ${formatCount(more)} more` : '')
  return `${plural(r.missingCount, 'file')} could not be copied and ${r.missingCount === 1 ? 'is' : 'are'} missing in the copy: ${names}`
}

export function keysLine(r: Imported): string | null {
  if (r.keysCount <= 0) return null
  return r.keysCount === 1
    ? '1 file in this copy usually holds passwords or keys.'
    : `${formatCount(r.keysCount)} files in this copy usually hold passwords or keys.`
}

/** Key files beyond the ones that are listed, or null. */
export function moreKeysLine(r: Imported): string | null {
  const more = r.keysCount - r.keys.length
  if (more <= 0) return null
  return more === 1 ? 'and 1 more, which is taken out with them' : `and ${formatCount(more)} more, which are taken out with them`
}

/** What "take them out" will do to one file. */
export function keyFixWord(key: KeyFile): string {
  return key.fix === 'clean' ? 'the sign-in is taken out, the file stays' : 'goes to the Trash'
}

export function droppedLine(d: Dropped): string {
  const parts: string[] = []
  if (d.trashed > 0) parts.push(`moved ${plural(d.trashed, 'file')} to the Trash`)
  if (d.cleaned > 0) parts.push(`took the sign-in out of ${plural(d.cleaned, 'file')}`)
  const did = parts.length ? `LU ${parts.join(' and ')}.` : 'Nothing was taken out.'
  if (d.failed.length === 0) return did
  const more = d.failedCount - d.failed.length
  return `${did} Left as they were: ${d.failed.join('; ')}${more > 0 ? ` and ${formatCount(more)} more` : ''}`
}

/** One line for the whole list once something ran, or null. */
export function summaryLine(rows: ImportRow[]): string | null {
  const count = (state: RowState) => rows.filter((r) => r.state === state).length
  const parts: string[] = []
  if (count('done') > 0) parts.push(`${formatCount(count('done'))} imported`)
  if (count('failed') > 0) parts.push(`${formatCount(count('failed'))} failed`)
  if (count('stopped') > 0) parts.push(`${formatCount(count('stopped'))} stopped`)
  return parts.length ? parts.join(' · ') : null
}

/** The label of the start button. */
export function startLabel(n: number): string {
  if (n <= 0) return 'Import'
  return n === 1 ? 'Import 1 project' : `Import ${formatCount(n)} projects`
}

/** The short line of the Plugins row. Short enough to stand there whole:
 *  the menu is narrow and cuts what does not fit. */
export function pluginLine(list: ImportList): string {
  const running = list.rows.filter((r) => r.state === 'running' || r.state === 'queued').length
  return running > 0 ? `${formatCount(running)} running` : 'for Code'
}

/** A name for a job or a list entry that no other one has. */
export function freshId(prefix: string, random: () => number = Math.random, now: () => number = Date.now): string {
  return `${prefix}-${now().toString(36)}-${Math.floor(random() * 0xffffffff).toString(36)}`
}
