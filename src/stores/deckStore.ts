// Nebula Deck (fork addition): whether the touch desktop is showing. It is a
// mode on top of the app, never a replacement for the normal home screen, so
// it is not persisted: the app always starts in its usual layout.
import { create } from 'zustand'

interface DeckState {
  open: boolean
  setOpen: (open: boolean) => void
  toggle: () => void
}

export const useDeckStore = create<DeckState>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
}))
