"use client"

import { useId, type ReactNode } from "react"

import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

export interface FieldControl {
  id: string
  required?: true
  "aria-invalid"?: true
  "aria-describedby"?: string
}

/**
 * One form field: label, control, hint and error, already associated.
 * Spread what it hands over on the control, whichever it is:
 *
 *   <Field label={t("phone")} error={errors.phone} required>
 *     {(control) => <Input {...control} value={phone} onChange={…} />}
 *   </Field>
 *
 * For a Select, spread it on `SelectTrigger`. The error is announced when it
 * appears and read again when the control takes focus.
 */
export function Field({
  label,
  hint,
  error,
  required,
  className,
  labelClassName,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  required?: boolean
  className?: string
  labelClassName?: string
  children: (control: FieldControl) => ReactNode
}) {
  const id = useId()
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ")

  return (
    <div data-slot="field" className={cn("grid gap-2", className)}>
      <Label htmlFor={id} className={labelClassName}>
        {label}
      </Label>
      {children({
        id,
        ...(required ? { required: true } : {}),
        ...(error ? { "aria-invalid": true } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      })}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  )
}

/** The error on its own, for a form that cannot use `Field`. */
export function FieldError({
  id,
  className,
  children,
}: {
  id?: string
  className?: string
  children?: ReactNode
}) {
  if (!children) return null
  return (
    <p id={id} role="alert" className={cn("text-xs text-destructive", className)}>
      {children}
    </p>
  )
}
