import type { Metadata } from 'next'
import { Bot, MessageCircle, UsersRound } from 'lucide-react'
import { Header } from '@/components/landing/Header'
import { Hero } from '@/components/landing/Hero'

export const metadata: Metadata = {
  title: { absolute: 'Chat Master' },
  description: 'Manage WhatsApp customer conversations, AI replies and team handoffs in one workspace.',
  robots: { index: true, follow: true },
}

const features = [
  { icon: MessageCircle, title: 'Shared inbox', description: 'Keep customer messages and conversation history together.' },
  { icon: Bot, title: 'AI assistance', description: 'Help your team answer using your business knowledge.' },
  { icon: UsersRound, title: 'Team handoffs', description: 'Bring a teammate into the conversation when a customer needs one.' },
]

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#f7f6f0] text-[#183b36]">
      <Header />
      <main>
        <Hero />
        <section id="features" className="mx-auto max-w-[1200px] scroll-mt-24 px-6 py-12">
          <h2 className="mb-6 text-3xl font-bold tracking-tight">Features</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {features.map(({ icon: Icon, title, description }) => (
              <article key={title} className="rounded-2xl border border-[#dcded2] bg-[#fffdf7] p-6">
                <span className="grid size-10 place-items-center rounded-xl bg-[#e7eedf] text-[#29634d]"><Icon size={21} /></span>
                <h3 className="mt-4 text-lg font-semibold">{title}</h3>
                <p className="mt-2 text-[#49655e]">{description}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="pricing" className="mx-auto max-w-[1200px] scroll-mt-24 px-6 py-12">
          <h2 className="text-3xl font-bold tracking-tight">Pricing</h2>
          <p className="mt-2 text-[#49655e]">Pricing details are not available yet.</p>
        </section>
      </main>
      <footer className="mx-auto max-w-[1200px] px-6 py-8 text-sm text-[#49655e]">Chat Master</footer>
    </div>
  )
}
