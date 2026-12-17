import { useEffect, useState, useCallback, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { subscribeAccountChannel } from '@/lib/inbox/account-channel'
import { latestPulse, subscribePulse } from '@/lib/inbox/pulse'
import { CallPeerSession, type CallPeerState } from '@/lib/calls/peer'
import { startRingtone, stopRingtone, registerAudioUnlockListener } from '@/lib/calls/ringtone'

export interface CallContactContext {
  id?: string
  name?: string
  phone?: string
  avatarUrl?: string | null
  lastMessageText?: string | null
}

export interface CallSessionData {
  id: string
  accountId: string
  conversationId: string | null
  contactId: string | null
  waCallId?: string
  offerSdp?: string
  direction?: 'USER_INITIATED' | 'BUSINESS_INITIATED'
  status: 'ringing' | 'claimed' | 'connected' | 'ended' | 'rejected' | 'failed'
  expiresAt: string
  contact?: CallContactContext
}

interface CallSnapshot extends CallSessionData {
  canAnswer: boolean
  canControl: boolean
  outgoingAnswer?: string
  outcome?: 'accepted' | 'missed' | 'rejected' | 'failed'
}

async function getCall(id: string, signal?: AbortSignal): Promise<CallSnapshot | null> {
  const response = await fetch(`/api/calls/${id}`, { cache: 'no-store', signal })
  if ([401, 403, 404].includes(response.status)) return null
  if (!response.ok) throw new Error('no_status')
  return response.json()
}

async function callContext<T extends Pick<CallSessionData, 'accountId' | 'contactId' | 'contact'>>(call: T): Promise<T> {
  if (!call.contactId) return call
  const { data } = await createClient().from('contacts').select('id, name, phone, avatar_url')
    .eq('account_id', call.accountId).eq('id', call.contactId).maybeSingle()
  return data ? { ...call, contact: { id: data.id, name: data.name, phone: data.phone, avatarUrl: data.avatar_url } } : call
}

export function useIncomingCalls() {
  const { user, account, workspacePermissions } = useAuth()
  const accountId = account?.id
  const userId = user?.id
  const canAnswer = workspacePermissions?.has('calls.control') ?? false
  const pathname = usePathname()
  const t = useTranslations('Calls')
  const [incomingSession, setIncomingSession] = useState<CallSessionData | null>(null)
  const [activeSession, setActiveSession] = useState<CallSessionData | null>(null)
  const [peerState, setPeerState] = useState<CallPeerState>('idle')
  const [isMuted, setIsMuted] = useState(false)
  const [callDuration, setCallDuration] = useState(0)
  const [audioBlocked, setAudioBlocked] = useState(false)
  const peer = useRef<CallPeerSession | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const incoming = useRef<CallSessionData | null>(null)
  const linkSeen = useRef('')
  const activeId = useRef<string | null>(null)
  const ringGeneration = useRef(0)

  const clearIncoming = useCallback((id?: string) => {
    if (id && incoming.current?.id !== id) return
    ++ringGeneration.current
    incoming.current = null
    setIncomingSession(null)
    stopRingtone()
  }, [])

  const clearActive = useCallback(() => {
    peer.current?.cleanup()
    peer.current = null
    activeId.current = null
    if (audio.current) audio.current.srcObject = null
    setAudioBlocked(false)
    setActiveSession(null)
  }, [])

  useEffect(() => {
    const element = document.createElement('audio')
    element.autoplay = false
    element.setAttribute('playsinline', '')
    element.hidden = true
    document.body.appendChild(element)
    audio.current = element
    const unregister = registerAudioUnlockListener()
    return () => {
      element.remove()
      audio.current = null
      unregister()
    }
  }, [])

  const playAudio = useCallback(() => {
    if (!audio.current?.srcObject) return
    void audio.current.play().then(() => setAudioBlocked(false), () => setAudioBlocked(true))
  }, [])

  // Whether calls are handed out to the team. Null until it is known.
  const distributed = useRef<boolean | null>(null)
  useEffect(() => {
    distributed.current = null
    if (!accountId || !canAnswer) return
    const controller = new AbortController()
    void fetch('/api/calls/settings', { cache: 'no-store', signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { distributed.current = data?.settings?.distribution_enabled === true })
      .catch(() => {})
    return () => controller.abort()
  }, [accountId, canAnswer])

  useEffect(() => {
    if (!userId || !accountId) return
    const scope = `${userId}:${accountId}`
    const db = createClient()
    const controller = new AbortController()
    async function reveal(id: string, linked = false) {
      const version = ++ringGeneration.current
      const row = await getCall(id, controller.signal)
      if (controller.signal.aborted || version !== ringGeneration.current) return
      if (row && row.accountId === accountId && row.canAnswer && !activeId.current) {
        const enriched = await callContext(row)
        if (controller.signal.aborted || version !== ringGeneration.current ||
          activeId.current || new Date(row.expiresAt).getTime() <= Date.now()) return
        incoming.current = enriched
        setIncomingSession(enriched)
        startRingtone()
      } else if (linked) {
        const description = row?.outcome === 'missed' ? t('missedCall')
          : row?.status === 'rejected' ? t('rejectedCall')
          : row?.status === 'claimed' || row?.status === 'connected' ? t('handledByTeam')
          : row?.status === 'ended' ? t('callEnded') : t('callUnavailable')
        toast.info(description)
      } else {
        clearIncoming(id)
      }
    }
    async function recover() {
      const callId = new URLSearchParams(window.location.search).get('call')
      const link = `${accountId}:${callId}`
      if (callId && linkSeen.current !== link) {
        linkSeen.current = link
        await reveal(callId, true)
        return
      }
      const { data } = await db.from('call_sessions').select('id').eq('account_id', accountId)
        .eq('status', 'ringing').gt('expires_at', new Date().toISOString())
        .contains('ring_user_ids', [userId]).order('expires_at').limit(1).maybeSingle()
      if (data && !controller.signal.aborted) await reveal(data.id)
    }
    const refresh = () => { if (!document.hidden) void recover().catch(() => {}) }
    refresh()
    // A phone rings for under a minute. Realtime drops events above its rate
    // limit, for example during a broadcast, and while reconnecting. This still
    // finds the call in time to answer it. Only for whoever gets calls: the
    // first one ever, if its event is lost, is found by the tab's pulse.
    const safety = setInterval(() => {
      if (incoming.current || activeId.current) return
      if (distributed.current || latestPulse(scope)?.calls) refresh()
    }, 5000)
    document.addEventListener('visibilitychange', refresh)
    const stopPulse = subscribePulse(({ ringing }) => {
      if (ringing && !incoming.current && !activeId.current) void reveal(ringing).catch(() => {})
    })
    // Already connected on changing screens: that is not a recovery.
    let listening = false
    const stopChannel = subscribeAccountChannel(db, { userId, accountId }, {
      connected: (ready) => { if (ready && listening) refresh() },
      call: ({ new: payload }) => {
        const row = payload as { id?: unknown; status?: string; ring_user_ids?: string[] }
        if (typeof row.id !== 'string' || !row.status) return
        if (row.status === 'ringing' && row.ring_user_ids?.includes(userId)) {
          void reveal(row.id).catch(() => {})
        } else if (['claimed', 'connected', 'ended', 'rejected', 'failed'].includes(row.status)) {
          // An event may overtake the contact lookup for an earlier ringing event.
          if (row.ring_user_ids?.includes(userId)) ++ringGeneration.current
          clearIncoming(row.id)
          if (activeId.current === row.id && ['ended', 'rejected', 'failed'].includes(row.status)) clearActive()
        }
      },
    })
    listening = true

    return () => {
      controller.abort()
      clearInterval(safety)
      document.removeEventListener('visibilitychange', refresh)
      stopPulse()
      stopChannel()
    }
  }, [accountId, userId, pathname, t, clearActive, clearIncoming])

  useEffect(() => () => {
    stopRingtone()
    peer.current?.cleanup()
    peer.current = null
    activeId.current = null
    incoming.current = null
    if (audio.current) audio.current.srcObject = null
  }, [accountId, userId])

  useEffect(() => {
    if (!incomingSession) return
    const wait = Math.max(0, new Date(incomingSession.expiresAt).getTime() - Date.now())
    const timer = window.setTimeout(() => clearIncoming(incomingSession.id), wait)
    // For the same reason, stop ringing once the caller gives up or a colleague
    // answers, even if that event never arrives.
    const controller = new AbortController()
    const check = window.setInterval(() => {
      void getCall(incomingSession.id, controller.signal).then((call) => {
        if (!call?.canAnswer && !controller.signal.aborted) clearIncoming(incomingSession.id)
      }).catch(() => {})
    }, 3000)
    return () => { window.clearTimeout(timer); window.clearInterval(check); controller.abort() }
  }, [clearIncoming, incomingSession])

  useEffect(() => {
    if (!activeSession || !['pre_accepted', 'connecting', 'connected'].includes(peerState)) return
    const controller = new AbortController()
    let fetching = false
    const seconds = Date.now() - callDuration * 1000
    async function refresh() {
      if (fetching || !activeSession) return
      fetching = true
      try {
        const call = await getCall(activeSession.id, controller.signal)
        if (controller.signal.aborted) return
        if (!call?.canControl || ['ended', 'rejected', 'failed'].includes(call.status)) {
          clearActive()
          toast.info(t(activeSession.direction === 'BUSINESS_INITIATED' && peerState !== 'connected'
            ? call?.outcome === 'rejected' ? 'customerDeclined' : 'customerUnavailable' : 'callEnded'))
          return
        }
        if (activeSession.direction === 'BUSINESS_INITIATED' && peerState === 'pre_accepted') {
          if (call.outgoingAnswer) await peer.current?.setOutgoingAnswer(call.outgoingAnswer)
          if (call.status === 'connected') await peer.current?.setPickedUp()
        }
        if (peerState === 'connected') setCallDuration(Math.floor((Date.now() - seconds) / 1000))
      } catch {
        // Realtime and the next poll can recover from a transient network loss.
      } finally {
        fetching = false
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 1000)
    return () => { clearInterval(timer); controller.abort() }
    // The clock is anchored on the transition to a connected peer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession, peerState, clearActive, t])

  const makePeer = useCallback(async (session: CallSessionData, skipTranscription: boolean) => {
    if (activeId.current) return null
    activeId.current = session.id
    setActiveSession(session)
    setPeerState('idle')
    setCallDuration(0)
    setIsMuted(false)
    const ice = await fetch('/api/calls/ice', { cache: 'no-store' })
      .then((result) => result.ok ? result.json() : null).catch(() => null)
    if (activeId.current !== session.id) return null
    const connection = new CallPeerSession({
      callSessionId: session.id, offerSdp: session.offerSdp ?? '', skipTranscription,
      iceServers: ice?.servers,
      onStateChange: (state, error) => {
        if (activeId.current !== session.id) return
        setPeerState(state)
        if (state === 'connected') playAudio()
        if (state === 'failed' || state === 'ended') {
          clearActive()
          if (error) toast.error(t(error))
        }
      },
      onRemoteTrack: (_track, stream) => {
        if (!audio.current) return
        audio.current.srcObject = stream
        if (peer.current?.getState() === 'connected') playAudio()
      },
    })
    peer.current = connection
    return connection
  }, [clearActive, playAudio, t])

  const answerCall = useCallback(async (skipTranscription = false) => {
    const target = incoming.current
    if (!target) return
    clearIncoming()
    const connection = await makePeer(target, skipTranscription)
    await connection?.answer()
  }, [clearIncoming, makePeer])

  const dialCall = useCallback(async (conversationId: string, contactId: string | null, skipTranscription: boolean) => {
    if (!accountId || incoming.current || activeId.current) return
    const connection = await makePeer({
      id: crypto.randomUUID(), accountId, conversationId, contactId, status: 'claimed', direction: 'BUSINESS_INITIATED',
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    }, skipTranscription)
    if (!connection) return
    // The name is decoration: it must not hold back the call.
    void callContext<Pick<CallSessionData, 'accountId' | 'contactId' | 'contact'>>({ accountId, contactId }).then(({ contact }) => {
      if (contact && peer.current === connection) setActiveSession((current) => current && { ...current, contact })
    }).catch(() => {})
    await connection.dial(conversationId)
  }, [accountId, makePeer])

  const rejectCall = useCallback(async () => {
    const target = incoming.current
    if (!target) return
    const response = await fetch(`/api/calls/${target.id}/hangup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reject' }),
    }).catch(() => null)
    if (response?.ok || response?.status === 409) clearIncoming(target.id)
    else toast.error(t('connection_failed'))
  }, [clearIncoming, t])

  const hangupCall = useCallback(async () => {
    if (peer.current) await peer.current.hangup()
    else clearActive()
  }, [clearActive])
  const toggleMute = useCallback(() => { if (peer.current) setIsMuted(peer.current.toggleMute()) }, [])

  return { incomingSession, activeSession, callDuration, peerState, isMuted, audioBlocked, playAudio,
    answerCall, dialCall, rejectCall, hangupCall, toggleMute }
}
