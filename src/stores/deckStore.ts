// Nebula Deck (fork addition): whether the touch desktop is showing. It is a
// mode on top of the app, never a replacement for the normal home screen, so
// `open` is not persisted: the app always starts in its usual layout.
//
// `cosmic` is the space backdrop behind every page (the deck's sky with a
// page orbit, no cards). It is a look, so it is remembered; on by default.
import { create } from 'zustand'

export const COSMIC_KEY = 'lu-cosmic-backdrop'

function readCosmic(): boolean {
  try { return localStorage.getItem(COSMIC_KEY) !== 'off' } catch { return true }
}

interface DeckState {
  open: boolean
  setOpen: (open: boolean) => void
  toggle: () => void
  cosmic: boolean
  setCosmic: (on: boolean) => void
}

export const useDeckStore = create<DeckState>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
  cosmic: readCosmic(),
  setCosmic: (on) => {
    try { localStorage.setItem(COSMIC_KEY, on ? 'on' : 'off') } catch { /* kept for this run only */ }
    set({ cosmic: on })
  },
}))
