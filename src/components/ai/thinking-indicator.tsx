'use client'
import { useEffect, useState } from 'react'
import { ThinkingOrb, type OrbState, type OrbSize } from 'thinking-orbs'
import { useTheme } from '@/hooks/use-theme'

export function ThinkingIndicator({ state = 'working', size = 20, label, compact = false }: {
  state?: OrbState; size?: OrbSize; label: string; compact?: boolean
}) {
  const { mode } = useTheme()
  const [visible, setVisible] = useState(false)
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 350)
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches)
    update()
    media.addEventListener('change', update)
    return () => { window.clearTimeout(timer); media.removeEventListener('change', update) }
  }, [])
  return <span role="status" className="inline-flex items-center gap-2">
    {visible && <ThinkingOrb aria-hidden="true" state={state} size={size} paused={reduced} theme={mode} color={mode === "dark" ? "#70c7b3" : "#18776a"} />}
    <span className={compact ? "sr-only" : undefined}>{label}</span>
  </span>
}
