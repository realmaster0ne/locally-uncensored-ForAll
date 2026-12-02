// Nebula Deck host (fork addition): mounts the touch desktop from deck/holodeck
// as a full-screen layer over the app while the mode is on. Opening a module
// goes to that view and leaves the deck; Escape or "Exit deck" leaves it too.

import { useEffect, useRef } from 'react'
import { mountHoloDeck, type HoloDeck } from '../../deck/holodeck'
import { useDeckStore } from '../../stores/deckStore'
import { useUIStore } from '../../stores/uiStore'
import { useModelStore } from '../../stores/modelStore'
import { usePermissionStore } from '../../stores/permissionStore'
import { displayModelName } from '../../api/providers/model-name'
import { profileOf, PERMISSION_PROFILES } from '../../lib/permission-profiles'
import { DECK_MODULES, deckViewFor } from './deck-modules'
import { isOutOfSight } from '../../lib/window-on-screen'
import { useWindowOnScreen } from '../../hooks/useWindowOnScreen'

export const DECK_LAYOUT_KEY = 'lu-nebula-deck-layout'

export function NebulaDeck() {
  const open = useDeckStore((s) => s.open)
  if (!open) return null
  return <DeckSurface />
}

function DeckSurface() {
  const ref = useRef<HTMLDivElement>(null)
  const deck = useRef<HoloDeck | null>(null)
  const activeModel = useModelStore((s) => s.activeModel)
  const modelCount = useModelStore((s) => s.models.length)
  const perms = usePermissionStore((s) => s.globalPermissions)
  // Keeps the window watch running while the deck is open, so the deck rests
  // when its window is minimized or in the tray (isAway below).
  useWindowOnScreen()

  useEffect(() => {
    const root = ref.current
    if (!root) return
    const close = () => useDeckStore.getState().setOpen(false)
    deck.current = mountHoloDeck(root, {
      modules: DECK_MODULES,
      storageKey: DECK_LAYOUT_KEY,
      onOpen: (id) => {
        const view = deckViewFor(id)
        if (view) useUIStore.getState().setView(view)
        close()
      },
      onExit: close,
      isAway: isOutOfSight,
    })
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      deck.current?.destroy()
      deck.current = null
    }
  }, [])

  useEffect(() => {
    deck.current?.setLine('chat', activeModel ? displayModelName(activeModel) : 'No model picked yet')
  }, [activeModel])
  useEffect(() => {
    deck.current?.setLine('models', modelCount === 1 ? '1 model ready' : `${modelCount} models ready`)
  }, [modelCount])
  useEffect(() => {
    const p = profileOf(perms)
    const label = p ? PERMISSION_PROFILES.find((x) => x.id === p)?.label : 'Custom'
    deck.current?.setLine('settings', `Permissions: ${label}`)
  }, [perms])

  return <div ref={ref} role="application" aria-label="Nebula Deck" data-testid="nebula-deck" />
}
