'use client'
import { useAuth } from '@/hooks/use-auth'
import FullDashboard from '@/components/dashboard/full-dashboard'
import { SimpleDashboard } from '@/components/dashboard/simple-dashboard'
import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'
export default function DashboardPage() {
  const { account, profileLoading, refreshProfile } = useAuth()
  const t = useTranslations('SimpleView')
  if (profileLoading) return <div aria-busy="true" className="min-h-40">{t('loading')}</div>
  if (!account) return <div role="alert" className="simple-panel">{t('loadError')} <Button onClick={() => void refreshProfile()}>{t('retry')}</Button></div>
  return account.interface_mode === 'simple' ? <SimpleDashboard /> : <FullDashboard />
}
