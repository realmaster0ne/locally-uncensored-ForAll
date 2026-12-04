// @vitest-environment jsdom
/**
 * Import projects (fork addition): the window the Plugins row opens.
 * Everything a person does to an import is a control here, and a stand-in
 * sits where the desktop app's commands are (setProjectImportBackend).
 *
 * Run: npx vitest run src/components/import/__tests__/project-import-dialog.test.tsx
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { setProjectImportBackend, type ProjectImportBackend } from '../../../api/project-import'
import { useProjectImport } from '../../../stores/projectImportStore'
import { useCodexStore } from '../../../stores/codexStore'
import { useChatStore } from '../../../stores/chatStore'
import { useUIStore } from '../../../stores/uiStore'
import { CODEX_WORKDIR_LOCK_TITLE } from '../../../lib/codex-workdir'
import {
  EMPTY_LIST,
  IMPORT_EMPTY,
  IMPORT_FROM_AGENT,
  IMPORT_GOES_ON,
  IMPORT_INTRO,
  IMPORT_KEYS_WHY,
  IMPORT_NOT_HERE,
  IMPORT_NO_GIT,
  IMPORT_PRIVATE_HINT,
  IMPORT_STOPPED,
  IMPORT_WHERE,
  type Candidate,
  type Dropped,
  type ImportProgress,
  type Imported,
  type PickedFolder,
} from '../../../lib/project-import/project-import'
import { ProjectImportDialog, ProjectImportPanel } from '../ProjectImportDialog'
import { ProjectImportHost } from '../ProjectImportHost'

const q = (id: string) => document.querySelector(`[data-testid="project-import-${id}"]`) as HTMLElement | null
const all = (id: string) => [...document.querySelectorAll(`[data-testid="project-import-${id}"]`)] as HTMLElement[]
const text = () => document.body.textContent ?? ''

const sizes = { files: 40, bytes: 2 * 1024 * 1024, leftOut: [{ name: 'node_modules', count: 2 }], links: 1, capped: false }
const cand = (source: string, extra: Partial<Candidate> = {}): Candidate => ({
  source,
  name: source.split('/').pop()!.replace(/\.zip$/, ''),
  sizes,
  mark: 'package.json',
  problem: null,
  ...extra,
})
const holder = (source: string, parts: string[], extra: Partial<PickedFolder['reading']> = {}): PickedFolder => ({
  label: source.split('/').pop()!,
  reading: { whole: cand(source), parts: parts.map((p) => cand(`${source}/${p}`)), moreParts: 0, suggestParts: parts.length > 0, ...extra },
})
const imported = (name: string, extra: Partial<Imported> = {}): Imported => ({
  name,
  path: `/work/agent-space/${name}`,
  files: 38,
  bytes: 2 * 1024 * 1024,
  leftOut: [{ name: 'node_modules', count: 2 }],
  links: 1,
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

const s = {
  here: true,
  git: true,
  folder: null as PickedFolder | null,
  zips: null as Candidate[] | null,
  addressFails: null as string | null,
  runs: [] as Run[],
  cancelled: [] as string[],
  listen: null as ((p: ImportProgress) => void) | null,
  dropped: [] as string[],
  drop: null as Dropped | null,
}

const backend: ProjectImportBackend = {
  available: () => s.here,
  pickFolder: async () => s.folder,
  pickZips: async () => s.zips,
  checkAddress: async (address) => {
    if (s.addressFails) throw s.addressFails
    return { url: `${address}.git`, name: address.split('/').pop()! }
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
    return s.drop ?? { trashed: 2, cleaned: 1, failed: [], failedCount: 0 }
  },
  onProgress: async (handler) => {
    s.listen = handler
    return () => {
      s.listen = null
    }
  },
  gitInstalled: async () => s.git,
}

beforeEach(() => {
  Object.assign(s, { here: true, git: true, folder: null, zips: null, addressFails: null, runs: [], cancelled: [], listen: null, dropped: [], drop: null })
  setProjectImportBackend(backend)
  useProjectImport.setState({
    open: false, list: EMPTY_LIST, busy: null, error: null, address: '', gitInstalled: null, job: null, stopping: false,
  })
  useCodexStore.setState({ workingDirectory: '', chatMode: 'lu', sendsInFlight: 0, threads: {} })
  useChatStore.setState({ conversations: [], activeConversationId: null })
  useUIStore.setState({ currentView: 'settings' })
})
afterEach(() => {
  cleanup()
  setProjectImportBackend(null)
})

const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull()
  await act(async () => { fireEvent.click(el!) })
}
/** The window with Git asked for, as `show` leaves it. */
const shown = async () => {
  await act(async () => { useProjectImport.getState().show() })
  render(createElement(ProjectImportPanel))
  await waitFor(() => expect(useProjectImport.getState().gitInstalled).not.toBeNull())
}
const answer = async (at: number, result: Imported) => {
  await act(async () => { s.runs[at].answer(result) })
}

describe('where it can be used', () => {
  it('a browser says that it needs the desktop app, and offers nothing', async () => {
    s.here = false
    await act(async () => { useProjectImport.getState().show() })
    render(createElement(ProjectImportPanel))
    expect(q('not-here')!.textContent).toBe(IMPORT_NOT_HERE)
    for (const id of ['pick-folder', 'pick-zips', 'address', 'start', 'empty']) expect(q(id), id).toBeNull()
  })

  it('the desktop app says what it does and offers the three ways in', async () => {
    await shown()
    for (const line of [IMPORT_INTRO, IMPORT_FROM_AGENT, IMPORT_WHERE, IMPORT_PRIVATE_HINT, IMPORT_EMPTY]) expect(text()).toContain(line)
    expect(q('pick-folder')!.textContent).toContain('Choose a folder')
    expect(q('pick-zips')!.textContent).toContain('Choose zip files')
    expect(q('address')!.getAttribute('aria-label')).toBe('The address of a repository')
    expect(q('not-here')).toBeNull()
    // Nothing to start, nothing to stop.
    expect(q('start')).toBeNull()
    expect(q('stop')).toBeNull()
  })

  it('without Git the address field is closed, with the reason and the button that installs it', async () => {
    s.git = false
    await shown()
    expect((q('address') as HTMLInputElement).disabled).toBe(true)
    expect((q('add-address') as HTMLButtonElement).disabled).toBe(true)
    expect(q('no-git')!.textContent).toContain(IMPORT_NO_GIT)
    expect(q('no-git')!.textContent).toContain('Install Git')
    expect(text()).not.toContain(IMPORT_PRIVATE_HINT)
    // Folders and zips work without it.
    expect((q('pick-folder') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('putting things on the list', () => {
  it('a folder that holds projects lists them, and can be read as one project', async () => {
    s.folder = holder('/work/all', ['api', 'shop'])
    await shown()
    await click(q('pick-folder'))
    expect(q('empty')).toBeNull()
    expect(q('folder')!.textContent).toContain('all')
    expect(all('name').map((el) => (el as HTMLInputElement).value)).toEqual(['api', 'shop'])
    expect(q('mode-parts')!.textContent).toBe('Each folder inside (2)')
    expect(q('mode-parts')!.getAttribute('aria-pressed')).toBe('true')
    expect(q('mode-whole')!.getAttribute('aria-pressed')).toBe('false')
    expect(q('start')!.textContent).toBe('Import 2 projects')
    await click(q('mode-whole'))
    expect(all('name').map((el) => (el as HTMLInputElement).value)).toEqual(['all'])
    expect(q('start')!.textContent).toBe('Import 1 project')
  })

  it('a pick that takes a while shows on its button, and the other way in waits', async () => {
    let chosen: (picked: PickedFolder | null) => void = () => {}
    setProjectImportBackend({ ...backend, pickFolder: () => new Promise((resolve) => { chosen = resolve }) })
    await shown()
    await click(q('pick-folder'))
    expect(q('pick-folder')!.getAttribute('aria-busy')).toBe('true')
    expect(q('pick-folder')!.querySelector('.animate-spin')).not.toBeNull()
    expect(q('pick-zips')!.getAttribute('aria-busy')).toBe('false')
    expect(q('pick-zips')!.querySelector('.animate-spin')).toBeNull()
    for (const id of ['pick-folder', 'pick-zips']) expect((q(id) as HTMLButtonElement).disabled, id).toBe(true)

    await act(async () => { chosen(holder('/work/all', ['api'])) })
    expect(q('pick-folder')!.getAttribute('aria-busy')).toBe('false')
    expect(q('pick-folder')!.querySelector('.animate-spin')).toBeNull()
    expect((q('pick-zips') as HTMLButtonElement).disabled).toBe(false)
    expect(all('row')).toHaveLength(1)
  })

  it('a row says what was found and what stays out', async () => {
    s.zips = [cand('/dl/shop.zip')]
    await shown()
    await click(q('pick-zips'))
    const row = q('row')!
    expect(row.getAttribute('data-state')).toBe('ready')
    expect(row.textContent).toContain('Zip · /dl/shop.zip')
    expect(q('facts')!.textContent).toBe('40 files · 2 MB · package.json')
    expect(row.textContent).toContain('Stays out: node_modules (2)')
    expect(row.textContent).toContain('1 link is not copied.')
    expect((q('tick') as HTMLInputElement).checked).toBe(true)
    expect(q('tick')!.getAttribute('aria-label')).toBe('Import shop')
  })

  it('folders that are not listed are named', async () => {
    s.folder = holder('/work/all', ['api'], { moreParts: 12 })
    await shown()
    await click(q('pick-folder'))
    expect(q('more-parts')!.textContent).toBe('12 more folders are in there and not listed. Choose them one at a time.')
  })

  it('a row that cannot be imported says why, and its tick and name are closed', async () => {
    s.zips = [cand('/dl/broken.zip', { problem: 'This zip could not be read.' }), cand('/dl/shop.zip')]
    await shown()
    await click(q('pick-zips'))
    expect(q('problem')!.textContent).toBe('This zip could not be read.')
    expect((all('tick')[0] as HTMLInputElement).disabled).toBe(true)
    expect((all('tick')[0] as HTMLInputElement).checked).toBe(false)
    expect((all('name')[0] as HTMLInputElement).disabled).toBe(true)
    expect(q('start')!.textContent).toBe('Import 1 project')
  })

  it('a typed address goes on the list by Add, and a refused one says why', async () => {
    await shown()
    expect((q('add-address') as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { fireEvent.change(q('address')!, { target: { value: 'https://github.com/alice/shop' } }) })
    await click(q('add-address'))
    expect((q('address') as HTMLInputElement).value).toBe('')
    expect(q('row')!.textContent).toContain('Repository · https://github.com/alice/shop.git')
    expect(q('facts')!.textContent).toBe('Cloned with its history')

    s.addressFails = 'This is not the address of a repository.'
    await act(async () => { fireEvent.change(q('address')!, { target: { value: 'nonsense' } }) })
    await click(q('add-address'))
    expect(q('error')!.textContent).toBe('This is not the address of a repository.')
    expect(q('error')!.getAttribute('role')).toBe('alert')
    expect(all('row')).toHaveLength(1)
  })

  it('a tick, a name, and a row taken off change what a start takes', async () => {
    s.zips = [cand('/dl/a.zip'), cand('/dl/b.zip'), cand('/dl/c.zip')]
    await shown()
    await click(q('pick-zips'))
    expect(q('start')!.textContent).toBe('Import 3 projects')
    await click(all('tick')[0])
    expect(q('start')!.textContent).toBe('Import 2 projects')
    await act(async () => { fireEvent.change(all('name')[1], { target: { value: '' } }) })
    expect(q('start')!.textContent).toBe('Import 1 project')
    await click(all('remove')[2])
    expect(all('row')).toHaveLength(2)
    expect((q('start') as HTMLButtonElement).disabled).toBe(true)
    expect(q('start')!.textContent).toBe('Import')
    await click(q('tick-all'))
    expect((all('tick')[0] as HTMLInputElement).checked).toBe(true)
    expect(q('tick-all')!.textContent).toBe('Untick all')
  })
})

describe('a run', () => {
  const twoZips = async () => {
    s.zips = [cand('/dl/a.zip'), cand('/dl/b.zip')]
    await shown()
    await click(q('pick-zips'))
    await click(q('start'))
    await waitFor(() => expect(s.runs).toHaveLength(1))
  }

  it('shows where it stands, how far it is, and that the window can be closed', async () => {
    await twoZips()
    expect(all('row').map((r) => r.getAttribute('data-state'))).toEqual(['running', 'queued'])
    expect(all('state').map((p) => p.textContent)).toEqual(['Starting', 'Waiting for its turn'])
    expect(q('goes-on')!.textContent).toBe(IMPORT_GOES_ON)
    expect(q('start')).toBeNull()
    expect(q('stop')!.textContent).toContain('Stop')
    // A row that runs or waits is held: no tick to change, no name to type, no way off the list.
    // The one that runs shows a mark where its tick stood.
    expect(all('row')[0].querySelector('[data-testid="project-import-mark-running"]')).not.toBeNull()
    expect(all('row')[0].querySelector('[data-testid="project-import-tick"]')).toBeNull()
    expect(all('tick')).toHaveLength(1)
    expect((all('tick')[0] as HTMLInputElement).disabled).toBe(true)
    expect(all('name').map((n) => n.tagName)).toEqual(['P', 'P'])
    expect(all('remove')).toHaveLength(0)

    await act(async () => {
      s.listen!({ job: s.runs[0].job, phase: 'unpack', files: 10, totalFiles: 40, bytes: 250, totalBytes: 1000, note: '' })
    })
    expect(all('state')[0].textContent).toBe('Unpacking 10 of 40 files')
    const bar = document.querySelector('[role="progressbar"]')!
    expect(bar.getAttribute('aria-valuenow')).toBe('25')
    expect(bar.getAttribute('aria-label')).toBe('Importing a')
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('25%')
  })

  it('a finished row says where it is, and the list says how it went', async () => {
    await twoZips()
    await answer(0, imported('a-2', { notes: ['This zip held a Git history (.git). It was left out.'] }))
    await waitFor(() => expect(s.runs).toHaveLength(2))
    await act(async () => { s.runs[1].refuse('There is not enough room on the disk.') })
    await waitFor(() => expect(q('stop')).toBeNull())
    expect(all('row').map((r) => r.getAttribute('data-state'))).toEqual(['done', 'failed'])
    // What is there has a mark and no tick; what failed keeps its tick, to be tried again or not.
    expect(all('row')[0].querySelector('[data-testid="project-import-mark-done"]')).not.toBeNull()
    expect(all('row')[0].querySelector('[data-testid="project-import-tick"]')).toBeNull()
    expect((all('row')[1].querySelector('[data-testid="project-import-tick"]') as HTMLInputElement).disabled).toBe(false)
    expect(all('state')[0].textContent).toBe('In the workspace as a-2 · 38 files · 2 MB')
    expect(all('name')[0].textContent).toBe('a-2')
    expect(q('note')!.textContent).toBe('This zip held a Git history (.git). It was left out.')
    expect(all('state')[1].textContent).toBe('There is not enough room on the disk.')
    expect(all('state')[1].className).toContain('text-red-600')
    expect(all('state')[0].className).not.toContain('text-red-600')
    expect(q('summary')!.textContent).toBe('1 imported · 1 failed')
    expect(q('goes-on')).toBeNull()
    // The failed one is ticked still: the button offers it again.
    expect(q('start')!.textContent).toBe('Import 1 project')
    await click(q('clear'))
    expect(all('row').map((r) => r.getAttribute('data-state'))).toEqual(['failed'])
  })

  it('Stop asks once, and the rows say that nothing was imported', async () => {
    await twoZips()
    await click(q('stop'))
    expect(s.cancelled).toEqual([s.runs[0].job])
    expect(q('stop')!.textContent).toContain('Stopping')
    expect((q('stop') as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { s.runs[0].refuse(IMPORT_STOPPED) })
    await waitFor(() => expect(q('stop')).toBeNull())
    expect(all('state').map((p) => p.textContent)).toEqual([IMPORT_STOPPED, IMPORT_STOPPED])
    expect(s.runs).toHaveLength(1)
    expect(q('summary')!.textContent).toBe('2 stopped')
  })
})

describe('a finished import', () => {
  const finish = async (result: Imported) => {
    s.zips = [cand('/dl/shop.zip')]
    await shown()
    await click(q('pick-zips'))
    await click(q('start'))
    await waitFor(() => expect(s.runs).toHaveLength(1))
    await answer(0, result)
    await waitFor(() => expect(q('open')).not.toBeNull())
  }
  const keys = [
    { path: '.env', why: 'environment file', fix: 'trash' as const },
    { path: '.git/config', why: 'a sign-in inside the address of its remote', fix: 'clean' as const },
  ]

  it('names the files that did not make it', async () => {
    await finish(imported('shop', { missing: ['data/locked.db'], missingCount: 1 }))
    expect(q('missing')!.textContent).toBe('1 file could not be copied and is missing in the copy: data/locked.db')
    expect(q('missing')!.className).toContain('text-red-600')
    expect(q('keys')).toBeNull()
  })

  it('lists the files that usually hold keys, says why it matters, and takes them out on a click', async () => {
    await finish(imported('shop', { keys, keysCount: 3 }))
    const block = q('keys')!
    expect(block.textContent).toContain('3 files in this copy usually hold passwords or keys.')
    expect(block.textContent).toContain(IMPORT_KEYS_WHY)
    expect(all('key').map((li) => li.textContent)).toEqual([
      '.env · environment file · goes to the Trash',
      '.git/config · a sign-in inside the address of its remote · the sign-in is taken out, the file stays',
    ])
    expect(block.textContent).toContain('and 1 more, which is taken out with them')
    expect(s.dropped).toEqual([])
    await click(q('drop-keys'))
    await waitFor(() => expect(q('dropped')).not.toBeNull())
    expect(s.dropped).toEqual(['shop'])
    expect(q('dropped')!.textContent).toBe('LU moved 2 files to the Trash and took the sign-in out of 1 file.')
    expect(q('dropped')!.className).not.toContain('text-red-600')
    expect(q('keys')).toBeNull()
  })

  it('says which files could not be taken out', async () => {
    s.drop = { trashed: 1, cleaned: 0, failed: ['deploy.pem: the Trash refused it'], failedCount: 1 }
    await finish(imported('shop', { keys, keysCount: 2 }))
    await click(q('drop-keys'))
    await waitFor(() => expect(q('dropped')).not.toBeNull())
    expect(q('dropped')!.textContent).toBe('LU moved 1 file to the Trash. Left as they were: deploy.pem: the Trash refused it')
    expect(q('dropped')!.className).toContain('text-red-600')
  })

  it('Open in Code makes it the folder of the Code tab, goes there and closes the window', async () => {
    await finish(imported('shop'))
    expect(useProjectImport.getState().open).toBe(true)
    await click(q('open'))
    expect(useCodexStore.getState().workingDirectory).toBe('/work/agent-space/shop')
    expect(useCodexStore.getState().chatMode).toBe('codex')
    expect(useUIStore.getState().currentView).toBe('chat')
    expect(useProjectImport.getState().open).toBe(false)
    // No conversation is made for it.
    expect(useChatStore.getState().conversations).toEqual([])
  })

  it('Open in Code waits while a coding run uses the folder, and says so under the button', async () => {
    await finish(imported('shop'))
    expect(q('open-held')).toBeNull()
    await act(async () => { useCodexStore.setState({ sendsInFlight: 1 }) })
    expect((q('open') as HTMLButtonElement).disabled).toBe(true)
    expect(q('open-held')!.textContent).toBe(CODEX_WORKDIR_LOCK_TITLE.run)
    await act(async () => { fireEvent.click(q('open')!) })
    expect(useCodexStore.getState().workingDirectory).toBe('')
  })
})

describe('the window itself', () => {
  it('is a dialog named Import projects, drawn only while it is open', async () => {
    render(createElement(ProjectImportDialog))
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => { useProjectImport.getState().show() })
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull())
    const dialog = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)!.textContent).toBe('Import projects')
    expect(q('pick-folder')).not.toBeNull()
  })

  it('loads the first time it is opened, and an import outlives a closed window', async () => {
    render(createElement(ProjectImportHost))
    expect(document.body.textContent).toBe('')
    s.zips = [cand('/dl/a.zip')]
    await act(async () => { useProjectImport.getState().show() })
    await waitFor(() => expect(q('pick-zips')).not.toBeNull())
    await click(q('pick-zips'))
    await click(q('start'))
    await waitFor(() => expect(s.runs).toHaveLength(1))
    await act(async () => { useProjectImport.getState().hide() })
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull())
    await answer(0, imported('a'))
    await waitFor(() => expect(useProjectImport.getState().list.rows[0].state).toBe('done'))
    await act(async () => { useProjectImport.getState().show() })
    await waitFor(() => expect(q('state')).not.toBeNull())
    expect(q('state')!.textContent).toBe('In the workspace as a · 38 files · 2 MB')
  })
})
