'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'next/navigation'

type Msg = {
  id: string
  sender_type: string
  content_text?: string | null
  created_at: string
  ai_generated?: boolean
}

type Config = {
  publicId: string
  name: string
  brandName: string | null
  brandColor: string
  logoUrl: string | null
  welcomeMessage: string
  consentNotice: string | null
  continueWhatsappEnabled: boolean
  suggestedQuestions?: string[]
  replyMode?: string
  contactFields?: string[]
}

const VISITOR_KEY_PREFIX = 'dc_visitor_'

function readAttribution(search: URLSearchParams) {
  const pick = (k: string) => search.get(k) || undefined
  return {
    utm_source: pick('utm_source'),
    utm_medium: pick('utm_medium'),
    utm_campaign: pick('utm_campaign'),
    utm_content: pick('utm_content'),
    utm_term: pick('utm_term'),
    gclid: pick('gclid'),
    fbclid: pick('fbclid'),
    msclkid: pick('msclkid'),
    landing_page:
      typeof document !== 'undefined'
        ? document.referrer || window.location.href
        : undefined,
    referrer:
      typeof document !== 'undefined' ? document.referrer || undefined : undefined,
    marketing_platform:
      pick('utm_source') || (pick('gclid') ? 'google_ads' : 'direct'),
  }
}

function senderLabel(m: Msg): string {
  if (m.sender_type === 'customer') return 'You'
  if (m.ai_generated) return 'AI assistant'
  if (m.sender_type === 'bot') return 'Assistant'
  return 'Agent'
}

export default function WidgetEmbedPage() {
  return (
    <Suspense fallback={<div style={{ padding: 16, color: '#a1a1aa' }}>Loading…</div>}>
      <WidgetEmbedInner />
    </Suspense>
  )
}

function WidgetEmbedInner() {
  const params = useParams<{ publicId: string }>()
  const searchParams = useSearchParams()
  const publicId = params.publicId

  const [config, setConfig] = useState<Config | null>(null)
  const [sessionToken, setSessionToken] = useState<string | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [consentOk, setConsentOk] = useState(false)
  const [waRef, setWaRef] = useState<string | null>(null)
  const [attributionSent, setAttributionSent] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const pollAfter = useRef<string | null>(null)
  const attribution = useMemo(
    () => readAttribution(searchParams),
    [searchParams],
  )

  const brand = config?.brandColor || '#6d28d9'
  const title = config?.brandName || config?.name || 'Chat'
  const chips = (config?.suggestedQuestions || []).filter(Boolean).slice(0, 6)

  const storageKey = useMemo(
    () => `${VISITOR_KEY_PREFIX}${publicId}`,
    [publicId],
  )

  const startSession = useCallback(async () => {
    setError(null)
    try {
      const visitorKey =
        typeof window !== 'undefined'
          ? localStorage.getItem(storageKey)
          : null
      const res = await fetch('/api/widget/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publicId, visitorKey }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || `Session failed (${res.status})`)
        return
      }
      localStorage.setItem(storageKey, data.visitorKey)
      setSessionToken(data.sessionToken)
      setConfig(data.config)
      if (data.config?.consentNotice) setConsentOk(false)
      else setConsentOk(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    }
  }, [publicId, storageKey])

  const loadMessages = useCallback(async () => {
    if (!sessionToken) return
    const qs = pollAfter.current
      ? `?after=${encodeURIComponent(pollAfter.current)}`
      : ''
    const res = await fetch(`/api/widget/messages${qs}`, {
      headers: { 'X-Widget-Session': sessionToken },
    })
    if (!res.ok) return
    const data = await res.json()
    const batch = (data.messages ?? []) as Msg[]
    if (!pollAfter.current) {
      setMessages(batch)
    } else if (batch.length) {
      setMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id))
        return [...prev, ...batch.filter((m) => !ids.has(m.id))]
      })
    }
    if (batch.length) {
      pollAfter.current = batch[batch.length - 1].created_at
    }
  }, [sessionToken])

  useEffect(() => {
    void startSession()
  }, [startSession])

  useEffect(() => {
    if (!sessionToken || !consentOk) return
    pollAfter.current = null
    void loadMessages()
    const id = window.setInterval(() => void loadMessages(), 2500)
    return () => window.clearInterval(id)
  }, [sessionToken, consentOk, loadMessages])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendText = async (outgoing: string) => {
    if (!sessionToken || !outgoing.trim() || sending) return
    setSending(true)
    setError(null)
    try {
      const body: Record<string, unknown> = { text: outgoing.trim() }
      if (!attributionSent) {
        body.attribution = attribution
        setAttributionSent(true)
      }
      const res = await fetch('/api/widget/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Widget-Session': sessionToken,
        },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'Send failed')
        return
      }
      setMessages((prev) => [...prev, data.message as Msg])
      pollAfter.current = (data.message as Msg).created_at
      window.setTimeout(() => void loadMessages(), 800)
      window.setTimeout(() => void loadMessages(), 2200)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    } finally {
      setSending(false)
    }
  }

  const send = async () => {
    const outgoing = text.trim()
    if (!outgoing) return
    setText('')
    await sendText(outgoing)
  }

  const mintWhatsappContinue = async () => {
    if (!sessionToken) return
    setError(null)
    try {
      const res = await fetch('/api/widget/continue-whatsapp', {
        method: 'POST',
        headers: { 'X-Widget-Session': sessionToken },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'Could not create WhatsApp link')
        return
      }
      setWaRef(data.reference || data.prefillMessage || null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    }
  }

  return (
    <div
      style={{
        fontFamily:
          'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: '#0b0b0f',
        color: '#f4f4f5',
        margin: 0,
      }}
    >
      <header
        style={{
          padding: '12px 14px',
          borderBottom: '1px solid #27272a',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          background: '#16161d',
        }}
      >
        {config?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={config.logoUrl}
            alt=""
            width={28}
            height={28}
            style={{ borderRadius: 8, objectFit: 'cover' }}
          />
        ) : (
          <div
            aria-hidden
            style={{
              width: 28,
              height: 28,
              borderRadius: 8,
              background: brand,
            }}
          />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 14 }}>{title}</div>
          <div style={{ fontSize: 11, color: '#a1a1aa' }}>Live chat</div>
        </div>
      </header>

      {!consentOk && config?.consentNotice ? (
        <div style={{ padding: 16, display: 'grid', gap: 12 }}>
          <p style={{ fontSize: 13, lineHeight: 1.5, color: '#d4d4d8' }}>
            {config.consentNotice}
          </p>
          <button
            type="button"
            onClick={() => setConsentOk(true)}
            style={{
              background: brand,
              color: '#fff',
              border: 0,
              borderRadius: 10,
              padding: '10px 14px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Continue
          </button>
        </div>
      ) : (
        <>
          <div
            role="log"
            aria-live="polite"
            style={{
              flex: 1,
              overflow: 'auto',
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {config?.welcomeMessage && messages.length === 0 ? (
              <div
                style={{
                  alignSelf: 'flex-start',
                  maxWidth: '85%',
                  background: '#27272a',
                  padding: '8px 11px',
                  borderRadius: 12,
                  fontSize: 13,
                  lineHeight: 1.4,
                }}
              >
                {config.welcomeMessage}
              </div>
            ) : null}

            {messages.map((m) => {
              const mine = m.sender_type === 'customer'
              return (
                <div
                  key={m.id}
                  style={{
                    alignSelf: mine ? 'flex-end' : 'flex-start',
                    maxWidth: '85%',
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      color: '#71717a',
                      marginBottom: 3,
                    }}
                  >
                    {senderLabel(m)}
                  </div>
                  <div
                    style={{
                      background: mine ? brand : '#27272a',
                      color: mine ? '#fff' : '#f4f4f5',
                      padding: '8px 11px',
                      borderRadius: 12,
                      fontSize: 13,
                      lineHeight: 1.4,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {m.content_text}
                  </div>
                </div>
              )
            })}
            <div ref={bottomRef} />
          </div>

          {chips.length > 0 && messages.length < 3 ? (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                padding: '0 12px 8px',
              }}
            >
              {chips.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={!sessionToken || sending}
                  onClick={() => void sendText(q)}
                  style={{
                    background: '#27272a',
                    border: '1px solid #3f3f46',
                    color: '#e4e4e7',
                    borderRadius: 999,
                    padding: '6px 10px',
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  {q}
                </button>
              ))}
            </div>
          ) : null}

          {config?.continueWhatsappEnabled ? (
            <div style={{ padding: '0 12px 8px' }}>
              <button
                type="button"
                onClick={() => void mintWhatsappContinue()}
                disabled={!sessionToken}
                style={{
                  width: '100%',
                  background: 'transparent',
                  border: '1px solid #3f3f46',
                  color: '#a1a1aa',
                  borderRadius: 10,
                  padding: '8px 10px',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                Continue on WhatsApp
              </button>
              {waRef ? (
                <p
                  style={{
                    marginTop: 6,
                    fontSize: 11,
                    color: '#a1a1aa',
                    wordBreak: 'break-all',
                  }}
                >
                  Reference (send this from WhatsApp to link — a click alone
                  does not claim): {waRef}
                </p>
              ) : null}
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              style={{
                margin: '0 14px 8px',
                padding: '8px 10px',
                borderRadius: 8,
                background: '#450a0a',
                color: '#fecaca',
                fontSize: 12,
              }}
            >
              {error}
              <button
                type="button"
                onClick={() => void startSession()}
                style={{
                  marginLeft: 8,
                  background: 'transparent',
                  border: 0,
                  color: '#fda4af',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Retry
              </button>
            </div>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
            style={{
              display: 'flex',
              gap: 8,
              padding: 12,
              borderTop: '1px solid #27272a',
              background: '#16161d',
            }}
          >
            <label
              htmlFor="widget-input"
              className="sr-only"
              style={{
                position: 'absolute',
                width: 1,
                height: 1,
                overflow: 'hidden',
              }}
            >
              Message
            </label>
            <input
              id="widget-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Type a message…"
              disabled={!sessionToken || sending}
              style={{
                flex: 1,
                background: '#0b0b0f',
                border: '1px solid #3f3f46',
                borderRadius: 10,
                padding: '10px 12px',
                color: '#f4f4f5',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              disabled={!sessionToken || sending || !text.trim()}
              style={{
                background: brand,
                color: '#fff',
                border: 0,
                borderRadius: 10,
                padding: '0 14px',
                fontWeight: 600,
                cursor: 'pointer',
                opacity: !sessionToken || sending || !text.trim() ? 0.5 : 1,
              }}
            >
              Send
            </button>
          </form>
        </>
      )}
    </div>
  )
}
