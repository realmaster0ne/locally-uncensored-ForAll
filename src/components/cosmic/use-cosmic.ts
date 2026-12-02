// Whether the cosmic look is showing (fork addition): the switch is on and the
// theme is dark. The backdrop and the Voice waves both follow this one answer.
import { useEffect, useState } from 'react'
import { useDeckStore } from '../../stores/deckStore'

function isDark(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

export function useDarkTheme(): boolean {
  const [dark, setDark] = useState(isDark)
  useEffect(() => {
    const el = document.documentElement
    const obs = new MutationObserver(() => setDark(el.classList.contains('dark')))
    obs.observe(el, { attributes: true, attributeFilter: ['class'] })
    return () => obs.disconnect()
  }, [])
  return dark
}

export function useCosmicActive(): boolean {
  const on = useDeckStore((s) => s.cosmic)
  const dark = useDarkTheme()
  return on && dark
}
