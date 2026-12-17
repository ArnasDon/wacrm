import Link from 'next/link'
import './landing.css'
import { ImageSlot } from './image-slot'
import { SiteHeader } from '@/components/layout/site-header'
import { SiteFooter } from '@/components/layout/site-footer'
import { WhatsAppVsEmail } from '@/components/marketing/whatsapp-vs-email'

/**
 * PerfChat — public marketing home page.
 *
 * Static by default (a Server Component); the header's mobile menu and every
 * picture's load/error handling are the only client-side pieces.
 *
 * `text-white` is written as `text-[#fff]` throughout — globals.css has a
 * legacy `.text-white{color:var(--ink)!important}` rule left over from
 * the dashboard's re-theme, and the bracket form is a distinct Tailwind
 * class name that isn't caught by it. Same fix as the footer.
 *
 * Pictures are <ImageSlot>s pointing at /public/home. An <ImageSlot> renders
 * nothing when its file is missing, so no placeholder ever reaches production.
 *
 * Only claims that are true are made here: no customer logos, named
 * testimonials, review counts, awards, partner status or performance
 * figures. Add real ones back when you can prove them.
 */

const BROADCAST_BULLETS = [
  { title: 'Marketing, utility and service messages', body: 'Send offers, updates and reminders using templates approved by WhatsApp, to contacts who opted in.' },
  { title: 'Add buttons that make replying easy', body: 'Add call-to-action and quick-reply buttons to your templates, so customers can respond in one tap.' },
  { title: 'Schedule your broadcasts', body: 'Plan campaigns ahead and send them at the right time.' },
]

const METRICS = [
  { n: 'Opt-in', label: 'Built for contacts who agreed to hear from you' },
  { n: 'Templates', label: 'Approved by WhatsApp before sending' },
  { n: 'One inbox', label: 'Shared by your whole team' },
  { n: 'AI agent', label: 'Answers first, hands over to a person' },
]

const PILLARS = [
  { title: 'Shared team inbox', body: 'Every customer conversation in one place, with your whole team working on the same WhatsApp Business number.' },
  { title: 'Message templates', body: 'Create templates, submit them to Meta for approval and reuse them across broadcasts and replies.' },
  { title: 'Broadcasts to opted-in contacts', body: 'Send approved templates to contacts who agreed to hear from you, and schedule campaigns ahead.' },
  { title: 'Automations', body: 'Keyword replies and follow-up sequences that run on their own, so routine questions do not wait for a person.' },
  { title: 'AI agent with human handover', body: 'An assistant that answers common questions from your own business information and hands the chat to your team when a person is needed.' },
  { title: 'CRM and analytics', body: 'Keep contacts, tags and conversation history together, and see delivered, read and replied counts for each campaign.' },
]

const ADVANCED_CARDS = [
  { title: 'Shared team inbox', body: ['Let several team members handle conversations on the same WhatsApp Business number.', 'Filter chats by tags and attributes.'], alt: 'Live Chat UI Interface', img: 'home-live-chat' },
  { title: 'Campaign analytics', body: ['Track your campaign results.', 'See sent, delivered, read and replied counts for each campaign.'], alt: 'Campaign Analytics UI', img: 'home-analytics' },
  { title: 'Build no-code automations', body: ['Build your own automation flows with an easy-to-use builder for conversational journeys.'], alt: 'Drag and drop chatbot flow builder', img: 'home-chatbot-flow' },
  { title: 'Import contacts and broadcast', body: ['Import contacts who have opted in and send them approved template messages.', 'See delivered and read counts on the PerfChat platform.'], alt: 'Import contacts and broadcast console', img: 'home-import-broadcast' },
]

const PERKS = [
  'Green Tick application guidance',
  'Free plan available',
  'Free Website Widget',
  'Free QR & Link',
]

const PREFOOTER_ITEMS = [
  { title: 'Green Tick guidance', body: 'We guide you through applying for the verified Green Tick (approval is decided by Meta)', d: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z' },
  { title: 'Support by email and WhatsApp', body: 'Reach the PerfChat team at admin@performancemktg.net or on WhatsApp at +91 87078 79485.', d: 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z' },
  { title: 'Built on the official platform', body: 'PerfChat uses the WhatsApp Business Platform (Cloud API) and connects your own WhatsApp Business Account through Meta\'s Embedded Signup.', d: 'M13 10V3L4 14h7v7l9-11h-7z' },
]

const CHANNEL_NODES = [
  { title: 'Website', pos: 'top-2 left-1/2 -translate-x-1/2', color: 'text-teal-600', d: 'M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9' },
  { title: 'Web Chat', pos: 'right-1 top-1/2 -translate-y-1/2', color: 'text-blue-600', d: 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z' },
  { title: 'Contacts CRM', pos: 'left-1 top-1/2 -translate-y-1/2', color: 'text-purple-600', d: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z' },
]

const HUB_CHECKS = [
  { strong: 'One thread per customer', rest: ', no matter which channel they used last.' },
  { strong: 'The same saved replies', rest: ' and the same assistant across all of them.' },
  { strong: 'Reporting that adds up', rest: ', instead of five dashboards that disagree.' },
]

const CAMPAIGN_STATS = ['Delivered', 'Read', 'Replied']

const AGENT_TAB_CHECKS = [
  'Asks the two or three things you actually need before a call',
  'Works out what someone wants before pushing a product at them',
  'Drops each person into the right follow-up sequence automatically',
  'Books the demo straight into your calendar, in the chat',
]

const FAQS = [
  { q: 'What does PerfChat do?', a: 'PerfChat is a WhatsApp CRM for businesses. You can use it for a shared team inbox, message templates, broadcasts to contacts who opted in, automations, an AI agent that hands over to a person, contact management and campaign analytics.' },
  { q: 'Does PerfChat use the official WhatsApp API?', a: 'PerfChat is built on the official WhatsApp Business Platform (Cloud API) and connects your own WhatsApp Business Account through Meta\'s Embedded Signup. We are not run by Meta or WhatsApp.' },
  { q: 'Does PerfChat offer a free account?', a: 'Yes. PerfChat has a Free plan with limits, plus paid plans (Starter, Growth and Scale). See the Pricing page for current plan prices and limits. WhatsApp message charges are set by Meta and are separate from PerfChat plan fees.' },
  { q: 'Is there a WhatsApp Business API setup fee?', a: 'Meta does not charge to connect an account through Embedded Signup, but it charges for some message types. PerfChat plan fees are listed on the Pricing page. Message charges from WhatsApp are separate.' },
  { q: 'How do I get support?', a: 'Email admin@performancemktg.net or message us on WhatsApp at +91 87078 79485. You can also use the Contact page.' },
  { q: 'What is the Cost of Broadcasting messages?', a: 'WhatsApp charges per message at rates set by Meta, which depend on the message category (marketing, utility, authentication) and the recipient\'s country. Check Meta\'s current WhatsApp Business pricing page for exact rates. Replies inside the customer service window are free of charge.' },
  { q: 'How many messages can I Broadcast in a day to my customers?', a: 'Your daily sending limit is set by Meta based on your WhatsApp Business Account\'s verification status and message quality, and it can grow over time as you send good-quality messages. You can see your current limit in your Meta Business settings.' },
]

function CheckCircleIcon({ d }: { d: string }) {
  return (
    <svg className="w-6 h-6 text-[#1B6B4A] flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path d={d} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  )
}

export default function LandingPage() {
  return (
    <>
      <div className="lp" style={{ fontFamily: "'Inter', sans-serif" }}>
        <SiteHeader />
        <main>
          {/* Hero */}
          <section className="relative pt-12 pb-20 md:pt-16 md:pb-28 overflow-hidden gradient-hero-bg">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-16 relative z-10">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
                <div className="lg:col-span-7 flex flex-col items-start text-left">
                  <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-emerald-50 border border-emerald-200 shadow-sm text-xs sm:text-sm font-semibold text-emerald-950 mb-6">
                    <span className="relative flex h-2.5 w-2.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#1B6B4A]" />
                    </span>
                    <span>✨ Built on the official WhatsApp Business Platform</span>
                  </div>
                  <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.12]">
                    Your Customers Are Already on WhatsApp{' '}
                    <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#1B6B4A] to-[#6FD9A0]">Now Your Sales Can Be</span> Too
                  </h1>
                  <p className="mt-6 text-base sm:text-lg text-gray-600 max-w-2xl leading-relaxed">
                    Broadcast campaigns to your opted-in contacts, automate conversations with AI agents that hand over to your team, and manage every chat in one shared inbox, on the official WhatsApp Business Platform.
                  </p>
                  <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-4 w-full sm:w-auto">
                    <Link className="inline-flex items-center justify-center bg-[#1B6B4A] hover:bg-[#14523A] text-[#fff] font-bold text-base px-8 py-4 rounded-xl shadow-lg hover:shadow-[#1B6B4A]/25 transition-all duration-200 transform hover:-translate-y-0.5" href="/signup">
                      Start free <span className="ml-2">→</span>
                    </Link>
                    <a className="inline-flex items-center justify-center bg-white/90 hover:bg-white text-gray-800 font-semibold text-base px-7 py-4 rounded-xl border border-gray-200 shadow-sm hover:border-emerald-300 transition-all duration-200" href="/contact">
                      Talk to us
                    </a>
                  </div>
                  <div className="mt-6 flex flex-wrap items-center gap-y-2 gap-x-6 text-xs sm:text-sm font-medium text-gray-500">
                    <span>✓ Free plan, no card needed</span>
                    <span>✓ Official WhatsApp Business Platform (Cloud API)</span>
                  </div>
                </div>
                <div className="lg:col-span-5 relative">
                  <div className="absolute -top-12 -left-12 w-72 h-72 bg-[#1B6B4A]/20 rounded-full blur-3xl pointer-events-none" />
                  <div className="absolute -bottom-10 -right-10 w-72 h-72 bg-[#6FD9A0]/25 rounded-full blur-3xl pointer-events-none" />
                  <div className="relative mx-auto max-w-lg lg:max-w-none">
                    <div className="relative rounded-3xl p-2 bg-gradient-to-b from-white/90 to-white/40 backdrop-blur-xl border border-white/60 shadow-2xl">
                      <ImageSlot src="/home/home-hero.webp" alt="WhatsApp AI Marketing & Sales in Action" label="Hero product shot" dimensions="1200 × 900 · PNG, JPG or WebP" variant="flush" />
                      
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Broadcast feature */}
          <section className="py-20 bg-white">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center">
                <div>
                  <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">Broadcast Marketing Messages on WhatsApp (Officially)</h2>
                  <p className="mt-4 text-base sm:text-lg text-gray-600">Send approved template messages to contacts who opted in</p>
                  <div className="mt-8 space-y-6">
                    {BROADCAST_BULLETS.map((b) => (
                      <div key={b.title} className="flex items-start">
                        <div className="flex-shrink-0 mt-1">
                          <div className="w-8 h-8 rounded-full bg-emerald-50 text-[#1B6B4A] flex items-center justify-center font-bold text-sm">✦</div>
                        </div>
                        <div className="ml-4">
                          <h3 className="text-lg font-bold">{b.title}</h3>
                          <p className="text-sm sm:text-base text-gray-600 mt-0.5">{b.body}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-10">
                    <Link className="inline-flex items-center justify-center bg-[#1B6B4A] hover:bg-[#14523A] text-[#fff] font-semibold text-base px-7 py-3 rounded-lg shadow-sm hover:shadow transition-colors" href="/signup">
                      Get started <span className="ml-2">→</span>
                    </Link>
                  </div>
                </div>
                <div className="flex justify-center">
                  <div className="relative w-full max-w-lg">
                    <ImageSlot src="/home/home-broadcast.webp" alt="WhatsApp Broadcasting Preview" label="Broadcast preview" dimensions="1000 × 900 · PNG, JPG or WebP" variant="plain" />
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Core feature pillars */}
          <section className="py-20 bg-gray-50/60">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="text-center max-w-3xl mx-auto mb-16">
                <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">Core WhatsApp CRM features</h2>
                <p className="mt-4 text-base sm:text-lg text-gray-600">Everything you need to talk to your customers on WhatsApp</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {PILLARS.map((p) => (
                  <div key={p.title} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 sm:p-8 hover:shadow-md transition-shadow">
                    <h3 className="text-xl font-bold">{p.title}</h3>
                    <p className="mt-3 text-base text-gray-600 leading-relaxed">{p.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Why WhatsApp metrics */}
          <section className="py-16 bg-white border-y border-gray-100">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">Why WhatsApp?</h2>
              <p className="mt-3 text-base sm:text-lg text-gray-600 max-w-2xl mx-auto">One platform for notifications, campaigns and customer support.</p>
              <div className="mt-12 grid grid-cols-2 md:grid-cols-4 gap-6 lg:gap-8">
                {METRICS.map((m) => (
                  <div key={m.label} className="p-6 rounded-2xl bg-gray-50 border border-gray-100 hover:border-emerald-200 transition-colors">
                    <div className="text-3xl sm:text-4xl font-extrabold text-gray-900">{m.n}</div>
                    <div className="mt-2 text-sm sm:text-base font-medium text-gray-600">{m.label}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Advanced features */}
          <section className="py-20 bg-gray-50/50">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="text-center max-w-3xl mx-auto mb-16">
                <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">Advanced Features that Drive Conversions</h2>
                <p className="mt-3 text-base sm:text-lg text-gray-600">Tools that help you turn more conversations into customers</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {ADVANCED_CARDS.map((c) => (
                  <div key={c.title} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden flex flex-col justify-between hover:shadow-md transition-shadow">
                    <div className="p-6 sm:p-8">
                      <h3 className="text-xl font-bold">{c.title}</h3>
                      {c.body.map((p) => (
                        <p key={p} className="mt-2 text-sm sm:text-base text-gray-600">{p}</p>
                      ))}
                    </div>
                    <div className="px-6 pb-6 pt-2 bg-gradient-to-b from-transparent to-gray-50 flex items-center justify-center">
                      <ImageSlot src={`/home/${c.img}.webp`} alt={c.alt} label={c.alt} dimensions="900 × 600" variant="flush" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Perks ticker */}
          <div className="bg-emerald-50/70 border-y border-emerald-100 overflow-hidden py-3 text-emerald-900 font-medium text-sm">
            <div className="animate-marquee whitespace-nowrap flex gap-8">
              {[...PERKS, ...PERKS].map((perk, i) => (
                <span key={`${perk}-${i}`} className="inline-flex items-center gap-2">
                  <svg className="w-4 h-4 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" /></svg>
                  {perk}
                </span>
              ))}
            </div>
          </div>

          {/* Pre-footer CTA */}
          <section className="py-16 bg-gray-50">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="bg-white rounded-3xl border border-gray-200 p-8 sm:p-12 lg:p-16 shadow-lg overflow-hidden grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
                <div className="lg:col-span-12">
                  <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">Start with PerfChat</h2>
                  <p className="mt-4 text-base sm:text-lg text-gray-600">PerfChat is built on the WhatsApp Business Platform. You stay responsible for following WhatsApp's policies, and we build the product to help you do that.</p>
                  <div className="mt-8 space-y-4">
                    {PREFOOTER_ITEMS.map((item) => (
                      <div key={item.title} className="flex items-start">
                        <CheckCircleIcon d={item.d} />
                        <div className="ml-3">
                          <h4 className="font-bold text-base">{item.title}</h4>
                          <p className="text-sm text-gray-500">{item.body}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-8">
                    <Link className="inline-flex items-center justify-center bg-[#1B6B4A] hover:bg-[#14523A] text-[#fff] font-semibold text-base px-8 py-3.5 rounded-lg shadow transition-colors" href="/signup">
                      Get started now <span className="ml-2">→</span>
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Multi-channel hub */}
          <section className="py-24 bg-white border-t border-gray-100 overflow-hidden">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center">
                <div className="lg:col-span-6 flex flex-col items-start">
                  <div className="inline-flex items-center gap-2 mb-4">
                    <span className="h-1 w-5 rounded-full bg-[#1B6B4A]" />
                    <span className="text-xs font-bold uppercase tracking-widest text-[#1B6B4A]">ONE INBOX</span>
                  </div>
                  <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.18]">WhatsApp and your website chat, in one inbox</h2>
                  <p className="mt-5 text-base sm:text-lg text-gray-600 leading-relaxed">Chats from WhatsApp and from the chat widget on your website land in the same place, with the same contact history and the same team.</p>
                  <div className="mt-8 space-y-4 w-full">
                    {HUB_CHECKS.map((c) => (
                      <div key={c.strong} className="flex items-start gap-3.5">
                        <div className="w-6 h-6 rounded-full bg-emerald-50 text-[#1B6B4A] flex items-center justify-center font-bold text-sm flex-shrink-0 mt-0.5 border border-emerald-200">✓</div>
                        <p className="text-gray-700 text-sm sm:text-base leading-relaxed"><strong className="text-gray-900 font-semibold">{c.strong}</strong>{c.rest}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-10">
                    <a className="inline-flex items-center justify-center bg-white hover:bg-gray-50 text-gray-800 font-semibold text-sm sm:text-base px-6 py-3 rounded-xl border border-gray-200 shadow-sm hover:border-emerald-300 transition-all duration-200" href="/features">
                      See every feature <span className="ml-2 text-gray-400">→</span>
                    </a>
                  </div>
                </div>
                <div className="lg:col-span-6 flex justify-center items-center relative">
                  <div className="relative w-80 h-80 sm:w-96 sm:h-96 flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full border border-emerald-100 bg-emerald-50/30" />
                    <div className="absolute inset-10 rounded-full border border-emerald-200/60 bg-emerald-50/50" />
                    <div className="absolute inset-20 rounded-full border border-emerald-200 bg-white/60 shadow-inner" />
                    <div className="relative z-10 w-24 h-24 rounded-full bg-gradient-to-tr from-[#1B6B4A] to-[#25D366] text-[#fff] flex items-center justify-center shadow-xl shadow-[#1B6B4A]/25 border-4 border-white transform hover:scale-105 transition-transform">
                      <svg className="w-12 h-12 fill-current" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z" /></svg>
                    </div>
                    {CHANNEL_NODES.map((n) => (
                      <div key={n.title} title={n.title} className={`absolute ${n.pos} w-12 h-12 bg-white rounded-2xl shadow-lg border border-gray-100 flex items-center justify-center hover:scale-110 transition-transform`}>
                        <svg className={`w-6 h-6 ${n.color}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d={n.d} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></svg>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Personal campaigns */}
          <section className="py-24 bg-gray-50/60 border-t border-gray-100">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="max-w-3xl mb-12">
                <div className="inline-flex items-center gap-2 mb-4">
                  <span className="h-1 w-5 rounded-full bg-[#1B6B4A]" />
                  <span className="text-xs font-bold uppercase tracking-widest text-[#1B6B4A]">CAMPAIGNS</span>
                </div>
                <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">
                  Personal campaigns on <span className="text-[#1B6B4A]">WhatsApp</span>, sent to your opted-in contacts
                </h2>
                <p className="mt-4 text-base sm:text-lg text-gray-600 leading-relaxed">Write it once with the customer&apos;s name, order and city filled in automatically. Meta reviews the template, we handle the sending, and every reply lands back in your shared inbox.</p>
                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <Link className="inline-flex items-center justify-center bg-[#1B6B4A] hover:bg-[#14523A] text-[#fff] font-semibold text-sm sm:text-base px-6 py-3.5 rounded-xl shadow-md transition-colors" href="/signup">Start free — no card</Link>
                  <Link className="inline-flex items-center justify-center bg-white hover:bg-gray-50 text-gray-800 font-semibold text-sm sm:text-base px-6 py-3.5 rounded-xl border border-gray-200 shadow-sm transition-colors" href="/contact">Book a 15-min demo</Link>
                </div>
              </div>
              <div className="rounded-3xl border border-gray-200 bg-white shadow-xl overflow-hidden p-3 sm:p-6">
                <div className="bg-gray-50 rounded-2xl border border-gray-100 p-4 sm:p-6 flex flex-col lg:flex-row gap-6 items-center justify-between">
                  <div className="w-full space-y-4">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">
                      <span className="w-2 h-2 rounded-full bg-[#1B6B4A]" /> Template Approved by Meta
                    </div>
                    <h3 className="text-xl font-bold">Personalised Flash Sale Broadcast</h3>
                    <div className="bg-white rounded-xl p-4 border border-gray-200 text-sm font-mono text-gray-700 space-y-2 shadow-sm">
                      <p className="text-xs text-gray-400">{'// Template with dynamic variable mapping'}</p>
                      <p>Hey <span className="bg-amber-100 text-amber-900 px-1 rounded">{'{{1: First Name}}'}</span>! 👋 We noticed you left <span className="bg-amber-100 text-amber-900 px-1 rounded">{'{{2: Product Name}}'}</span> in your cart.</p>
                      <p>Here is an exclusive 15% discount for you in <span className="bg-amber-100 text-amber-900 px-1 rounded">{'{{3: City}}'}</span>: code <span className="font-bold text-[#1B6B4A]">WHATSAPP15</span>.</p>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-gray-500 font-medium pt-2">
                      {CAMPAIGN_STATS.map((s) => (
                        <span key={s} className="flex items-center gap-1"><span className="text-[#1B6B4A]">✓</span> {s}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* AI agents */}
          <section className="py-24 bg-white border-t border-gray-100">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="max-w-3xl mb-12">
                <div className="inline-flex items-center gap-2 mb-4">
                  <span className="h-1 w-5 rounded-full bg-[#1B6B4A]" />
                  <span className="text-xs font-bold uppercase tracking-widest text-[#1B6B4A]">AI AGENTS</span>
                </div>
                <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">An assistant for each part of the conversation</h2>
                <p className="mt-4 text-base sm:text-lg text-gray-600 leading-relaxed">Set up with your own business information, prices and policies, so it answers questions about your business and hands over the moment a person is needed.</p>
              </div>
              <div className="border-b border-gray-200 mb-10 flex space-x-8 text-sm sm:text-base font-semibold">
                <button className="pb-4 text-[#1B6B4A] border-b-2 border-[#1B6B4A] flex items-center gap-2" type="button">Capturing leads</button>
                <button className="pb-4 text-gray-500 flex items-center gap-2" type="button">Helping people buy</button>
                <button className="pb-4 text-gray-500 flex items-center gap-2" type="button">After the order</button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center bg-gray-50/70 p-8 sm:p-12 rounded-3xl border border-gray-200">
                <div className="lg:col-span-6 space-y-6">
                  <h3 className="text-2xl sm:text-3xl font-bold">Turns a first message into a qualified lead</h3>
                  <div className="space-y-4 pt-2">
                    {AGENT_TAB_CHECKS.map((c) => (
                      <div key={c} className="flex items-start gap-3">
                        <span className="text-[#1B6B4A] font-bold text-base mt-0.5">✓</span>
                        <span className="text-gray-700 text-sm sm:text-base font-medium">{c}</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-4">
                    <a className="inline-flex items-center justify-center bg-white hover:bg-gray-100 text-gray-900 font-semibold text-sm sm:text-base px-6 py-3 rounded-xl border border-gray-300 shadow-sm transition-colors" href="/contact">See it in action <span className="ml-2">→</span></a>
                  </div>
                </div>
                <div className="lg:col-span-6 flex justify-center">
                  <div className="bg-white rounded-2xl border border-gray-200 shadow-lg p-5 max-w-md w-full space-y-4">
                    <div className="flex items-center gap-3 border-b border-gray-100 pb-3">
                      <div className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center text-[#1B6B4A] font-bold">🤖</div>
                      <div>
                        <div className="text-sm font-bold">PerfChat LeadBot</div>
                        <div className="text-xs text-emerald-600 font-medium">Online • Instant Reply</div>
                      </div>
                    </div>
                    <div className="space-y-3 text-xs sm:text-sm">
                      <div className="bg-gray-100 text-gray-800 p-3 rounded-2xl rounded-tl-none max-w-[85%]">Hi there! Welcome to PerfChat. How many contacts do you plan to message monthly?</div>
                      <div className="bg-[#1B6B4A] text-[#fff] p-3 rounded-2xl rounded-tr-none ml-auto max-w-[80%]">Around 50,000 customers for our upcoming festive promotion.</div>
                      <div className="bg-gray-100 text-gray-800 p-3 rounded-2xl rounded-tl-none max-w-[85%]">Thanks! Based on your volume, we can suggest the right setup. Would you like to schedule a quick 10-minute demo? (Sample conversation)</div>
                      <div className="flex gap-2 pt-2">
                        <button className="flex-1 bg-emerald-50 text-[#1B6B4A] border border-emerald-200 py-2 rounded-lg font-semibold text-xs" type="button">📅 Book 2:30 PM Demo</button>
                        <button className="flex-1 bg-white text-gray-700 border border-gray-200 py-2 rounded-lg font-semibold text-xs" type="button">💬 Talk to Human</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <WhatsAppVsEmail />

          {/* FAQ */}
          <section className="py-20 bg-white">
            <div className="max-w-4xl mx-auto px-4 sm:px-6">
              <h2 className="text-3xl sm:text-4xl font-extrabold text-center tracking-tight mb-12">FAQ</h2>
              <div className="divide-y divide-gray-200 border-y border-gray-200">
                {FAQS.map((f) => (
                  <details key={f.q} className="group py-5 cursor-pointer">
                    <summary className="flex justify-between items-center font-semibold text-gray-900 text-base sm:text-lg list-none focus:outline-none">
                      <span>{f.q}</span>
                      <span className="transition group-open:rotate-180 text-gray-500">
                        <svg fill="none" height="20" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="20"><path d="M6 9l6 6 6-6" /></svg>
                      </span>
                    </summary>
                    <p className="text-gray-600 mt-3 text-sm sm:text-base leading-relaxed">{f.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>
        </main>

        {/* Floating WhatsApp widget */}
        <aside aria-label="Customer Support Chat" className="fixed bottom-6 right-6 z-50">
          <a aria-label="Chat on WhatsApp" className="w-14 h-14 bg-[#25D366] hover:bg-[#20ba59] text-[#fff] rounded-full flex items-center justify-center shadow-xl hover:shadow-2xl transition-all duration-200 transform hover:scale-105" href="https://wa.me/918707879485">
            <svg className="w-8 h-8 fill-current" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z" /></svg>
          </a>
        </aside>
      </div>
      <SiteFooter />
    </>
  )
}
