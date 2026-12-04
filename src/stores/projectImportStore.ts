// Import projects (fork addition): the window's state and the run.
//
// Not saved: a start of LU opens nothing by itself and remembers no list.
// The run lives here and not in the dialog, so closing the window does not
// end an import that copies; the Plugins row says that one is running and
// opens the window again.

import { create } from 'zustand'
import { importErrorText, projectImport } from '../api/project-import'
import {
  EMPTY_LIST,
  IMPORT_ON_LIST,
  IMPORT_STOPPED,
  addFolder,
  addRepository,
  addZips,
  clearDone,
  freshId,
  isOpenRow,
  isRunning,
  patchRow,
  removeGroup,
  removeRow,
  rowsToRun,
  setMode,
  tickAll,
  type FolderGroup,
  type ImportList,
  type ImportRow,
} from '../lib/project-import/project-import'

interface ProjectImportState {
  open: boolean
  list: ImportList
  /** What a pick or a check is busy with. */
  busy: 'folder' | 'zips' | 'address' | null
  /** Why the last pick or check failed. */
  error: string | null
  /** The repository field. */
  address: string
  /** Null until the answer is in. */
  gitInstalled: boolean | null
  /** The job that runs now. */
  job: string | null
  stopping: boolean
  show: () => void
  hide: () => void
  /** Ask again whether Git is there, after it was installed from the window. */
  recheckGit: () => void
  setAddress: (text: string) => void
  pickFolder: () => Promise<void>
  pickZips: () => Promise<void>
  addAddress: () => Promise<void>
  setMode: (groupId: string, mode: FolderGroup['mode']) => void
  toggle: (id: string) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  removeGroup: (groupId: string) => void
  tickAll: (ticked: boolean) => void
  clearDone: () => void
  start: () => Promise<void>
  stop: () => Promise<void>
  dropKeys: (id: string) => Promise<void>
}

export const useProjectImport = create<ProjectImportState>()((set, get) => {
  const patch = (id: string, change: Partial<ImportRow>) => set((s) => ({ list: patchRow(s.list, id, change) }))
  const rowOf = (id: string) => get().list.rows.find((r) => r.id === id)
  /** One pick or check at a time, and what it failed with stays to be read. */
  const busyWith = async (what: NonNullable<ProjectImportState['busy']>, work: () => Promise<void>) => {
    if (get().busy) return
    set({ busy: what, error: null })
    try {
      await work()
    } catch (e) {
      set({ error: importErrorText(e) })
    } finally {
      set({ busy: null })
    }
  }

  return {
    open: false,
    list: EMPTY_LIST,
    busy: null,
    error: null,
    address: '',
    gitInstalled: null,
    job: null,
    stopping: false,

    show: () => {
      set({ open: true })
      if (get().gitInstalled === null) get().recheckGit()
    },
    hide: () => set({ open: false }),
    recheckGit: () => {
      if (!projectImport().available()) return
      void projectImport().gitInstalled().then((installed) => set({ gitInstalled: installed }))
    },
    setAddress: (text) => set({ address: text, error: null }),

    pickFolder: () =>
      busyWith('folder', async () => {
        const picked = await projectImport().pickFolder()
        if (picked) set((s) => ({ list: addFolder(s.list, picked, freshId('folder')) }))
      }),

    pickZips: () =>
      busyWith('zips', async () => {
        const zips = await projectImport().pickZips()
        if (zips) set((s) => ({ list: addZips(s.list, zips, freshId('zip')) }))
      }),

    addAddress: async () => {
      const typed = get().address.trim()
      if (!typed) return
      await busyWith('address', async () => {
        const address = await projectImport().checkAddress(typed)
        const { list, added } = addRepository(get().list, address, freshId('git'))
        set({ list, address: added ? '' : typed, error: added ? null : IMPORT_ON_LIST })
      })
    },

    setMode: (groupId, mode) => set((s) => ({ list: setMode(s.list, groupId, mode) })),
    toggle: (id) => {
      const r = rowOf(id)
      if (r && isOpenRow(r) && !r.problem) patch(id, { ticked: !r.ticked })
    },
    rename: (id, name) => {
      const r = rowOf(id)
      if (r && isOpenRow(r)) patch(id, { name })
    },
    remove: (id) => {
      const r = rowOf(id)
      if (r && r.state !== 'running' && r.state !== 'queued') set((s) => ({ list: removeRow(s.list, id) }))
    },
    removeGroup: (groupId) => {
      const busy = get().list.rows.some((r) => r.group === groupId && (r.state === 'running' || r.state === 'queued'))
      if (!busy) set((s) => ({ list: removeGroup(s.list, groupId) }))
    },
    tickAll: (ticked) => set((s) => ({ list: tickAll(s.list, ticked) })),
    clearDone: () => set((s) => ({ list: clearDone(s.list) })),

    start: async () => {
      if (isRunning(get().list)) return
      const queue = rowsToRun(get().list)
      if (queue.length === 0) return
      set((s) => ({
        stopping: false,
        error: null,
        list: queue.reduce((list, r) => patchRow(list, r.id, { state: 'queued', error: null, progress: null, ticked: true }), s.list),
      }))
      const api = projectImport()
      const stopListening = await api.onProgress((p) => {
        const now = get()
        if (p.job !== now.job) return
        const running = now.list.rows.find((r) => r.state === 'running')
        if (running) set({ list: patchRow(now.list, running.id, { progress: p }) })
      })
      try {
        for (const queued of queue) {
          const now = rowOf(queued.id)
          if (!now || now.state !== 'queued') continue
          if (get().stopping) {
            patch(queued.id, { state: 'stopped' })
            continue
          }
          const job = freshId('import')
          set((s) => ({ job, list: patchRow(s.list, queued.id, { state: 'running' }) }))
          try {
            const result = await api.run(job, now.kind, now.source, now.name.trim())
            patch(queued.id, { state: 'done', result, name: result.name, progress: null })
          } catch (e) {
            const why = importErrorText(e)
            const stopped = why === IMPORT_STOPPED
            patch(queued.id, { state: stopped ? 'stopped' : 'failed', error: stopped ? null : why, progress: null })
          }
        }
      } finally {
        stopListening()
        set({ job: null, stopping: false })
      }
    },

    stop: async () => {
      if (!isRunning(get().list) || get().stopping) return
      const { job } = get()
      set({ stopping: true })
      if (job) {
        try {
          await projectImport().cancel(job)
        } catch {
          // The job answers for itself; the rows that wait are stopped by the run.
        }
      }
    },

    dropKeys: async (id) => {
      const r = rowOf(id)
      if (!r?.result || r.dropping || r.dropped) return
      patch(id, { dropping: true })
      try {
        const dropped = await projectImport().dropKeys(r.result.name)
        patch(id, { dropped, dropping: false })
      } catch (e) {
        patch(id, { dropped: { trashed: 0, cleaned: 0, failed: [importErrorText(e)], failedCount: 1 }, dropping: false })
      }
    },
  }
})
