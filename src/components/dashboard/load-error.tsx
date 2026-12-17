import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * What a screen shows when its data did not arrive: never a zero or «there is
 * nothing yet», which would pass for real figures.
 */
export function LoadError({
  message,
  retry,
  onRetry,
  className,
}: {
  message: string
  /** Label of the button, in the screen's own texts. */
  retry: string
  onRetry: () => void
  className?: string
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-center text-sm text-foreground',
        className,
      )}
    >
      <TriangleAlert aria-hidden className="size-4 shrink-0 text-destructive" />
      <span className="min-w-0">{message}</span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {retry}
      </Button>
    </div>
  )
}
