// Import projects (fork addition): the six commands of
// src-tauri/src/commands/project_import.rs behind one object, so a test or a
// look in a browser can put a stand-in where the desktop app's commands are.
//
// A folder or a zip is named by the system's own dialog, never by the page:
// the commands refuse a path that was not picked there.

import { backendCall, checkGitInstalled, isTauri } from './backend'
// From the leaf: a test that stands in for api/backend need not know phones.
import { isMobile } from '../lib/device-kind'
import type {
  Candidate,
  Dropped,
  GitAddress,
  ImportKind,
  ImportProgress,
  Imported,
  PickedFolder,
} from '../lib/project-import/project-import'

/** The event a running import reports on. */
export const PROJECT_IMPORT_PROGRESS = 'project-import-progress'

export interface ProjectImportBackend {
  /** Whether projects can be imported here at all. */
  available: () => boolean
  /** The system's folder dialog. Null when it was closed. */
  pickFolder: () => Promise<PickedFolder | null>
  /** The system's file dialog for zips. Null when it was closed. */
  pickZips: () => Promise<Candidate[] | null>
  checkAddress: (address: string) => Promise<GitAddress>
  run: (job: string, kind: ImportKind, source: string, name: string) => Promise<Imported>
  cancel: (job: string) => Promise<void>
  dropKeys: (name: string) => Promise<Dropped>
  /** Live progress. Resolves to the function that stops listening. */
  onProgress: (handler: (p: ImportProgress) => void) => Promise<() => void>
  gitInstalled: () => Promise<boolean>
}

const desktop: ProjectImportBackend = {
  // The commands are built into the desktop app only: a phone has no folder
  // dialog and no Git.
  available: () => isTauri() && !isMobile(),
  pickFolder: () => backendCall<PickedFolder | null>('project_import_pick_folder'),
  pickZips: () => backendCall<Candidate[] | null>('project_import_pick_zips'),
  checkAddress: (address) => backendCall<GitAddress>('project_import_check_git', { address }),
  run: (job, kind, source, name) => backendCall<Imported>('project_import_run', { job, kind, source, name }),
  cancel: async (job) => {
    await backendCall('project_import_cancel', { job })
  },
  dropKeys: (name) => backendCall<Dropped>('project_import_drop_keys', { name }),
  onProgress: async (handler) => {
    try {
      const { listen } = await import('@tauri-apps/api/event')
      return await listen<ImportProgress>(PROJECT_IMPORT_PROGRESS, (event) => handler(event.payload))
    } catch {
      return () => {}
    }
  },
  gitInstalled: async () => {
    try {
      return (await checkGitInstalled()).installed
    } catch {
      // Not knowing is no reason to hide the field: a clone says so itself.
      return true
    }
  },
}

let current: ProjectImportBackend = desktop

/** The backend every import goes through. */
export function projectImport(): ProjectImportBackend {
  return current
}

/** Put a stand-in in place of the desktop app's commands; null puts them back. */
export function setProjectImportBackend(next: ProjectImportBackend | null): void {
  current = next ?? desktop
}

/** What a failed command said, as text. A Tauri command rejects with a plain string. */
export function importErrorText(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  return 'The import did not answer.'
}
