// Memory backups (fork addition): the dated snapshots of lib/memory-snapshots,
// with Back up now and a one-click Restore. Desktop app only.

import { useCallback, useEffect, useState } from 'react'
import { History, RotateCcw, Save } from 'lucide-react'
import { isTauri } from '../../api/backend'
import { MEMORY_SNAPSHOT_EVERY_MS, restoreMemorySnapshot, snapshotDate, snapshotMemory, tauriSnapshotBackend, type MemorySnapshotRow } from '../../lib/memory-snapshots'

export function MemorySnapshots() {
  const [rows, setRows] = useState<MemorySnapshotRow[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    tauriSnapshotBackend.list().then(setRows).catch(() => setRows([]))
  }, [])
  useEffect(() => { if (isTauri()) load() }, [load])
  if (!isTauri()) return null

  const backupNow = async () => {
    setBusy(true)
    try {
      const r = await snapshotMemory({ force: true })
      setMsg(r === 'empty' ? 'There is no memory to back up yet.' : 'Backed up.')
      load()
    } catch (e) {
      setMsg(`Backup failed. ${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  const restore = async (name: string) => {
    if (confirm !== name) { setConfirm(name); return }
    setConfirm(null)
    setBusy(true)
    try {
      await restoreMemorySnapshot(name)
      setMsg('Restored. Your memory from before the restore was backed up first, so you can go back.')
      load()
    } catch (e) {
      setMsg(`Restore failed, nothing was changed. ${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-1.5 pt-2 border-t border-white/[0.06]" data-testid="memory-snapshots">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[0.7rem] text-gray-700 dark:text-gray-300">
          <History size={11} /> Backups
        </span>
        <button
          onClick={() => { void backupNow() }}
          disabled={busy}
          className="flex items-center gap-1 px-2 py-0.5 rounded text-[0.6rem] border border-white/10 text-gray-500 hover:text-gray-300 disabled:opacity-50"
        >
          <Save size={10} /> Back up now
        </button>
      </div>
      <p className="text-[0.55rem] text-gray-500 leading-relaxed">
        A copy is saved {Math.round(MEMORY_SNAPSHOT_EVERY_MS / 60000) === 60 ? 'every hour' : 'regularly'} while the app runs, whenever your memory changed. The newest 30 are kept on this computer.
      </p>
      {rows.length === 0 ? (
        <p className="text-[0.55rem] text-gray-600">No backups yet.</p>
      ) : (
        <div className="max-h-[180px] overflow-y-auto scrollbar-thin space-y-0.5">
          {rows.map((r) => {
            const at = snapshotDate(r.name)
            return (
              <div key={r.name} className="flex items-center justify-between gap-2 px-1.5 py-0.5 rounded hover:bg-white/[0.03]">
                <span className="text-[0.6rem] text-gray-400 font-mono">
                  {at ? at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : r.name} · {Math.max(1, Math.round(r.bytes / 1024))} KB
                </span>
                <button
                  onClick={() => { void restore(r.name) }}
                  disabled={busy}
                  data-testid="memory-snapshot-restore"
                  className={`flex items-center gap-1 px-1.5 rounded text-[0.55rem] ${confirm === r.name ? 'text-red-400' : 'text-gray-500 hover:text-gray-300'} disabled:opacity-50`}
                >
                  <RotateCcw size={9} /> {confirm === r.name ? 'Replace current memory?' : 'Restore'}
                </button>
              </div>
            )
          })}
        </div>
      )}
      {msg && <p className="text-[0.6rem] text-gray-500 dark:text-gray-400">{msg}</p>}
    </div>
  )
}
