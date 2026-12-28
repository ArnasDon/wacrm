import './hero.css'
import Image from 'next/image'
import Link from 'next/link'
import { AnnotatedTagline } from './AnnotatedTagline'
import { ArrowLeft, ArrowRight, BatteryFull, CheckCheck, ChevronDown, FileText, Hand, Menu, RefreshCw, SendHorizontal, Signal, Sparkles, Sun, Trophy, UserPlus, Wifi, type LucideIcon } from 'lucide-react'

function HeroNotification({ icon: Icon, title, message, time, kind }: {
  icon: LucideIcon
  title: string
  message: string
  time: string
  kind: 'ai' | 'deal'
}) {
  return (
    <div className={`landing-event-card landing-event-${kind}`}>
      <span className="landing-event-icon"><Icon size={15} /></span>
      <div className="landing-event-content">
        <div className="landing-event-title"><strong>{title}</strong><span className="landing-event-unread" /></div>
        <p>{message}</p>
        <span className="landing-event-time">{time}</span>
      </div>
    </div>
  )
}

function ChatPreview() {
  return (
    <div aria-hidden="true" className="landing-hero-visual relative mx-auto mt-10 h-[430px] w-full max-w-[342px] md:mt-0 md:h-[500px] md:w-[480px] md:max-w-none">
      <div className="landing-hero-landscape absolute top-0 right-0 z-0 h-[370px] overflow-hidden rounded-[20px] md:right-auto md:h-[440px] md:w-[355px] md:rounded-[28px]">
        <Image
          src="/images/relax-everything-is-sorted.webp"
          alt=""
          fill
          priority
          sizes="(max-width: 767px) 250px, (max-width: 1199px) 320px, 355px"
          className="object-cover object-[center_65%]"
        />
      </div>

      <div className="landing-phone-frame absolute top-[34px] left-0 z-10 h-[390px] md:top-[30px] md:h-[470px]">
        <span className="landing-phone-side landing-phone-volume-up" />
        <span className="landing-phone-side landing-phone-volume-down" />
        <span className="landing-phone-side landing-phone-action" />
        <span className="landing-phone-side landing-phone-power" />
        <div className="mockup-phone relative z-10 block h-full w-full max-w-none overflow-hidden rounded-[32px] border-[5px] border-slate-900 bg-slate-900 p-0 shadow-2xl md:rounded-[40px] md:border-[7px]">
        <div className="mockup-phone-camera absolute top-1.5 left-1/2 z-20 m-0 h-4 w-16 -translate-x-1/2 rounded-full bg-black md:top-2 md:h-5 md:w-20" />
        <div className="mockup-phone-display landing-phone-screen">
          <div className="landing-phone-status">
            <span>10:42</span>
            <span className="landing-phone-status-icons"><Signal size={11} /><Wifi size={11} /><BatteryFull size={11} /></span>
          </div>
          <div className="landing-phone-nav">
            <Menu size={13} />
            <strong>Inbox</strong>
            <Sun size={13} className="landing-phone-nav-sun" />
            <span className="landing-phone-user">U</span>
          </div>
          <div className="landing-phone-thread-header">
            <ArrowLeft size={13} />
            <span className="landing-phone-avatar">A</span>
            <div className="landing-phone-contact">
              <strong>Amina</strong>
              <span>WhatsApp</span>
            </div>
            <RefreshCw size={11} className="landing-phone-refresh" />
            <span className="landing-phone-open">Open <ChevronDown size={9} /></span>
            <UserPlus size={11} />
          </div>
          <div className="landing-phone-messages">
            <span className="landing-phone-date">Today</span>
            <div className="landing-phone-bubble landing-phone-incoming">
              Hi, is my order ready for pickup?
              <span className="landing-phone-time">10:38</span>
            </div>
            <div className="landing-phone-bubble landing-phone-outgoing">
              Hi Amina, order #1042 is packed. Pick it up before 6 pm.
              <span className="landing-phone-time">
                <span className="landing-phone-ai"><Sparkles size={8} /> AI</span>
                10:42 <CheckCheck size={12} />
              </span>
            </div>
            <div className="landing-phone-bubble landing-phone-incoming">
              Great, I'll come at 5. Thank you!
              <span className="landing-phone-time">10:43</span>
            </div>
          </div>
          <div className="landing-phone-banner">
            <Sparkles size={11} />
            <span>AI assistant is replying automatically</span>
            <span className="landing-phone-takeover"><Hand size={9} /> Take over</span>
          </div>
          <div className="landing-phone-composer">
            <span className="landing-phone-send"><SendHorizontal size={12} /></span>
            <span className="landing-phone-input">Type a message...</span>
            <FileText size={12} /><Sparkles size={12} />
          </div>
          <div className="landing-phone-home" />
        </div>
        </div>
      </div>

      <HeroNotification kind="ai" icon={Sparkles} title="AI replied" message="Reply sent to Amina" time="Just now" />
      <HeroNotification kind="deal" icon={Trophy} title="Deal moved to Won" message="Amina's order #1042" time="1 min ago" />
    </div>
  )
}

export function Hero() {
  return (
    <section className="mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-12 px-6 py-6 max-md:gap-0 xl:grid-cols-[1fr_480px]">
      <div className="text-[#183b36]">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#cbd9c8] bg-[#eaf0e2] px-3 py-1.5 text-sm font-medium text-[#315c4b]">
          <span className="size-2 rounded-full bg-[#438a67]" /> WhatsApp customer workspace
        </div>
        <h1 className="mt-5 text-[44px] leading-[1.05] font-bold tracking-tight md:text-[56px] xl:text-[52px]">
          Every customer conversation, in one place.
        </h1>
        <p className="mt-6 max-w-[520px] text-lg leading-relaxed text-[#49655e]">
          Reply faster with AI, work as a team, track every deal and reach your customers from one inbox.
        </p>
        <div className="mt-8 flex flex-wrap gap-4">
          <Link href="/signup" className="inline-flex h-12 items-center gap-2 rounded-xl bg-[#183b36] px-5 font-semibold text-white hover:bg-[#236b57]">
            Get started <ArrowRight size={19} />
          </Link>
          <Link href="/setup" className="inline-flex h-12 items-center rounded-xl border border-[#183b36]/25 px-5 font-semibold hover:bg-[#e6eddf]">
            See how to set up
          </Link>
        </div>
        <AnnotatedTagline />
      </div>
      <ChatPreview />
    </section>
  )
}
