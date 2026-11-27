'use client'

import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

/**
 * Drop-in replacement for a native <select>: same value / onChange /
 * <option> / <optgroup> API, rendered with the shadcn (Base UI) Select so
 * the open menu matches the rest of the app instead of the OS widget.
 * Callers keep `onChange={(e) => fn(e.target.value)}` unchanged.
 */

type Opt = { value: string; label: ReactNode; disabled?: boolean }
type Group = { label: ReactNode | null; options: Opt[] }

type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean }
type GroupProps = { label?: ReactNode; children?: ReactNode }

function collect(children: ReactNode, groups: Group[], current: Group) {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return
    const el = child as ReactElement<OptionProps & GroupProps>
    if (el.type === 'option') {
      current.options.push({ value: String(el.props.value ?? ''), label: el.props.children, disabled: el.props.disabled })
    } else if (el.type === 'optgroup') {
      const g: Group = { label: el.props.label ?? null, options: [] }
      groups.push(g)
      collect(el.props.children, groups, g)
    } else if (el.props.children) {
      // Fragments and wrappers: keep walking.
      collect(el.props.children, groups, current)
    }
  })
}

export function SelectMenu({
  value,
  onChange,
  children,
  className,
  disabled,
  id,
  'aria-label': ariaLabel,
}: {
  value: string
  onChange: (e: { target: { value: string } }) => void
  children: ReactNode
  className?: string
  disabled?: boolean
  id?: string
  'aria-label'?: string
}) {
  const root: Group = { label: null, options: [] }
  const groups: Group[] = [root]
  collect(children, groups, root)
  const items = Object.fromEntries(groups.flatMap((g) => g.options.map((o) => [o.value, o.label])))

  return (
    <Select
      value={value}
      items={items}
      disabled={disabled}
      onValueChange={(v) => onChange({ target: { value: v == null ? '' : String(v) } })}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} className={cn('h-9 w-full bg-card', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {groups.map((g, gi) =>
          g.options.length === 0 ? null : g.label ? (
            <SelectGroup key={gi}>
              <SelectLabel>{g.label}</SelectLabel>
              {g.options.map((o) => (
                <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ) : (
            g.options.map((o) => (
              <SelectItem key={o.value || '__empty'} value={o.value} disabled={o.disabled}>
                {o.label}
              </SelectItem>
            ))
          ),
        )}
      </SelectContent>
    </Select>
  )
}
