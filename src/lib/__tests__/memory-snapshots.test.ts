import { beforeEach, describe, expect, it, vi } from 'vitest'

const idb = vi.hoisted(() => {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v) },
    removeItem: (k: string) => { m.delete(k) },
  }
})
vi.mock('../idbStorage', async (original) => ({
  ...(await original<typeof import('../idbStorage')>()),
  idbStorage: idb,
}))
import { fingerprint, memoryCount, restoreMemorySnapshot, snapshotDate, snapshotMemory, MEMORY_KEY, type SnapshotBackend } from '../memory-snapshots'
import { memoryPersistence } from '../memory-persistence'
import { useMemoryStore } from '../../stores/memoryStore'

function fakeBackend() {
  const files = new Map<string, string>()
  let n = 0
  const b: SnapshotBackend & { files: typeof files } = {
    files,
    write: async (data) => { const name = `memory-20261201-0600${String(n).padStart(2, '0')}-000.json`; n++; files.set(name, data); return name },
    list: async () => [...files.keys()].reverse().map((name) => ({ name, bytes: files.get(name)!.length })),
    read: async (name) => { const v = files.get(name); if (v === undefined) throw new Error('missing'); return v },
  }
  return b
}
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } } }
const blob = (texts: string[]) => JSON.stringify({ state: { localEntries: texts.map((t, i) => ({ id: String(i), content: t })) }, version: 1 })

beforeEach(async () => { memoryPersistence.removeItem(MEMORY_KEY) })

describe('memory snapshots', () => {
  it('writes only when the memory changed, unless forced', async () => {
    const b = fakeBackend(); const st = mem()
    expect(await snapshotMemory({ backend: b, storage: st })).toBe('empty')
    memoryPersistence.setItem(MEMORY_KEY, blob(['a']))
    expect(await snapshotMemory({ backend: b, storage: st })).toBe('written')
    expect(await snapshotMemory({ backend: b, storage: st })).toBe('unchanged')
    expect(await snapshotMemory({ backend: b, storage: st, force: true })).toBe('written')
    memoryPersistence.setItem(MEMORY_KEY, blob(['a', 'b']))
    expect(await snapshotMemory({ backend: b, storage: st })).toBe('written')
    expect(b.files.size).toBe(3)
  })

  it('restore backs up the current memory first and refuses a damaged file', async () => {
    const b = fakeBackend()
    memoryPersistence.setItem(MEMORY_KEY, blob(['old']))
    const name = await b.write(blob(['old']))
    memoryPersistence.setItem(MEMORY_KEY, blob(['new']))
    // The store's own rehydrate (migrate + checks) reads it back in.
    const rehydrate = vi.spyOn(useMemoryStore.persist, 'rehydrate').mockResolvedValue()
    await restoreMemorySnapshot(name, b)
    expect(rehydrate).toHaveBeenCalledTimes(1)
    expect(await memoryPersistence.getItem(MEMORY_KEY)).toBe(blob(['old']))
    expect([...b.files.values()]).toContain(blob(['new']))
    b.files.set('memory-20261201-069999-000.json', '{broken')
    const before = await memoryPersistence.getItem(MEMORY_KEY)
    await expect(restoreMemorySnapshot('memory-20261201-069999-000.json', b)).rejects.toThrow()
    expect(await memoryPersistence.getItem(MEMORY_KEY)).toBe(before)
  })

  it('refuses a file that is JSON but no memory store, and leaves everything as it was', async () => {
    const b = fakeBackend()
    memoryPersistence.setItem(MEMORY_KEY, blob(['mine']))
    const rehydrate = vi.spyOn(useMemoryStore.persist, 'rehydrate').mockResolvedValue()
    rehydrate.mockClear()
    for (const [i, bad] of ['{"n":1}', '[]', 'null', '"text"', '{"state":[]}', '{"state":null}'].entries()) {
      const name = `memory-20261201-07000${i}-000.json`
      b.files.set(name, bad)
      const files = b.files.size
      await expect(restoreMemorySnapshot(name, b)).rejects.toThrow('not a memory backup')
      // No copy "of before the restore" either: there was no restore.
      expect(b.files.size).toBe(files)
    }
    expect(await memoryPersistence.getItem(MEMORY_KEY)).toBe(blob(['mine']))
    expect(rehydrate).not.toHaveBeenCalled()
  })

  it('after a restore the memories that came back get their search vectors again', async () => {
    const b = fakeBackend()
    memoryPersistence.setItem(MEMORY_KEY, blob(['now']))
    const name = await b.write(blob(['then']))
    vi.spyOn(useMemoryStore.persist, 'rehydrate').mockResolvedValue()
    // An embedding run that takes as long as the test lets it.
    let finish: (n: number) => void = () => {}
    let finished = false
    const ensure = vi.fn(() => new Promise<number>((resolve) => { finish = (n) => { finished = true; resolve(n) } }))
    const before = useMemoryStore.getState().ensureMemoryEmbeddings
    useMemoryStore.setState({ ensureMemoryEmbeddings: ensure })
    try {
      await restoreMemorySnapshot(name, b)
      await new Promise((r) => setTimeout(r, 0))
      expect(ensure).toHaveBeenCalledTimes(1)
      // In the background: the restore is over while the embedding still runs.
      expect(finished).toBe(false)
      finish(1)
    } finally {
      useMemoryStore.setState({ ensureMemoryEmbeddings: before })
    }
  })

  it('a failing embedding run does not undo or fail the restore', async () => {
    const b = fakeBackend()
    memoryPersistence.setItem(MEMORY_KEY, blob(['now']))
    const name = await b.write(blob(['then']))
    vi.spyOn(useMemoryStore.persist, 'rehydrate').mockResolvedValue()
    const before = useMemoryStore.getState().ensureMemoryEmbeddings
    useMemoryStore.setState({ ensureMemoryEmbeddings: async () => { throw new Error('no embedding model') } })
    try {
      await expect(restoreMemorySnapshot(name, b)).resolves.toBeUndefined()
      await new Promise((r) => setTimeout(r, 0))
      expect(await memoryPersistence.getItem(MEMORY_KEY)).toBe(blob(['then']))
    } finally {
      useMemoryStore.setState({ ensureMemoryEmbeddings: before })
    }
  })

  it('reads dates, counts and fingerprints', () => {
    expect(snapshotDate('memory-20261201-061530-123.json')?.getMinutes()).toBe(15)
    expect(snapshotDate('nope.json')).toBeNull()
    expect(memoryCount(blob(['a', 'b']))).toBe(2)
    expect(fingerprint('abc')).not.toBe(fingerprint('abd'))
  })
})
