// Whether the app's window is on screen, for a component (fork addition).
// Keeps the watch of lib/window-on-screen running while the component is
// mounted, and renders again when the window goes away or comes back.
import { useSyncExternalStore } from 'react'
import { isWindowOnScreen, watchWindowOnScreen } from '../lib/window-on-screen'

export function useWindowOnScreen(): boolean {
  return useSyncExternalStore(watchWindowOnScreen, isWindowOnScreen, () => true)
}
