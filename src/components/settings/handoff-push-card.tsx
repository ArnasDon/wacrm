'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from 'sonner'

function decodeKey(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}
export function HandoffPushCard() {
  const [busy, setBusy] = useState(false)
  async function toggle(enable: boolean) {
    setBusy(true)
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
        throw new Error('Push is unavailable in this browser. On iPhone, add WACRM to the Home Screen first.')
      if (enable && await Notification.requestPermission() !== 'granted') throw new Error('Notification permission was not granted')
      const registration = await navigator.serviceWorker.register('/handoff-sw.js')
      await navigator.serviceWorker.ready
      const existing = await registration.pushManager.getSubscription()
      if (!enable) {
        if (existing) {
          const res = await fetch('/api/handoff/push', { method: 'DELETE',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: existing.endpoint }) })
          if (!res.ok) throw new Error('Could not remove subscription')
          await existing.unsubscribe()
        }
        toast.success('Handoff push disabled')
        return
      }
      const config = await fetch('/api/handoff/push').then(r => r.json())
      if (!config.publicKey) throw new Error('Push is not configured on this server yet')
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: decodeKey(config.publicKey),
      })
      const res = await fetch('/api/handoff/push', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(subscription.toJSON()) })
      if (!res.ok) throw new Error('Could not save subscription')
      toast.success('Handoff push enabled on this device')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Push setup failed') }
    finally { setBusy(false) }
  }
  return <Card className="mt-6"><CardHeader><CardTitle>Handoff push notifications</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      <p>Enable notifications on each device. Use HTTPS and allow notifications when prompted.</p>
      <p>On iPhone, open WACRM in Safari, tap Share, then Add to Home Screen. Open the installed app and enable notifications here.</p>
      <div className="flex gap-2"><Button disabled={busy} onClick={() => void toggle(true)}>Enable push</Button>
      <Button variant="outline" disabled={busy} onClick={() => void toggle(false)}>Disable on this device</Button></div>
    </CardContent></Card>
}

