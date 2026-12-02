// Nebula backdrop host (fork addition): the deck's sky and core orb behind
// every page. The orb shows the page's name; the Voice page gets the voice
// lines, driven by the real microphone level while a voice session runs.
// Dark theme only: the sky is dark, and light mode keeps its plain surface.

import { useEffect, useRef } from 'react'
import { mountBackdrop, type Backdrop } from '../../deck/backdrop'
import { useSettingsStore } from '../../stores/settingsStore'
import type { View } from '../../stores/uiStore'

export const PAGE_TITLES: Record<View, string> = {
  chat: 'Chat',
  create: 'Create',
  models: 'Models',
  benchmark: 'Benchmark',
  voice: 'Voice',
  settings: 'Settings',
  neuron: 'Chat',
}

/** The name the orb shows. Compare is a state of the chat page, not a view. */
export function backdropTitle(view: View, comparing: boolean): string {
  return comparing ? 'Compare' : PAGE_TITLES[view] ?? 'Chat'
}

export function NebulaBackdrop({ view, comparing }: { view: View; comparing: boolean }) {
  const dark = useSettingsStore((s) => s.settings.theme === 'dark')
  if (!dark) return null
  return <BackdropSurface view={view} comparing={comparing} />
}

function BackdropSurface({ view, comparing }: { view: View; comparing: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const backdrop = useRef<Backdrop | null>(null)
  const title = backdropTitle(view, comparing)
  const voice = view === 'voice'

  useEffect(() => {
    if (!ref.current) return
    const b = mountBackdrop(ref.current, { title: 'Chat' })
    backdrop.current = b
    return () => { b.destroy(); backdrop.current = null }
  }, [])

  useEffect(() => { backdrop.current?.setTitle(title) }, [title])

  useEffect(() => {
    const b = backdrop.current
    if (!b) return
    b.setMode(voice ? 'voice' : 'calm')
    if (!voice) { b.setLevel(0); return }
    // The voice hook is heavy and lazy with its page; ask for the level only here.
    let timer: ReturnType<typeof setInterval> | null = null
    let gone = false
    void import('../../hooks/useVoice').then((m) => {
      if (gone) return
      timer = setInterval(() => b.setLevel(m.voiceLevel()), 60)
    }).catch(() => { /* the lines breathe on their own */ })
    return () => { gone = true; if (timer) clearInterval(timer); b.setLevel(0) }
  }, [voice])

  return <div ref={ref} data-testid="nebula-backdrop" />
}
