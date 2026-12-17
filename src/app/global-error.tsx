'use client'

import { useEffect } from 'react'
import { reportClientError } from '@/lib/observability/client-errors'
import './globals.css'

// Replaces the root layout, so there is no text provider here: the same
// words as `Ui.problem`, in the language of the installation.
const TEXTS = {
  es: { title: 'La aplicación no se pudo mostrar', text: 'Tus datos están a salvo. Vuelve a intentarlo; si sigue igual, recarga la página.', retry: 'Reintentar', reload: 'Recargar la página' },
  en: { title: 'The app could not be shown', text: 'Your data is safe. Try again; if it keeps happening, reload the page.', retry: 'Try again', reload: 'Reload the page' },
  ko: { title: '앱을 표시할 수 없습니다', text: '데이터는 안전합니다. 다시 시도하고, 계속되면 페이지를 새로고침하세요.', retry: '다시 시도', reload: '페이지 새로고침' },
}

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportClientError('screen', error), [error])
  const configured = process.env.NEXT_PUBLIC_APP_LOCALE ?? 'en'
  const locale = configured in TEXTS ? (configured as keyof typeof TEXTS) : 'en'
  const t = TEXTS[locale]

  return (
    <html lang={locale} data-theme="violet" data-mode="dark">
      <body className="bg-background text-foreground font-sans">
        <title>{t.title}</title>
        <main role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="max-w-md space-y-2">
            <h1 className="text-lg font-semibold">{t.title}</h1>
            <p className="text-muted-foreground text-sm">{t.text}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => retry()} className="bg-primary text-primary-foreground min-h-11 rounded-lg px-4 text-sm font-medium">
              {t.retry}
            </button>
            <button type="button" onClick={() => window.location.reload()} className="border-border min-h-11 rounded-lg border px-4 text-sm font-medium">
              {t.reload}
            </button>
          </div>
        </main>
      </body>
    </html>
  )
}
