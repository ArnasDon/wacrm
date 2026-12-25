'use client'
import { useEffect, useState } from 'react'
import { useAuth } from '@/hooks/use-auth'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { validHours, type HandoffHours } from '@/lib/handoff/hours'
import { toast } from 'sonner'

const days = ['mon','tue','wed','thu','fri','sat','sun']
export function HandoffHoursCard() {
  const { accountId, accountRole } = useAuth()
  const [value, setValue] = useState<HandoffHours | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!accountId) return
    let active = true
    fetch('/api/handoff/settings').then(r => { if (!r.ok) throw new Error(); return r.json() })
      .then(data => { if (active) setValue(data.settings ?? {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        hours: Object.fromEntries(days.map(d => [d, null])), reminder_minutes: 30,
      }) }).catch(() => { if (active) toast.error('Could not load handoff settings') })
    return () => { active = false }
  }, [accountId])
  if (!value) return null
  const disabled = accountRole !== 'owner' || saving
  async function save() {
    if (!validHours(value)) { toast.error('Check the timezone and opening hours'); return }
    setSaving(true)
    try {
      const r = await fetch('/api/handoff/settings', { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
      if (!r.ok) throw new Error()
      toast.success('Handoff hours saved')
    } catch { toast.error('Could not save handoff hours') }
    finally { setSaving(false) }
  }
  return <Card className="mt-6"><CardHeader><CardTitle>Handoff reminders</CardTitle></CardHeader>
    <CardContent className="space-y-4 text-sm">
      <p>Set the account’s local opening hours. Reminders begin only after saving. Leave a day closed when the business is closed.</p>
      <div className="grid gap-2"><Label>Time zone (IANA, e.g. Africa/Nairobi)</Label>
        <Input disabled={disabled} value={value.timezone} onChange={e => setValue({ ...value, timezone: e.target.value })} /></div>
      {days.map(d => { const h = value.hours[d]; return <div key={d} className="flex items-center gap-2">
        <label className="w-16 capitalize"><input type="checkbox" disabled={disabled} checked={!!h}
          onChange={e => setValue({ ...value, hours: { ...value.hours, [d]: e.target.checked ? { open: '09:00', close: '17:00' } : null } })} /> {d}</label>
        {h ? <><Input aria-label={d + ' opens'} type="time" disabled={disabled} value={h.open}
          onChange={e => setValue({ ...value, hours: { ...value.hours, [d]: { ...h, open: e.target.value } } })} />
          <Input aria-label={d + ' closes'} type="time" disabled={disabled} value={h.close}
          onChange={e => setValue({ ...value, hours: { ...value.hours, [d]: { ...h, close: e.target.value } } })} /></> : <span>Closed</span>}
      </div> })}
      <div className="grid gap-2"><Label>Reminder interval in minutes</Label><Input type="number" min={1} max={1440}
        disabled={disabled} value={value.reminder_minutes}
        onChange={e => setValue({ ...value, reminder_minutes: Number(e.target.value) })} /></div>
      <Button disabled={disabled} onClick={() => void save()}>Save hours</Button>
    </CardContent></Card>
}

