import { Suspense, lazy, useState } from 'react'
import { useProjectImport } from '../../stores/projectImportStore'

// The Import projects window (fork addition) in a chunk of its own, loaded
// the first time it is opened. A dialog has no place to hold while it loads,
// so nothing stands there meanwhile. Once loaded it stays, so closing it can
// still fade out.
const ProjectImportDialog = lazy(() => import('./ProjectImportDialog').then((m) => ({ default: m.ProjectImportDialog })))

export function ProjectImportHost() {
  const open = useProjectImport((s) => s.open)
  const [wanted, setWanted] = useState(open)
  if (open && !wanted) setWanted(true)
  if (!wanted) return null
  return (
    <Suspense fallback={null}>
      <ProjectImportDialog />
    </Suspense>
  )
}
