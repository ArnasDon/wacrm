'use client'
import { useState } from 'react'
import { useAuth } from '@/hooks/use-auth'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'
export function InterfaceModeSwitch() {
  const t = useTranslations("SimpleView")
  const { account, canEditSettings, refreshProfile } = useAuth()
  const [saving, setSaving] = useState(false)
  if (!canEditSettings || !account) return null
  async function change(full: boolean) {
    setSaving(true)
    try {
      const res = await fetch('/api/interface-mode', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: full ? 'full' : 'simple' }) })
      if (!res.ok) throw new Error()
      await refreshProfile()
      toast.success(t('switchSuccess'))
    } catch { toast.error(t('switchError')) }
    finally { setSaving(false) }
  }
  return <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-4">
    <div><label htmlFor="show-all-features" className="font-medium">{t('switchTitle')}</label>
      <p className="text-sm text-muted-foreground">{t('switchHint')}</p></div>
    {!account.interfaceModeAvailable && <p className="text-sm text-muted-foreground">{t('migrationHint')}</p>}
    <Switch id="show-all-features" checked={account.interface_mode === 'full'} disabled={saving || !account.interfaceModeAvailable}
      onCheckedChange={v => void change(v)} />
  </div>
}
