// Memory snapshots (fork addition): dated copies of the agent memory, kept on
// disk by commands/memory_snapshots.rs (newest 30), restorable in one click.
//
// What is copied is the memory store exactly as it is persisted, so a restore
// goes back in through the store's own migrate and checks (persist.rehydrate)
// instead of a hand-written setState. Before a restore the current state is
// snapshotted too, so a restore can itself be undone.

import { backendCall, isTauri } from '../api/backend'
import { memoryPersistence } from './memory-persistence'
import { useMemoryStore } from '../stores/memoryStore'

export const MEMORY_KEY = 'locally-uncensored-memory'
/** Automatic snapshot cadence while the app runs (only when memory changed). */
export const MEMORY_SNAPSHOT_EVERY_MS = 60 * 60 * 1000
const LAST_HASH_KEY = 'lu-memory-snapshot-hash'

export interface MemorySnapshotRow { name: string; bytes: number }

export interface SnapshotBackend {
  write: (data: string) => Promise<string>
  list: () => Promise<MemorySnapshotRow[]>
  read: (name: string) => Promise<string>
}

export const tauriSnapshotBackend: SnapshotBackend = {
  write: (data) => backendCall<string>('memory_snapshot_write', { data }),
  list: () => backendCall<MemorySnapshotRow[]>('memory_snapshot_list'),
  read: (name) => backendCall<string>('memory_snapshot_read', { name }),
}

/** A cheap, stable fingerprint, to skip snapshots of an unchanged memory. */
export function fingerprint(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return `${s.length}:${(h >>> 0).toString(16)}`
}

/** "memory-20261201-061500-123.json" → a Date, or null. */
export function snapshotDate(name: string): Date | null {
  const m = name.match(/^memory-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-\d{3}\.json$/)
  if (!m) return null
  const [, y, mo, d, h, mi, s] = m.map(Number)
  return new Date(y, mo - 1, d, h, mi, s)
}

/** How many memories a persisted blob holds (for the list), or null. */
export function memoryCount(raw: string): number | null {
  try {
    const st = (JSON.parse(raw) as { state?: { entries?: unknown[]; localEntries?: unknown[] } }).state
    const n = (Array.isArray(st?.localEntries) ? st.localEntries.length : 0) || (Array.isArray(st?.entries) ? st.entries.length : 0)
    return n
  } catch { return null }
}

async function readRaw(): Promise<string | null> {
  const v = await memoryPersistence.getItem(MEMORY_KEY)
  return typeof v === 'string' ? v : null
}

/** Write a snapshot when the memory changed since the last one (or `force`). */
export async function snapshotMemory(opts: { force?: boolean; backend?: SnapshotBackend; storage?: Pick<Storage, 'getItem' | 'setItem'> } = {}): Promise<'written' | 'unchanged' | 'empty'> {
  const backend = opts.backend ?? tauriSnapshotBackend
  const storage = opts.storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
  const raw = await readRaw()
  if (!raw) return 'empty'
  const fp = fingerprint(raw)
  let last: string | null = null
  try { last = storage?.getItem(LAST_HASH_KEY) ?? null } catch { /* private window */ }
  if (!opts.force && last === fp) return 'unchanged'
  await backend.write(raw)
  try { storage?.setItem(LAST_HASH_KEY, fp) } catch { /* next time writes again */ }
  return 'written'
}

/** Put a snapshot back. The current memory is snapshotted first. */
export async function restoreMemorySnapshot(name: string, backend: SnapshotBackend = tauriSnapshotBackend): Promise<void> {
  const raw = await backend.read(name)
  // Refuse a damaged file, and one that is no memory store, before touching
  // anything: a blob without `state` hydrates as "nothing saved", and the next
  // start would come up with an empty memory.
  const parsed = JSON.parse(raw) as { state?: unknown } | null
  if (!parsed || typeof parsed !== 'object' || !parsed.state || typeof parsed.state !== 'object' || Array.isArray(parsed.state)) {
    throw new Error('This file is not a memory backup.')
  }
  // If this copy cannot be written, the restore does not happen either.
  await snapshotMemory({ force: true, backend })
  memoryPersistence.setItem(MEMORY_KEY, raw)
  await useMemoryStore.persist.rehydrate()
  // A memory that came back was deleted or rewritten since, and its search
  // vector went with it: recall by meaning would not find it until somebody
  // pressed the re-embed button in Settings. Fill the gaps now, in the
  // background; the call embeds only what is missing or out of date.
  void Promise.resolve().then(() => useMemoryStore.getState().ensureMemoryEmbeddings()).catch(() => {})
}

let timer: ReturnType<typeof setInterval> | null = null

/** Start the automatic snapshots: one shortly after start, then hourly. */
export function startMemorySnapshots(): void {
  if (timer || !isTauri()) return
  const tick = () => { void snapshotMemory().catch(() => {}) }
  setTimeout(tick, 30_000)
  timer = setInterval(tick, MEMORY_SNAPSHOT_EVERY_MS)
}
