import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { buttonVariants } from '@/components/ui/button'

export default async function NotFound() {
  const t = await getTranslations('Ui.problem')
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="max-w-md space-y-2">
        <h1 className="text-foreground text-lg font-semibold">{t('notFoundTitle')}</h1>
        <p className="text-muted-foreground text-sm">{t('notFoundText')}</p>
      </div>
      <Link href="/dashboard" className={buttonVariants()}>{t('goHome')}</Link>
    </main>
  )
}
