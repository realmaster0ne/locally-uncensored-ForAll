/**
 * Import projects (fork addition): the window's state and the run, with a
 * stand-in where the desktop app's commands are (setProjectImportBackend).
 *
 * The run lives in the store: rows go one after another, a failed one does
 * not hold the rest, and Stop ends the one that runs and the ones that wait.
 *
 * Run: npx vitest run src/stores/__tests__/projectImportStore.test.ts
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setProjectImportBackend, type ProjectImportBackend } from '../../api/project-import'
import { useProjectImport } from '../projectImportStore'
import {
  EMPTY_LIST,
  IMPORT_ON_LIST,
  IMPORT_STOPPED,
  shownRows,
  type Candidate,
  type Dropped,
  type ImportProgress,
  type Imported,
  type PickedFolder,
} from '../../lib/project-import/project-import'

const sizes = { files: 3, bytes: 4096, leftOut: [], links: 0, capped: false }
const cand = (source: string, extra: Partial<Candidate> = {}): Candidate => ({
  source,
  name: source.split('/').pop()!.replace(/\.zip$/, ''),
  sizes,
  mark: null,
  problem: null,
  ...extra,
})
const holder = (source: string, parts: string[]): PickedFolder => ({
  label: source.split('/').pop()!,
  reading: { whole: cand(source), parts: parts.map((p) => cand(`${source}/${p}`)), moreParts: 0, suggestParts: parts.length > 0 },
})
const imported = (name: string, extra: Partial<Imported> = {}): Imported => ({
  name,
  path: `/work/agent-space/${name}`,
  files: 3,
  bytes: 4096,
  leftOut: [],
  links: 0,
  missing: [],
  missingCount: 0,
  keys: [],
  keysCount: 0,
  notes: [],
  ...extra,
})

interface Run {
  job: string
  kind: string
  source: string
  name: string
  answer: (result: Imported) => void
  refuse: (why: unknown) => void
}

/** A backend whose imports wait until the test answers them. */
function standIn() {
  const s = {
    here: true,
    git: true as boolean,
    gitAsked: 0,
    folder: null as PickedFolder | null,
    zips: null as Candidate[] | null,
    pickFails: null as string | null,
    addressFails: null as string | null,
    checked: [] as string[],
    runs: [] as Run[],
    cancelled: [] as string[],
    listeners: 0,
    listen: null as ((p: ImportProgress) => void) | null,
    dropped: [] as string[],
    drop: null as Dropped | Error | null,
  }
  const backend: ProjectImportBackend = {
    available: () => s.here,
    pickFolder: async () => {
      if (s.pickFails) throw s.pickFails
      return s.folder
    },
    pickZips: async () => {
      if (s.pickFails) throw s.pickFails
      return s.zips
    },
    checkAddress: async (address) => {
      s.checked.push(address)
      if (s.addressFails) throw s.addressFails
      const name = address.split('/').pop()!.replace(/\.git$/, '')
      return { url: address.endsWith('.git') ? address : `${address}.git`, name }
    },
    run: (job, kind, source, name) =>
      new Promise<Imported>((answer, refuse) => {
        s.runs.push({ job, kind, source, name, answer, refuse })
      }),
    cancel: async (job) => {
      s.cancelled.push(job)
    },
    dropKeys: async (name) => {
      s.dropped.push(name)
      if (s.drop instanceof Error) throw s.drop
      return s.drop ?? { trashed: 1, cleaned: 0, failed: [], failedCount: 0 }
    },
    onProgress: async (handler) => {
      s.listeners += 1
      s.listen = handler
      return () => {
        s.listeners -= 1
        s.listen = null
      }
    },
    gitInstalled: async () => {
      s.gitAsked += 1
      return s.git
    },
  }
  return { s, backend }
}

/** Let what is waiting on a resolved promise go on. */
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
}
const store = () => useProjectImport.getState()
const rows = () => shownRows(store().list)
const row = (name: string) => store().list.rows.find((r) => r.name === name)!
const states = () => Object.fromEntries(rows().map((r) => [r.name, r.state]))

let s: ReturnType<typeof standIn>['s']

beforeEach(() => {
  const made = standIn()
  s = made.s
  setProjectImportBackend(made.backend)
  useProjectImport.setState({
    open: false, list: EMPTY_LIST, busy: null, error: null, address: '', gitInstalled: null, job: null, stopping: false,
  })
})
afterEach(() => setProjectImportBackend(null))

/** Three zips on the list, all ticked. */
const threeZips = async () => {
  s.zips = [cand('/dl/a.zip'), cand('/dl/b.zip'), cand('/dl/c.zip')]
  await store().pickZips()
}

describe('the window', () => {
  it('opens, asks once whether Git is there, and closes', async () => {
    store().show()
    await settle()
    expect(store().open).toBe(true)
    expect(store().gitInstalled).toBe(true)
    store().hide()
    store().show()
    await settle()
    expect(store().open).toBe(true)
    expect(s.gitAsked).toBe(1)
  })

  it('asks again after Git was installed from the window', async () => {
    s.git = false
    store().show()
    await settle()
    expect(store().gitInstalled).toBe(false)
    s.git = true
    store().recheckGit()
    await settle()
    expect(store().gitInstalled).toBe(true)
  })

  it('asks nothing where projects cannot be imported', async () => {
    s.here = false
    store().show()
    await settle()
    expect(s.gitAsked).toBe(0)
    expect(store().gitInstalled).toBeNull()
  })
})

describe('putting things on the list', () => {
  it('a picked folder, and a dialog that was closed changes nothing', async () => {
    await store().pickFolder()
    expect(store().list).toBe(EMPTY_LIST)
    s.folder = holder('/work/all', ['api', 'shop'])
    await store().pickFolder()
    expect(rows().map((r) => r.name)).toEqual(['api', 'shop'])
    expect(store().busy).toBeNull()
  })

  it('picked zips', async () => {
    await threeZips()
    expect(rows().map((r) => [r.kind, r.name, r.ticked])).toEqual([['zip', 'a', true], ['zip', 'b', true], ['zip', 'c', true]])
  })

  it('a pick that fails leaves its words to be read, and the next one clears them', async () => {
    s.pickFails = 'The folder dialog could not open.'
    await store().pickFolder()
    expect(store().error).toBe('The folder dialog could not open.')
    expect(store().busy).toBeNull()
    s.pickFails = null
    await store().pickZips()
    expect(store().error).toBeNull()
  })

  it('one pick at a time', async () => {
    s.zips = [cand('/dl/a.zip')]
    s.folder = holder('/work/all', ['api'])
    const first = store().pickZips()
    expect(store().busy).toBe('zips')
    await store().pickFolder()
    await first
    expect(rows().map((r) => r.name)).toEqual(['a'])
  })

  it('a repository: the typed address is checked, added, and the field is emptied', async () => {
    store().setAddress('  https://github.com/alice/shop  ')
    await store().addAddress()
    expect(s.checked).toEqual(['https://github.com/alice/shop'])
    expect(rows()[0]).toMatchObject({ kind: 'git', source: 'https://github.com/alice/shop.git', name: 'shop', ticked: true })
    expect(store().address).toBe('')
    expect(store().error).toBeNull()
  })

  it('an address that is refused stays in the field with the reason', async () => {
    s.addressFails = 'This is not the address of a repository.'
    store().setAddress('shop')
    await store().addAddress()
    expect(store().list.rows).toEqual([])
    expect(store().address).toBe('shop')
    expect(store().error).toBe('This is not the address of a repository.')
    // Typing on takes the reason away.
    store().setAddress('shop2')
    expect(store().error).toBeNull()
  })

  it('an address that is on the list is not added twice, and an empty field asks nothing', async () => {
    store().setAddress('https://github.com/alice/shop')
    await store().addAddress()
    store().setAddress('https://github.com/alice/shop')
    await store().addAddress()
    expect(store().list.rows).toHaveLength(1)
    expect(store().error).toBe(IMPORT_ON_LIST)
    expect(store().address).toBe('https://github.com/alice/shop')
    store().setAddress('   ')
    await store().addAddress()
    expect(s.checked).toHaveLength(2)
  })
})

describe('changing the list', () => {
  it('a tick, a name, a row taken off, a folder read the other way and taken off', async () => {
    s.folder = holder('/work/all', ['api', 'shop'])
    await store().pickFolder()
    const group = store().list.groups[0].id
    store().toggle(row('api').id)
    expect(row('api').ticked).toBe(false)
    store().rename(row('shop').id, 'store-front')
    expect(row('store-front').source).toBe('/work/all/shop')
    store().setMode(group, 'whole')
    expect(rows().map((r) => r.name)).toEqual(['all'])
    store().tickAll(false)
    expect(rows().every((r) => !r.ticked)).toBe(true)
    store().remove(row('all').id)
    expect(store().list.groups).toHaveLength(1)
    store().removeGroup(group)
    expect(store().list).toEqual({ rows: [], groups: [] })
  })

  it('a row with a problem cannot be ticked', async () => {
    s.zips = [cand('/dl/broken.zip', { problem: 'This zip could not be read.' })]
    await store().pickZips()
    store().toggle(row('broken').id)
    expect(row('broken').ticked).toBe(false)
  })
})

describe('a run', () => {
  it('takes the ticked rows one after another, each under a job of its own', async () => {
    await threeZips()
    store().toggle(row('b').id)
    store().rename(row('c').id, '  third  ')
    const run = store().start()
    await settle()
    expect(states()).toEqual({ a: 'running', b: 'ready', '  third  ': 'queued' })
    expect(s.runs).toHaveLength(1)
    expect(s.runs[0]).toMatchObject({ kind: 'zip', source: '/dl/a.zip', name: 'a' })
    expect(store().job).toBe(s.runs[0].job)
    expect(s.listeners).toBe(1)

    s.runs[0].answer(imported('a-2'))
    await settle()
    // The name the Rust half gave is the one that stands.
    expect(row('a-2')).toMatchObject({ state: 'done', progress: null })
    expect(row('a-2').result?.path).toBe('/work/agent-space/a-2')
    expect(s.runs).toHaveLength(2)
    expect(s.runs[1]).toMatchObject({ kind: 'zip', source: '/dl/c.zip', name: 'third' })
    expect(s.runs[1].job).not.toBe(s.runs[0].job)

    s.runs[1].answer(imported('third'))
    await run
    expect(states()).toEqual({ 'a-2': 'done', b: 'ready', third: 'done' })
    expect(store().job).toBeNull()
    expect(s.listeners).toBe(0)
    expect(s.runs).toHaveLength(2)
  })

  it('shows the progress of the job that runs and of no other', async () => {
    await threeZips()
    const run = store().start()
    await settle()
    const step: ImportProgress = { job: s.runs[0].job, phase: 'unpack', files: 2, totalFiles: 9, bytes: 10, totalBytes: 90, note: '' }
    s.listen!({ ...step, job: 'somebody-else' })
    expect(row('a').progress).toBeNull()
    s.listen!(step)
    expect(row('a').progress).toEqual(step)
    expect(row('b').progress).toBeNull()
    for (let i = 0; i < 3; i += 1) {
      s.runs[i].answer(imported(['a', 'b', 'c'][i]))
      await settle()
    }
    await run
  })

  it('goes on after a row that failed, and keeps the reason on it', async () => {
    await threeZips()
    const run = store().start()
    await settle()
    s.runs[0].refuse('There is not enough room on the disk.')
    await settle()
    expect(row('a')).toMatchObject({ state: 'failed', error: 'There is not enough room on the disk.', ticked: true })
    s.runs[1].refuse(new Error('The zip holds nothing.'))
    await settle()
    s.runs[2].answer(imported('c'))
    await run
    expect(states()).toEqual({ a: 'failed', b: 'failed', c: 'done' })
    expect(row('b').error).toBe('The zip holds nothing.')

    // The next start takes the failed ones again, and only them.
    const again = store().start()
    await settle()
    expect(states()).toEqual({ a: 'running', b: 'queued', c: 'done' })
    expect(row('a').error).toBeNull()
    s.runs[3].answer(imported('a'))
    await settle()
    s.runs[4].answer(imported('b'))
    await again
    expect(states()).toEqual({ a: 'done', b: 'done', c: 'done' })
  })

  it('Stop ends the one that runs and the ones that wait', async () => {
    await threeZips()
    const run = store().start()
    await settle()
    await store().stop()
    expect(store().stopping).toBe(true)
    expect(s.cancelled).toEqual([s.runs[0].job])
    // A second press asks nothing again.
    await store().stop()
    expect(s.cancelled).toHaveLength(1)
    s.runs[0].refuse(IMPORT_STOPPED)
    await run
    expect(states()).toEqual({ a: 'stopped', b: 'stopped', c: 'stopped' })
    expect(rows().every((r) => r.error === null)).toBe(true)
    expect(s.runs).toHaveLength(1)
    expect(store().stopping).toBe(false)
    expect(store().job).toBeNull()
  })

  it('a second start while one runs, and a start with nothing ticked, do nothing', async () => {
    await threeZips()
    const run = store().start()
    await settle()
    await store().start()
    expect(s.runs).toHaveLength(1)
    expect(s.listeners).toBe(1)
    for (let i = 0; i < 3; i += 1) {
      s.runs[i].answer(imported(['a', 'b', 'c'][i]))
      await settle()
    }
    await run
    await store().start()
    expect(s.runs).toHaveLength(3)
    await store().stop()
    expect(s.cancelled).toEqual([])
  })

  it('holds a row that waits or runs in place', async () => {
    await threeZips()
    const run = store().start()
    await settle()
    store().remove(row('a').id)
    store().remove(row('b').id)
    store().rename(row('b').id, 'other')
    store().toggle(row('b').id)
    expect(rows().map((r) => [r.name, r.ticked])).toEqual([['a', true], ['b', true], ['c', true]])
    for (let i = 0; i < 3; i += 1) {
      s.runs[i].answer(imported(['a', 'b', 'c'][i]))
      await settle()
    }
    await run
    // Finished: the name is the folder's now, and the row can be taken off.
    store().rename(row('a').id, 'other')
    expect(row('a').name).toBe('a')
    store().remove(row('a').id)
    expect(rows().map((r) => r.name)).toEqual(['b', 'c'])
    store().clearDone()
    expect(store().list.rows).toEqual([])
  })

  it('a picked folder cannot be taken off while one of its rows runs', async () => {
    s.folder = holder('/work/all', ['api', 'shop'])
    await store().pickFolder()
    const group = store().list.groups[0].id
    const run = store().start()
    await settle()
    store().removeGroup(group)
    expect(store().list.groups).toHaveLength(1)
    s.runs[0].answer(imported('api'))
    await settle()
    s.runs[1].answer(imported('shop'))
    await run
    store().removeGroup(group)
    expect(store().list.groups).toEqual([])
    // What was imported stays on the list.
    expect(rows().map((r) => [r.name, r.state])).toEqual([['api', 'done'], ['shop', 'done']])
  })
})

describe('the keys of a copy', () => {
  const finish = async (result: Imported) => {
    s.zips = [cand('/dl/a.zip')]
    await store().pickZips()
    const run = store().start()
    await settle()
    s.runs[0].answer(result)
    await run
  }

  it('are taken out once, under the name the copy has', async () => {
    await finish(imported('a-2', { keys: [{ path: '.env', why: 'environment file', fix: 'trash' }], keysCount: 1 }))
    s.drop = { trashed: 1, cleaned: 1, failed: [], failedCount: 0 }
    await store().dropKeys(row('a-2').id)
    expect(s.dropped).toEqual(['a-2'])
    expect(row('a-2')).toMatchObject({ dropped: s.drop, dropping: false })
    await store().dropKeys(row('a-2').id)
    expect(s.dropped).toHaveLength(1)
  })

  it('a command that fails says so on the row', async () => {
    await finish(imported('a'))
    s.drop = new Error('LU only does this for a project it imported since the app was started.')
    await store().dropKeys(row('a').id)
    expect(row('a').dropped).toEqual({
      trashed: 0,
      cleaned: 0,
      failed: ['LU only does this for a project it imported since the app was started.'],
      failedCount: 1,
    })
  })

  it('nothing is asked for a row that was not imported', async () => {
    s.zips = [cand('/dl/a.zip')]
    await store().pickZips()
    await store().dropKeys(row('a').id)
    expect(s.dropped).toEqual([])
  })
})
