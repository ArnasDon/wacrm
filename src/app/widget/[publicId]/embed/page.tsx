'use client'

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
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
  offlineMessage?: string | null
  agentsOnline?: boolean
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

/** Collapse accidental duplicate bubbles (e.g. double-seeded welcome). */
function dedupeConsecutive(messages: Msg[]): Msg[] {
  const out: Msg[] = []
  for (const m of messages) {
    const prev = out[out.length - 1]
    if (
      prev &&
      prev.sender_type === m.sender_type &&
      (prev.content_text || '').trim() === (m.content_text || '').trim()
    ) {
      continue
    }
    out.push(m)
  }
  return out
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
  const [contactReady, setContactReady] = useState(false)
  const [formName, setFormName] = useState('')
  const [formPhone, setFormPhone] = useState('')
  const [formEmail, setFormEmail] = useState('')
  const [formSaving, setFormSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [awaitingReply, setAwaitingReply] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const pollAfter = useRef<string | null>(null)
  const sessionBootRef = useRef(false)
  /** ISO time when we started waiting; ignore older bot bubbles after reload. */
  const awaitingSinceRef = useRef<string | null>(null)
  const attribution = useMemo(
    () => readAttribution(searchParams),
    [searchParams],
  )
  const visibleMessages = useMemo(
    () => dedupeConsecutive(messages),
    [messages],
  )

  const brand = config?.brandColor || '#6d28d9'
  const title = config?.brandName || config?.name || 'Chat'
  const chips = (config?.suggestedQuestions || []).filter(Boolean).slice(0, 6)

  const hasCustomerMsg = messages.some((m) => m.sender_type === 'customer')
  const showContactForm = Boolean(sessionToken && !contactReady && hasCustomerMsg)
  const chatLocked = showContactForm

  const storageKey = useMemo(
    () => `${VISITOR_KEY_PREFIX}${publicId}`,
    [publicId],
  )

  const startSession = useCallback(async () => {
    if (sessionBootRef.current) return
    sessionBootRef.current = true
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
        sessionBootRef.current = false
        setError(data.error || `Session failed (${res.status})`)
        return
      }
      localStorage.setItem(storageKey, data.visitorKey)
      setSessionToken(data.sessionToken)
      setConfig(data.config)
      setContactReady(Boolean(data.contactReady))
      if (data.config?.consentNotice) setConsentOk(false)
      else setConsentOk(true)
    } catch (err) {
      sessionBootRef.current = false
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
    if (typeof data.agentsOnline === 'boolean') {
      setConfig((prev) =>
        prev ? { ...prev, agentsOnline: data.agentsOnline } : prev,
      )
    }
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
  }, [visibleMessages, showContactForm, awaitingReply])

  // Clear typing once a bot/agent message arrives at/after we started waiting.
  useEffect(() => {
    if (!awaitingReply) return
    const since = awaitingSinceRef.current
    const hasNewAssistant = messages.some((m) => {
      if (m.sender_type !== 'bot' && m.sender_type !== 'agent') return false
      if (!since) return true
      return m.created_at >= since
    })
    if (hasNewAssistant) {
      awaitingSinceRef.current = null
      setAwaitingReply(false)
      return
    }
    const timeout = window.setTimeout(() => {
      awaitingSinceRef.current = null
      setAwaitingReply(false)
    }, 12_000)
    return () => window.clearTimeout(timeout)
  }, [messages, awaitingReply])

  const beginAwaitingReply = () => {
    awaitingSinceRef.current = new Date().toISOString()
    setAwaitingReply(true)
  }

  const clearAwaitingReply = () => {
    awaitingSinceRef.current = null
    setAwaitingReply(false)
  }

  const sendText = async (outgoing: string) => {
    if (!sessionToken || !outgoing.trim() || sending || chatLocked) return
    setSending(true)
    setError(null)
    beginAwaitingReply()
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
        clearAwaitingReply()
        return
      }
      setMessages((prev) => [...prev, data.message as Msg])
      pollAfter.current = (data.message as Msg).created_at
      window.setTimeout(() => void loadMessages(), 800)
      window.setTimeout(() => void loadMessages(), 2200)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
      clearAwaitingReply()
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

  const submitContactForm = async () => {
    if (!sessionToken || formSaving) return
    setFormSaving(true)
    setFormError(null)
    try {
      const res = await fetch('/api/widget/contact', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Widget-Session': sessionToken,
        },
        body: JSON.stringify({
          name: formName.trim(),
          phone: formPhone.trim(),
          email: formEmail.trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setFormError(data.error || 'Could not save details')
        return
      }
      setContactReady(true)
      setFormError(null)
      beginAwaitingReply()
      // Full reload — merge may retarget the conversation thread.
      pollAfter.current = null
      setMessages([])
      window.setTimeout(() => void loadMessages(), 400)
      window.setTimeout(() => void loadMessages(), 1200)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error')
      clearAwaitingReply()
    } finally {
      setFormSaving(false)
    }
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

  const fieldStyle: CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    background: '#0b0b0f',
    border: '1px solid #3f3f46',
    borderRadius: 10,
    padding: '10px 12px',
    color: '#f4f4f5',
    outline: 'none',
    fontSize: 13,
  }

  const labelStyle: CSSProperties = {
    display: 'block',
    fontSize: 11,
    color: '#a1a1aa',
    marginBottom: 4,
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
      <style>{`
        @keyframes dc-typing-bounce {
          0%, 60%, 100% { opacity: 0.35; transform: translateY(0); }
          30% { opacity: 1; transform: translateY(-2px); }
        }
        .dc-typing-dot {
          display: inline-block;
          animation: dc-typing-bounce 1.2s infinite ease-in-out;
        }
        .dc-typing-dot:nth-child(2) { animation-delay: 0.15s; }
        .dc-typing-dot:nth-child(3) { animation-delay: 0.3s; }
      `}</style>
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
          <div
            style={{
              fontSize: 11,
              color: config?.agentsOnline ? '#86efac' : '#a1a1aa',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span
              aria-hidden
              style={{
                width: 7,
                height: 7,
                borderRadius: 999,
                background: config?.agentsOnline ? '#22c55e' : '#71717a',
                display: 'inline-block',
              }}
            />
            {config?.agentsOnline
              ? 'Agents online'
              : config?.offlineMessage?.trim() || 'We are offline'}
          </div>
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
            {visibleMessages.map((m) => {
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

            {showContactForm ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void submitContactForm()
                }}
                style={{
                  alignSelf: 'stretch',
                  marginTop: 4,
                  background: '#16161d',
                  border: '1px solid #3f3f46',
                  borderRadius: 14,
                  padding: 14,
                  display: 'grid',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontWeight: 650, fontSize: 13 }}>
                    Your details
                  </div>
                  <div style={{ fontSize: 12, color: '#a1a1aa', marginTop: 2 }}>
                    Fill this in so we can continue with next steps.
                  </div>
                </div>

                <div>
                  <label htmlFor="dc-full-name" style={labelStyle}>
                    Full name
                  </label>
                  <input
                    id="dc-full-name"
                    name="name"
                    autoComplete="name"
                    required
                    minLength={2}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Your full name"
                    style={fieldStyle}
                  />
                </div>

                <div>
                  <label htmlFor="dc-phone" style={labelStyle}>
                    Phone number
                  </label>
                  <input
                    id="dc-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    required
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    style={fieldStyle}
                  />
                </div>

                <div>
                  <label htmlFor="dc-email" style={labelStyle}>
                    Email ID
                  </label>
                  <input
                    id="dc-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="you@company.com"
                    style={fieldStyle}
                  />
                </div>

                {formError ? (
                  <div
                    role="alert"
                    style={{
                      fontSize: 12,
                      color: '#fecaca',
                      background: '#450a0a',
                      borderRadius: 8,
                      padding: '8px 10px',
                    }}
                  >
                    {formError}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={
                    formSaving ||
                    formName.trim().length < 2 ||
                    formPhone.trim().length < 8 ||
                    !formEmail.includes('@')
                  }
                  style={{
                    background: brand,
                    color: '#fff',
                    border: 0,
                    borderRadius: 10,
                    padding: '11px 14px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    opacity:
                      formSaving ||
                      formName.trim().length < 2 ||
                      formPhone.trim().length < 8 ||
                      !formEmail.includes('@')
                        ? 0.5
                        : 1,
                  }}
                >
                  {formSaving ? 'Saving…' : 'Continue'}
                </button>
              </form>
            ) : null}

            {awaitingReply && !showContactForm ? (
              <div
                style={{ alignSelf: 'flex-start', maxWidth: '85%' }}
                aria-live="polite"
                aria-label="Assistant is typing"
              >
                <div
                  style={{
                    fontSize: 10,
                    color: '#71717a',
                    marginBottom: 3,
                  }}
                >
                  Assistant
                </div>
                <div
                  style={{
                    background: '#27272a',
                    color: '#a1a1aa',
                    padding: '10px 14px',
                    borderRadius: 12,
                    fontSize: 18,
                    letterSpacing: 2,
                    lineHeight: 1,
                  }}
                >
                  <span className="dc-typing-dot">·</span>
                  <span className="dc-typing-dot">·</span>
                  <span className="dc-typing-dot">·</span>
                </div>
              </div>
            ) : null}

            <div ref={bottomRef} />
          </div>

          {chips.length > 0 && visibleMessages.length < 3 && !chatLocked ? (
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

          {config?.continueWhatsappEnabled && contactReady ? (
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
                onClick={() => {
                  sessionBootRef.current = false
                  void startSession()
                }}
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
              placeholder={
                chatLocked
                  ? 'Fill the form above to continue…'
                  : 'Type a message…'
              }
              disabled={!sessionToken || sending || chatLocked}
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
              disabled={
                !sessionToken || sending || chatLocked || !text.trim()
              }
              style={{
                background: brand,
                color: '#fff',
                border: 0,
                borderRadius: 10,
                padding: '0 14px',
                fontWeight: 600,
                cursor: 'pointer',
                opacity:
                  !sessionToken || sending || chatLocked || !text.trim()
                    ? 0.5
                    : 1,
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
