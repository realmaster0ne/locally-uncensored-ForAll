/**
 * The fork keeps two things in plain localStorage keys of their own: whether
 * the cosmic look is on, and where the cards of the Nebula Deck stand. Neither
 * is a zustand store, so the test that holds STORE_KEYS against src/stores
 * does not see them. Unlisted, they were not in store_backup.json, and a lost
 * WebView profile (what an update can leave behind) reset both.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { STORE_KEYS, IDB_STORE_KEYS } from '../store-backup'
import { COSMIC_KEY } from '../../stores/deckStore'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('the backup carries what the fork remembers', () => {
  it('the switch of the cosmic look', () => {
    expect(COSMIC_KEY).toBe('lu-cosmic-backdrop')
    expect(STORE_KEYS).toContain(COSMIC_KEY)
  })

  it('the layout of the Nebula Deck', () => {
    // Read from the source: importing the deck component pulls the whole app in.
    const key = read('src/components/deck/NebulaDeck.tsx').match(/export const DECK_LAYOUT_KEY = '([^']+)'/)?.[1]
    expect(key).toBe('lu-nebula-deck-layout')
    expect(STORE_KEYS).toContain(key)
  })

  it('both are plain localStorage, so the snapshot reads them from there', () => {
    expect(IDB_STORE_KEYS.has('lu-cosmic-backdrop')).toBe(false)
    expect(IDB_STORE_KEYS.has('lu-nebula-deck-layout')).toBe(false)
  })

  it('no key twice, and the stamp of the phone settings stays last', () => {
    expect(new Set(STORE_KEYS).size).toBe(STORE_KEYS.length)
    expect(STORE_KEYS[STORE_KEYS.length - 1]).toBe('lu-mobile-settings-stamp')
  })

  it('the marks that only save a repeat stay out: losing one costs one extra copy', () => {
    // lu-memory-snapshot-hash and lu-rag-backup-fingerprint say "this was
    // already written". Restored from a backup they could say so about a file
    // that is no longer there, and the copy would be skipped.
    expect(STORE_KEYS).not.toContain('lu-memory-snapshot-hash')
    expect(STORE_KEYS).not.toContain('lu-rag-backup-fingerprint')
  })
})
