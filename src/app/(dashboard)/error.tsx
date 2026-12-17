'use client'

import { ScreenError } from '@/lib/observability/screen-error'

export default function ErrorScreen(props: { error: unknown; retry: () => void }) {
  return <ScreenError {...props} />
}
