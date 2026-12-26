import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { Header } from './Header'

export function GuidePage({ title, description, children }: {
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="min-h-screen bg-[#f7f6f0] text-[#183b36]">
      <Header />
      <main className="mx-auto max-w-[800px] px-6 py-16">
        <Link href="/" className="text-sm font-medium text-[#236b57] hover:underline">Chat Master home</Link>
        <h1 className="mt-5 text-4xl font-bold tracking-tight md:text-5xl">{title}</h1>
        <p className="mt-4 text-lg leading-relaxed text-[#49655e]">{description}</p>
        <div className="mt-10 space-y-6">{children}</div>
        <Link href="/signup" className="mt-10 inline-flex items-center gap-2 rounded-xl bg-[#183b36] px-5 py-3 font-semibold text-white hover:bg-[#236b57]">
          Get started <ArrowRight size={18} />
        </Link>
      </main>
    </div>
  )
}
