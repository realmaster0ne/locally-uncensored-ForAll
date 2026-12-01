import type { Connect } from 'vite'
import type { RouteMount } from './routes'

/**
 * Memory snapshots (fork addition) live in the desktop app's data folder and
 * are written by Rust (commands/memory_snapshots.rs). The plain vite dev
 * server has no such folder, so it answers with the same honest 501 + JSON
 * body as the other desktop-only stubs. The Backups list only renders in the
 * desktop app anyway; this is the backstop for any other caller.
 */
export function registerMemorySnapshotStubs(routes: RouteMount): void {
  const BODY = JSON.stringify({
    error: 'Memory backups are only available in the desktop app.',
    devModeOnly: true,
  })
  const stub: Connect.SimpleHandleFunction = (_req, res) => {
    res.writeHead(501, { 'Content-Type': 'application/json' })
    res.end(BODY)
  }
  for (const path of ['/local-api/memory-snapshot-write', '/local-api/memory-snapshot-list', '/local-api/memory-snapshot-read']) {
    routes.use(path, stub)
  }
}
