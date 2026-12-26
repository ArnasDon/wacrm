'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Menu, MessageSquare, X } from 'lucide-react'

const links = [
  { href: '/#features', label: 'Features' },
  { href: '/setup', label: 'Setup guide' },
  { href: '/docs', label: 'Docs' },
  { href: '/#pricing', label: 'Pricing' },
]

export function Header() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const desktop = window.matchMedia('(min-width: 1024px)')
    const onResize = () => { if (desktop.matches) setOpen(false) }
    window.addEventListener('keydown', onKeyDown)
    desktop.addEventListener('change', onResize)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      desktop.removeEventListener('change', onResize)
    }
  }, [open])

  return (
    <header className="sticky top-0 z-50 h-[72px] border-b border-black/5 bg-[#f7f6f0]/85 text-[#183b36] backdrop-blur">
      <div className="mx-auto flex h-full max-w-[1200px] items-center justify-between px-6">
        <Link href="/" onClick={() => setOpen(false)} className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
          <span className="grid size-9 place-items-center rounded-xl bg-[#183b36] text-white">
            <MessageSquare size={18} />
          </span>
          Chat Master
        </Link>
        <nav aria-label="Main navigation" className="hidden items-center gap-8 text-sm font-medium lg:flex">
          {links.map(link => <Link key={link.href} href={link.href} className="hover:text-[#236b57]">{link.label}</Link>)}
        </nav>
        <div className="hidden items-center gap-5 text-sm font-medium lg:flex">
          <Link href="/login" className="hover:text-[#236b57]">Sign in</Link>
          <Link href="/signup" className="inline-flex h-10 items-center rounded-xl bg-[#183b36] px-5 text-white hover:bg-[#236b57]">Get started</Link>
        </div>
        <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open}
          aria-controls="landing-menu" onClick={() => setOpen(value => !value)}
          className="grid size-10 place-items-center rounded-xl border border-[#183b36]/15 lg:hidden">
          {open ? <X size={21} /> : <Menu size={21} />}
        </button>
      </div>
      {open && (
        <nav id="landing-menu" aria-label="Mobile navigation"
          className="absolute inset-x-0 top-full flex flex-col gap-1 border-b border-black/5 bg-[#f7f6f0] px-6 py-4 shadow-lg lg:hidden">
          {links.map(link => <Link key={link.href} href={link.href} onClick={() => setOpen(false)}
            className="rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-[#e6eddf]">{link.label}</Link>)}
          <Link href="/login" onClick={() => setOpen(false)} className="rounded-lg px-3 py-2.5 text-sm font-medium">Sign in</Link>
          <Link href="/signup" onClick={() => setOpen(false)} className="mt-1 rounded-xl bg-[#183b36] px-3 py-3 text-center text-sm font-medium text-white">Get started</Link>
        </nav>
      )}
    </header>
  )
}
