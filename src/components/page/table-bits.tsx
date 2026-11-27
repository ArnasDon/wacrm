'use client'

import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { XIcon } from '@phosphor-icons/react'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { TableCell, TableHead } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/**
 * Shared table pieces so every list looks and behaves the same:
 * a small-radius card, a checkbox column, a row-number column and a
 * floating bulk bar.
 */

/** Small radius on purpose: tables read as sheets, cards as objects. */
export const TABLE_CARD = 'overflow-hidden rounded-md border border-border bg-card'

export function useRowSelection(ids: string[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Drop ids that left the list (filter change, delete) without an effect.
  const live = useMemo(() => {
    const keep = new Set(ids)
    return new Set([...selected].filter((id) => keep.has(id)))
  }, [ids, selected])
  const all = ids.length > 0 && ids.every((id) => live.has(id))
  const some = !all && ids.some((id) => live.has(id))
  const toggle = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const toggleAll = useCallback(() => {
    setSelected(all ? new Set() : new Set(ids))
  }, [all, ids])
  const clear = useCallback(() => setSelected(new Set()), [])
  return { selected: live, all, some, toggle, toggleAll, clear }
}

export type RowSelection = ReturnType<typeof useRowSelection>

export function SelectHead({ sel, disabled }: { sel: RowSelection; disabled?: boolean }) {
  const t = useTranslations('Common.table')
  return (
    <>
      <TableHead className="w-10 pl-4">
        <Checkbox
          checked={sel.all}
          indeterminate={sel.some}
          onCheckedChange={sel.toggleAll}
          disabled={disabled}
          aria-label={t('selectAll')}
        />
      </TableHead>
      <TableHead className="w-10 text-muted-foreground">#</TableHead>
    </>
  )
}

export function SelectCells({ sel, id, index, label }: { sel: RowSelection; id: string; index: number; label: string }) {
  return (
    <>
      <TableCell className="pl-4" onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={sel.selected.has(id)} onCheckedChange={() => sel.toggle(id)} aria-label={label} />
      </TableCell>
      <TableCell className="text-xs text-muted-foreground tabular-nums">{index + 1}</TableCell>
    </>
  )
}

/** Floating bar shown while rows are selected. */
export function SelectionBar({ sel, children }: { sel: RowSelection; children?: ReactNode }) {
  const t = useTranslations('Common.table')
  if (sel.selected.size === 0) return null
  return (
    <div
      className={cn(
        'fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-border bg-popover p-1.5 pl-3 shadow-lg',
      )}
    >
      <span className="pr-2 text-sm font-medium tabular-nums">{t('selected', { count: sel.selected.size })}</span>
      {children}
      <Button variant="ghost" size="icon-sm" onClick={sel.clear} aria-label={t('clear')}>
        <XIcon />
      </Button>
    </div>
  )
}
