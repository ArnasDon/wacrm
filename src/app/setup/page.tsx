import type { Metadata } from 'next'
import { GuidePage } from '@/components/landing/GuidePage'

export const metadata: Metadata = { title: { absolute: 'Setup guide | Chat Master' } }

const steps = [
  ['Create your account', 'Sign up and confirm your email if prompted, then open your dashboard.'],
  ['Connect WhatsApp', 'Open Settings and select WhatsApp. Enter the phone number ID, WhatsApp Business Account ID and access token from your Meta setup, then save and test the connection.'],
  ['Set up your bot', 'In Settings, open the Bot section or enable Show all features to access advanced tools. Add your business knowledge and configure your AI provider if you want automated replies.'],
  ['Start replying', 'Open the inbox to view customer conversations and respond with your team.'],
]

export default function SetupPage() {
  return (
    <GuidePage title="Setup guide" description="Connect your workspace and get ready to reply to customers.">
      <ol className="space-y-5">
        {steps.map(([title, description], index) => (
          <li key={title} className="rounded-2xl border border-[#dcded2] bg-[#fffdf7] p-5">
            <h2 className="text-lg font-semibold">{index + 1}. {title}</h2>
            <p className="mt-2 leading-relaxed text-[#49655e]">{description}</p>
          </li>
        ))}
      </ol>
    </GuidePage>
  )
}
