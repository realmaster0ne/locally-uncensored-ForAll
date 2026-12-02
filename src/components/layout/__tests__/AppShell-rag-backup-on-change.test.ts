/**
 * The desktop backup of the document vectors writes only on change (fork
 * change, December 2026).
 *
 * Before: every 30 seconds AppShell exported every vector from IndexedDB,
 * serialised the lot and sent it to `backup_rag_chunks`, changed or not. For a
 * hundred pages of documents that is about 8 MB of JSON, built on the UI
 * thread and written on the native main thread, twice a minute on an app
 * nobody is touching.
 *
 * Now AppShell goes through lib/rag-backup.ts, which the phone already used.
 * What that module does is tested in lib/__tests__/mobile-no-foreign-probes
 * .test.ts. This file reads the source, like AppShell-backup-triad.test.ts
 * next to it, so the old loop cannot quietly come back.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, '../AppShell.tsx'), 'utf8')
const start = src.indexOf('const doRagBackup = async () => {')
const body = src.slice(start, src.indexOf('// Migration: write onboarding marker', start))

describe('AppShell document vector backup', () => {
  it('finds the backup beat', () => {
    expect(start).toBeGreaterThan(0)
    expect(body.length).toBeGreaterThan(100)
  })

  it('goes through the change check, not through its own export', () => {
    expect(body).toContain("import('../../lib/rag-backup')")
    expect(body).toContain('backupRagChunksIfChanged()')
    expect(body).not.toContain('exportAllChunks')
    expect(body).not.toContain('JSON.stringify')
    expect(src).not.toContain("backendCall('backup_rag_chunks'")
  })

  it('writes the first backup of a session whatever it finds, and only that one', () => {
    expect(body).toMatch(/ragWrittenThisSession \? await backupRagChunksIfChanged\(\) : await backupRagChunksNow\(\)/)
    expect(body).toMatch(/if \(outcome === 'written'\) ragWrittenThisSession = true/)
  })

  it('keeps its spacing, also after a failed write', () => {
    expect(body).toContain('if (Date.now() - ragLastRun < 30_000) return')
    expect(body).toContain('ragLastRun = Date.now()')
    expect(src).toContain('setInterval(() => { void doRagBackup() }, 30_000)')
  })

  it('still restores what the backup holds, memory vectors included', () => {
    expect(src).toContain("backendCall<string | null>('restore_rag_chunks')")
    expect(src).toContain("const MEMORY_VECTORS_BACKUP_KEY = '__memory_vectors__'")
  })
})
