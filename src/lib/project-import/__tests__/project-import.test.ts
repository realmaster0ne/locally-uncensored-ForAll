/**
 * Import projects (fork addition): the list a person builds in the window,
 * and every sentence the window says. Pure: no store and no backend.
 *
 * The last block reads the Rust half and the wiring, so the two halves
 * cannot drift apart without a test saying so.
 *
 * Run: npx vitest run src/lib/project-import/__tests__/project-import.test.ts
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  EMPTY_LIST,
  IMPORT_STOPPED,
  addFolder,
  addRepository,
  addZips,
  clearDone,
  doneLine,
  droppedLine,
  filesWord,
  formatCount,
  freshId,
  humanBytes,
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
  patchRow,
  pluginLine,
  progressLine,
  progressShare,
  removeGroup,
  removeRow,
  rowFacts,
  rowsToRun,
  sections,
  setMode,
  shortSource,
  shownRows,
  sizesLine,
  startLabel,
  stateLine,
  summaryLine,
  tickAll,
  willRun,
  type Candidate,
  type FolderReading,
  type ImportList,
  type ImportProgress,
  type Imported,
  type PickedFolder,
  type Sizes,
} from '../project-import'
import { PROJECT_IMPORT_PROGRESS } from '../../../api/project-import'

const sizes = (files = 3, bytes = 4096, extra: Partial<Sizes> = {}): Sizes => ({ files, bytes, leftOut: [], links: 0, capped: false, ...extra })
const cand = (source: string, extra: Partial<Candidate> = {}): Candidate => ({
  source,
  name: source.split('/').pop() ?? source,
  sizes: sizes(),
  mark: null,
  problem: null,
  ...extra,
})
const picked = (source: string, parts: string[], extra: Partial<FolderReading> = {}): PickedFolder => ({
  label: source.split('/').pop() ?? source,
  reading: {
    whole: cand(source),
    parts: parts.map((name) => cand(`${source}/${name}`)),
    moreParts: 0,
    suggestParts: parts.length > 0,
    ...extra,
  },
})
const imported = (extra: Partial<Imported> = {}): Imported => ({
  name: 'shop',
  path: '/work/agent-space/shop',
  files: 12,
  bytes: 3 * 1024 * 1024,
  leftOut: [],
  links: 0,
  missing: [],
  missingCount: 0,
  keys: [],
  keysCount: 0,
  notes: [],
  ...extra,
})
const step = (extra: Partial<ImportProgress> = {}): ImportProgress => ({
  job: 'j',
  phase: 'copy',
  files: 0,
  totalFiles: 0,
  bytes: 0,
  totalBytes: 0,
  note: '',
  ...extra,
})
const names = (list: ImportList) => shownRows(list).map((r) => r.name)
const byName = (list: ImportList, name: string) => list.rows.find((r) => r.name === name)!
const done = (list: ImportList, name: string) => patchRow(list, byName(list, name).id, { state: 'done', result: imported({ name }) })

describe('a picked folder', () => {
  it('that holds projects shows its folders, each ticked', () => {
    const list = addFolder(EMPTY_LIST, picked('/work/all', ['api', 'shop']), 'f1')
    expect(list.groups).toEqual([{ id: 'f1', label: 'all', source: '/work/all', mode: 'parts', parts: 2, moreParts: 0 }])
    expect(names(list)).toEqual(['api', 'shop'])
    expect(shownRows(list).every((r) => r.ticked && r.kind === 'folder' && r.role === 'part' && r.group === 'f1')).toBe(true)
    // The other reading is kept beside it, unseen.
    expect(list.rows).toHaveLength(3)
  })

  it('that is a project itself shows as one, and can be read the other way', () => {
    let list = addFolder(EMPTY_LIST, picked('/work/shop', ['src', 'tests'], { suggestParts: false }), 'f1')
    expect(list.groups[0].mode).toBe('whole')
    expect(names(list)).toEqual(['shop'])
    list = setMode(list, 'f1', 'parts')
    expect(names(list)).toEqual(['src', 'tests'])
    list = setMode(list, 'f1', 'whole')
    expect(names(list)).toEqual(['shop'])
  })

  it('with a problem comes unticked and is not run', () => {
    const reading = picked('/work/all', ['api', 'inside'])
    reading.reading.parts[1].problem = 'It is already inside the agent workspace.'
    const list = addFolder(EMPTY_LIST, reading, 'f1')
    expect(byName(list, 'inside').ticked).toBe(false)
    expect(rowsToRun(list).map((r) => r.name)).toEqual(['api'])
    // Ticking everything leaves it alone.
    expect(byName(tickAll(list, true), 'inside').ticked).toBe(false)
  })

  it('picked again is read again, and what was imported from it stays', () => {
    let list = addFolder(EMPTY_LIST, picked('/work/all', ['api', 'shop']), 'f1')
    list = done(list, 'api')
    list = patchRow(list, byName(list, 'shop').id, { name: 'renamed', ticked: false })
    list = addFolder(list, picked('/work/all', ['api', 'shop', 'tools']), 'f2')
    expect(list.groups.map((g) => g.id)).toEqual(['f2'])
    expect(list.groups[0].parts).toBe(3)
    // The finished row is the old one; the rest is fresh: the new folder is
    // there and the unticked, renamed row is back as it is read now.
    expect(names(list)).toEqual(['api', 'shop', 'tools'])
    expect(byName(list, 'api').state).toBe('done')
    expect(byName(list, 'api').group).toBe('f2')
    expect(byName(list, 'shop').ticked).toBe(true)
    expect(list.rows.filter((r) => r.source === '/work/all/api')).toHaveLength(1)
  })

  it('label falls back to the name of the folder', () => {
    const reading = picked('/work/all', [])
    reading.label = ''
    expect(addFolder(EMPTY_LIST, reading, 'f1').groups[0].label).toBe('all')
  })
})

describe('zips and repositories', () => {
  it('a zip is on the list once', () => {
    let list = addZips(EMPTY_LIST, [cand('/dl/a.zip', { name: 'a' }), cand('/dl/b.zip', { name: 'b' })], 'z1')
    list = addZips(list, [cand('/dl/b.zip', { name: 'b' }), cand('/dl/c.zip', { name: 'c' })], 'z2')
    expect(names(list)).toEqual(['a', 'b', 'c'])
    expect(list.rows.every((r) => r.kind === 'zip' && r.role === 'single' && r.group === null)).toBe(true)
    expect(new Set(list.rows.map((r) => r.id)).size).toBe(3)
  })

  it('a zip that cannot be read comes unticked with its reason', () => {
    const list = addZips(EMPTY_LIST, [cand('/dl/broken.zip', { name: 'broken', problem: 'This zip could not be read.' })], 'z1')
    expect(list.rows[0].ticked).toBe(false)
    expect(willRun(list.rows[0])).toBe(false)
  })

  it('a repository is added once, and again once it is imported', () => {
    const address = { url: 'https://github.com/alice/shop.git', name: 'shop' }
    const first = addRepository(EMPTY_LIST, address, 'g1')
    expect(first.added).toBe(true)
    expect(first.list.rows[0]).toMatchObject({ kind: 'git', source: address.url, name: 'shop', ticked: true, sizes: null })
    const second = addRepository(first.list, address, 'g2')
    expect(second.added).toBe(false)
    expect(second.list).toBe(first.list)
    const third = addRepository(done(first.list, 'shop'), address, 'g3')
    expect(third.added).toBe(true)
    expect(third.list.rows).toHaveLength(2)
  })
})

describe('the list as the window shows it', () => {
  const build = () => {
    let list = addZips(EMPTY_LIST, [cand('/dl/a.zip', { name: 'a' })], 'z1')
    list = addFolder(list, picked('/work/all', ['api', 'shop']), 'f1')
    list = addRepository(list, { url: 'https://github.com/alice/tool.git', name: 'tool' }, 'g1').list
    list = addZips(list, [cand('/dl/b.zip', { name: 'b' })], 'z2')
    return list
  }

  it('stands in the order things were put on it, a folder as one block', () => {
    const blocks = sections(build())
    expect(blocks.map((b) => [b.group?.label ?? null, b.rows.map((r) => r.name)])).toEqual([
      [null, ['a']],
      ['all', ['api', 'shop']],
      [null, ['tool', 'b']],
    ])
  })

  it('keeps a folder whose chosen reading shows nothing, so it can be changed', () => {
    let list = addFolder(EMPTY_LIST, picked('/work/shop', [], { suggestParts: false }), 'f1')
    list = setMode(list, 'f1', 'parts')
    expect(shownRows(list)).toEqual([])
    expect(sections(list)).toEqual([{ group: list.groups[0], rows: [] }])
  })

  it('a row goes, and a folder goes with its last row', () => {
    let list = build()
    list = removeRow(list, byName(list, 'a').id)
    expect(names(list)).toEqual(['api', 'shop', 'tool', 'b'])
    for (const r of list.rows.filter((row) => row.group === 'f1')) list = removeRow(list, r.id)
    expect(list.groups).toEqual([])
    expect(names(list)).toEqual(['tool', 'b'])
  })

  it('a folder goes, and what was imported from it stays as rows of their own', () => {
    let list = done(build(), 'api')
    list = removeGroup(list, 'f1')
    expect(list.groups).toEqual([])
    expect(names(list)).toEqual(['a', 'api', 'tool', 'b'])
    expect(byName(list, 'api')).toMatchObject({ group: null, role: 'single', state: 'done' })
  })

  it('Clear finished forgets what is done and nothing else', () => {
    let list = done(build(), 'api')
    list = patchRow(list, byName(list, 'tool').id, { state: 'failed', error: 'no' })
    list = clearDone(list)
    expect(names(list)).toEqual(['a', 'shop', 'tool', 'b'])
    expect(list.groups).toHaveLength(1)
  })

  it('ticks all that can be changed and leaves what ran', () => {
    let list = done(build(), 'api')
    list = tickAll(list, false)
    expect(shownRows(list).filter((r) => r.ticked).map((r) => r.name)).toEqual(['api'])
    expect(rowsToRun(list)).toEqual([])
    list = tickAll(list, true)
    expect(rowsToRun(list).map((r) => r.name)).toEqual(['a', 'shop', 'tool', 'b'])
  })
})

describe('what a start takes', () => {
  const base = addZips(EMPTY_LIST, [cand('/dl/a.zip', { name: 'a' })], 'z1')
  const with_ = (patch: Parameters<typeof patchRow>[2]) => patchRow(base, base.rows[0].id, patch).rows[0]

  it('a ticked row with a name, before it ran or after it failed or was stopped', () => {
    expect(willRun(base.rows[0])).toBe(true)
    expect(willRun(with_({ state: 'failed' }))).toBe(true)
    expect(willRun(with_({ state: 'stopped' }))).toBe(true)
    for (const state of ['queued', 'running', 'done'] as const) expect(willRun(with_({ state })), state).toBe(false)
    expect(willRun(with_({ ticked: false }))).toBe(false)
    expect(willRun(with_({ name: '   ' }))).toBe(false)
    expect(willRun(with_({ problem: 'no' }))).toBe(false)
  })

  it('a row can be changed while it does not wait, run or stand finished', () => {
    expect((['ready', 'queued', 'running', 'done', 'failed', 'stopped'] as const).map((state) => isOpenRow(with_({ state }))))
      .toEqual([true, false, false, false, true, true])
  })

  it('a list runs while a row waits or runs', () => {
    expect(isRunning(base)).toBe(false)
    expect(isRunning(patchRow(base, base.rows[0].id, { state: 'queued' }))).toBe(true)
    expect(isRunning(patchRow(base, base.rows[0].id, { state: 'running' }))).toBe(true)
    expect(isRunning(patchRow(base, base.rows[0].id, { state: 'done' }))).toBe(false)
  })
})

describe('the sentences', () => {
  it('numbers and sizes', () => {
    expect(formatCount(1204)).toBe('1,204')
    expect(formatCount(-3)).toBe('0')
    expect(filesWord(1)).toBe('1 file')
    expect(filesWord(2500)).toBe('2,500 files')
    expect(humanBytes(0)).toBe('1 KB')
    expect(humanBytes(300 * 1024)).toBe('300 KB')
    expect(humanBytes(5 * 1024 * 1024)).toBe('5 MB')
    expect(humanBytes(3.25 * 1024 * 1024 * 1024)).toBe('3.3 GB')
    expect(sizesLine(sizes(1204, 3 * 1024 * 1024))).toBe('1,204 files · 3 MB')
    expect(sizesLine(sizes(150000, 9 * 1024 * 1024, { capped: true }))).toBe('more than 150,000 files · 9 MB')
  })

  it('what stays out and what is not copied', () => {
    expect(leftOutLine([])).toBeNull()
    expect(leftOutLine([{ name: 'node_modules', count: 2 }, { name: '.next', count: 1 }])).toBe('Stays out: node_modules (2), .next')
    expect(linksLine(0)).toBeNull()
    expect(linksLine(1)).toBe('1 link is not copied.')
    expect(linksLine(1200)).toBe('1,200 links are not copied.')
  })

  it('what a row says before it runs', () => {
    const list = addZips(EMPTY_LIST, [cand('/dl/a.zip', { name: 'a', sizes: sizes(40, 2 * 1024 * 1024), mark: 'package.json' })], 'z1')
    expect(rowFacts(list.rows[0])).toBe('40 files · 2 MB · package.json')
    expect(rowFacts({ ...list.rows[0], mark: null })).toBe('40 files · 2 MB')
    expect(rowFacts({ ...list.rows[0], sizes: null })).toBe('')
    // A zip that could not be read was not counted, and says no number.
    expect(rowFacts({ ...list.rows[0], sizes: sizes(0, 0), problem: 'This is not a zip LU can read.' })).toBe('')
    expect(rowFacts({ ...list.rows[0], problem: 'It is already inside the agent workspace.' })).toBe('40 files · 2 MB · package.json')
    const git = addRepository(EMPTY_LIST, { url: 'https://github.com/alice/shop.git', name: 'shop' }, 'g1').list.rows[0]
    expect(rowFacts(git)).toBe('Cloned with its history')
  })

  it('a long source keeps its end', () => {
    expect(shortSource('/work/shop')).toBe('/work/shop')
    const long = `/work/${'deep/'.repeat(20)}shop`
    const short = shortSource(long, 30)
    expect(short).toHaveLength(30)
    expect(short.startsWith('…')).toBe(true)
    expect(short.endsWith('/shop')).toBe(true)
  })

  it('where a running import stands', () => {
    expect(progressLine(null)).toBe('Starting')
    expect(progressLine(step({ phase: 'count', files: 1500 }))).toBe('Counting: 1,500 files')
    expect(progressLine(step({ phase: 'copy', files: 20, totalFiles: 1500 }))).toBe('Copying 20 of 1,500 files')
    expect(progressLine(step({ phase: 'unpack', files: 1, totalFiles: 1 }))).toBe('Unpacking 1 of 1 file')
    expect(progressLine(step({ phase: 'copy' }))).toBe('Copying')
    expect(progressLine(step({ phase: 'clone', note: ' Receiving objects:  41% (410/1000) ' }))).toBe('Receiving objects:  41% (410/1000)')
    expect(progressLine(step({ phase: 'clone' }))).toBe('Cloning')
    expect(progressLine(step({ phase: 'check' }))).toBe('Finishing')
  })

  it('how far it is, where that can be told', () => {
    expect(progressShare(null)).toBeNull()
    expect(progressShare(step({ phase: 'count', files: 9 }))).toBeNull()
    expect(progressShare(step({ phase: 'clone' }))).toBeNull()
    expect(progressShare(step({ phase: 'copy', bytes: 50, totalBytes: 200 }))).toBe(0.25)
    expect(progressShare(step({ phase: 'unpack', files: 3, totalFiles: 4 }))).toBe(0.75)
    expect(progressShare(step({ phase: 'copy', bytes: 900, totalBytes: 200 }))).toBe(1)
    expect(progressShare(step({ phase: 'copy' }))).toBeNull()
  })

  it('what a row says about its run', () => {
    const row = addZips(EMPTY_LIST, [cand('/dl/a.zip', { name: 'a' })], 'z1').rows[0]
    expect(stateLine(row)).toBeNull()
    expect(stateLine({ ...row, state: 'queued' })).toBe('Waiting for its turn')
    expect(stateLine({ ...row, state: 'running', progress: step({ phase: 'check' }) })).toBe('Finishing')
    expect(stateLine({ ...row, state: 'done', result: imported({ name: 'a-2', files: 1, bytes: 10 }) })).toBe('In the workspace as a-2 · 1 file · 1 KB')
    expect(stateLine({ ...row, state: 'failed', error: 'There is not enough room.' })).toBe('There is not enough room.')
    expect(stateLine({ ...row, state: 'failed' })).toBe('The import failed.')
    expect(stateLine({ ...row, state: 'stopped' })).toBe(IMPORT_STOPPED)
  })

  it('a finished import: its line, what is missing, the keys', () => {
    expect(doneLine(imported())).toBe('In the workspace as shop · 12 files · 3 MB')
    expect(missingLine(imported())).toBeNull()
    expect(missingLine(imported({ missing: ['a/locked.db'], missingCount: 1 })))
      .toBe('1 file could not be copied and is missing in the copy: a/locked.db')
    expect(missingLine(imported({ missing: ['a', 'b'], missingCount: 31 })))
      .toBe('31 files could not be copied and are missing in the copy: a, b and 29 more')
    expect(keysLine(imported())).toBeNull()
    expect(keysLine(imported({ keysCount: 1 }))).toBe('1 file in this copy usually holds passwords or keys.')
    expect(keysLine(imported({ keysCount: 60 }))).toBe('60 files in this copy usually hold passwords or keys.')
    const key = { path: '.env', why: 'environment file', fix: 'trash' as const }
    expect(moreKeysLine(imported({ keys: [key], keysCount: 1 }))).toBeNull()
    expect(moreKeysLine(imported({ keys: [key], keysCount: 2 }))).toBe('and 1 more, which is taken out with them')
    expect(moreKeysLine(imported({ keys: [key], keysCount: 61 }))).toBe('and 60 more, which are taken out with them')
    expect(keyFixWord(key)).toBe('goes to the Trash')
    expect(keyFixWord({ ...key, fix: 'clean' })).toBe('the sign-in is taken out, the file stays')
  })

  it('what taking the keys out did', () => {
    expect(droppedLine({ trashed: 3, cleaned: 0, failed: [], failedCount: 0 })).toBe('LU moved 3 files to the Trash.')
    expect(droppedLine({ trashed: 1, cleaned: 1, failed: [], failedCount: 0 }))
      .toBe('LU moved 1 file to the Trash and took the sign-in out of 1 file.')
    expect(droppedLine({ trashed: 0, cleaned: 0, failed: [], failedCount: 0 })).toBe('Nothing was taken out.')
    expect(droppedLine({ trashed: 2, cleaned: 0, failed: ['a.pem: refused'], failedCount: 1 }))
      .toBe('LU moved 2 files to the Trash. Left as they were: a.pem: refused')
    expect(droppedLine({ trashed: 0, cleaned: 0, failed: ['a: no', 'b: no'], failedCount: 25 }))
      .toBe('Nothing was taken out. Left as they were: a: no; b: no and 23 more')
  })

  it('a picked folder: its two readings and what is not listed', () => {
    const group = addFolder(EMPTY_LIST, picked('/work/all', ['api', 'shop']), 'f1').groups[0]
    expect(modeWord(group, 'whole')).toBe('As one project')
    expect(modeWord(group, 'parts')).toBe('Each folder inside (2)')
    expect(morePartsLine(group)).toBeNull()
    expect(morePartsLine({ ...group, moreParts: 1 })).toBe('1 more folder is in there and not listed. Choose it on its own.')
    expect(morePartsLine({ ...group, moreParts: 1300 })).toBe('1,300 more folders are in there and not listed. Choose them one at a time.')
  })

  it('the whole list in one line, the start button and the Plugins row', () => {
    let list = addZips(EMPTY_LIST, ['a', 'b', 'c', 'd'].map((n) => cand(`/dl/${n}.zip`, { name: n })), 'z1')
    expect(summaryLine(list.rows)).toBeNull()
    expect(pluginLine(list)).toBe('for Code')
    list = patchRow(list, list.rows[0].id, { state: 'done' })
    list = patchRow(list, list.rows[1].id, { state: 'done' })
    list = patchRow(list, list.rows[2].id, { state: 'failed' })
    list = patchRow(list, list.rows[3].id, { state: 'stopped' })
    expect(summaryLine(list.rows)).toBe('2 imported · 1 failed · 1 stopped')
    list = patchRow(list, list.rows[3].id, { state: 'running' })
    expect(pluginLine(list)).toBe('1 running')
    list = patchRow(list, list.rows[2].id, { state: 'queued' })
    expect(pluginLine(list)).toBe('2 running')
    expect(startLabel(0)).toBe('Import')
    expect(startLabel(1)).toBe('Import 1 project')
    expect(startLabel(12)).toBe('Import 12 projects')
  })

  it('a made-up name is one of its own', () => {
    expect(freshId('job', () => 0.5, () => 1000)).toBe(`job-${(1000).toString(36)}-${Math.floor(0.5 * 0xffffffff).toString(36)}`)
    expect(freshId('job')).not.toBe(freshId('job'))
  })
})

describe('the two halves say the same', () => {
  const root = resolve(__dirname, '..', '..', '..', '..')
  const rust = readFileSync(resolve(root, 'src-tauri/src/commands/project_import.rs'), 'utf8')
  const shipping = rust.slice(0, rust.indexOf('#[cfg(test)]'))
  const lib = readFileSync(resolve(root, 'src-tauri/src/lib.rs'), 'utf8')
  const api = readFileSync(resolve(root, 'src/api/project-import.ts'), 'utf8')

  it('the word of a stopped import and the name of the progress event', () => {
    expect(rust).toContain(`pub const STOPPED: &str = ${JSON.stringify(IMPORT_STOPPED)};`)
    expect(rust).toContain(`pub const PROGRESS_EVENT: &str = ${JSON.stringify(PROJECT_IMPORT_PROGRESS)};`)
  })

  it('every command of the Rust half is registered, desktop only, and called by its name', () => {
    const commands = [...shipping.matchAll(/#\[tauri::command\]\s+pub (?:async )?fn (\w+)/g)].map((m) => m[1]).sort()
    expect(commands).toEqual([
      'project_import_cancel',
      'project_import_check_git',
      'project_import_drop_keys',
      'project_import_pick_folder',
      'project_import_pick_zips',
      'project_import_run',
    ])
    for (const name of commands) {
      expect(lib, name).toMatch(new RegExp(`#\\[cfg\\(desktop\\)\\]\\s+commands::project_import::${name},`))
      expect(api, name).toContain(`'${name}'`)
    }
  })

  it('the fields the page reads are the ones the Rust half writes', () => {
    const fieldsOf = (name: string): { camel: boolean; fields: string[] } => {
      const at = shipping.search(new RegExp(`(pub )?struct ${name} \\{`))
      expect(at, name).toBeGreaterThan(-1)
      const body = shipping.slice(at, shipping.indexOf('\n}', at))
      const head = shipping.slice(shipping.lastIndexOf('\n\n', at), at)
      return {
        camel: head.includes('rename_all = "camelCase"'),
        fields: [...body.matchAll(/^\s+(?:pub )?(\w+):/gm)].map((m) => m[1]),
      }
    }
    const camel = (snake: string) => snake.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())
    const expected: Record<string, string[]> = {
      LeftOut: ['name', 'count'],
      Sizes: ['files', 'bytes', 'leftOut', 'links', 'capped'],
      Candidate: ['source', 'name', 'sizes', 'mark', 'problem'],
      FolderReading: ['whole', 'parts', 'moreParts', 'suggestParts'],
      PickedFolder: ['label', 'reading'],
      GitAddress: ['url', 'name'],
      KeyFile: ['path', 'why', 'fix'],
      Imported: ['name', 'path', 'files', 'bytes', 'leftOut', 'links', 'missing', 'missingCount', 'keys', 'keysCount', 'notes'],
      Dropped: ['trashed', 'cleaned', 'failed', 'failedCount'],
      ProgressPayload: ['job', 'phase', 'files', 'totalFiles', 'bytes', 'totalBytes', 'note'],
    }
    for (const [name, fields] of Object.entries(expected)) {
      const found = fieldsOf(name)
      const written = found.fields.map((f) => (found.camel ? camel(f) : f))
      expect(written, name).toEqual(fields)
    }
  })

  it('the phases of a run have a word each', () => {
    const phases = new Set([...shipping.matchAll(/phase: "(\w+)"/g)].map((m) => m[1]))
    expect([...phases].sort()).toEqual(['check', 'clone', 'copy', 'count', 'unpack'])
  })
})
