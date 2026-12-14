'use client'

import { useEffect, useState } from 'react'

/**
 * Synthetic demo website that hosts the embeddable chat widget.
 * Pass `?w=<public_id>` or set localStorage `dc_demo_widget`.
 */
export default function DemoChatPage() {
  const [publicId, setPublicId] = useState<string | null>(null)
  const [input, setInput] = useState('')

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('w')
    const stored = localStorage.getItem('dc_demo_widget')
    setPublicId(q || stored)
    if (q) localStorage.setItem('dc_demo_widget', q)
  }, [])

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <main className="mx-auto max-w-3xl px-6 py-16">
        <p className="text-sm uppercase tracking-[0.2em] text-violet-400">
          DaniConnect demo
        </p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight">
          Sunrise Residences
        </h1>
        <p className="mt-4 max-w-xl text-zinc-400">
          A synthetic real-estate landing page used to preview the website
          live-chat widget. Ask about availability, share your details, or
          request a site visit — the conversation lands in your DaniConnect
          inbox.
        </p>

        {!publicId ? (
          <form
            className="mt-10 flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
            onSubmit={(e) => {
              e.preventDefault()
              const id = input.trim()
              if (!id) return
              localStorage.setItem('dc_demo_widget', id)
              setPublicId(id)
            }}
          >
            <label className="text-sm text-zinc-300" htmlFor="wid">
              Widget public id
            </label>
            <input
              id="wid"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="wg_…"
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white"
            >
              Load widget
            </button>
          </form>
        ) : (
          <p className="mt-8 text-sm text-zinc-500">
            Widget <code className="text-zinc-300">{publicId}</code> — use the
            chat bubble at the bottom-right.
          </p>
        )}
      </main>

      {publicId ? (
        <iframe
          title="Chat"
          src={`${origin}/widget/${encodeURIComponent(publicId)}/embed`}
          style={{
            position: 'fixed',
            right: 16,
            bottom: 16,
            width: 360,
            height: 520,
            border: '1px solid #3f3f46',
            borderRadius: 16,
            boxShadow: '0 20px 50px rgba(0,0,0,0.45)',
            background: '#0b0b0f',
            zIndex: 50,
          }}
          allow="clipboard-write"
        />
      ) : null}
    </div>
  )
}
