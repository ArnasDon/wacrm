import type { Metadata } from 'next'
import Link from 'next/link'
import { GuidePage } from '@/components/landing/GuidePage'

export const metadata: Metadata = { title: { absolute: 'Docs | Chat Master' } }

export default function DocsPage() {
  return (
    <GuidePage title="Documentation" description="Find the essentials for using and connecting your Chat Master workspace.">
      <section className="rounded-2xl border border-[#dcded2] bg-[#fffdf7] p-6">
        <h2 className="text-xl font-semibold">Getting started</h2>
        <p className="mt-2 text-[#49655e]">Follow the setup guide to connect your WhatsApp number and open your inbox.</p>
        <Link href="/setup" className="mt-3 inline-block font-medium text-[#236b57] underline">Read the setup guide</Link>
      </section>
      <section className="rounded-2xl border border-[#dcded2] bg-[#fffdf7] p-6">
        <h2 className="text-xl font-semibold">Public API</h2>
        <p className="mt-2 text-[#49655e]">Connect external systems using an API key created in Settings. Grant only the permissions your integration needs.</p>
        <p className="mt-3 text-sm text-[#49655e]">Send the key in the Authorization header as a bearer token. Use the following endpoint to verify it.</p>
        <pre className="mt-3 overflow-x-auto rounded-xl bg-[#eaf0e2] p-4 text-sm"><code>GET /api/v1/me</code></pre>
      </section>
    </GuidePage>
  )
}
