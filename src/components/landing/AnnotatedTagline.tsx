'use client'

import { useEffect, useRef } from 'react'
import { annotate } from 'rough-notation'

export function AnnotatedTagline() {
  const textRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!textRef.current) return

    const annotation = annotate(textRef.current, {
      type: 'underline',
      color: '#be123c',
      strokeWidth: 1.8,
      padding: 2,
      iterations: 2,
      multiline: true,
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    })

    let active = true
    document.fonts.ready.then(() => {
      if (active) annotation.show()
    })

    return () => {
      active = false
      annotation.remove()
    }
  }, [])

  return (
    <p className="mt-4 text-sm text-[#49655e]">
      <span ref={textRef}>
        Create your account. Connect your number. Start replying.
      </span>
    </p>
  )
}