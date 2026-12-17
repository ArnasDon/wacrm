import type { ComponentProps } from "react"

import { Button } from "@/components/ui/button"

/**
 * A button that only shows an icon. `label` is required because it is the
 * only name a screen reader or voice control gets: include the object, as in
 * «Eliminar a Ana», not just the action. It also shows on hover.
 */
export function IconButton({
  label,
  size = "icon",
  variant = "ghost",
  ...props
}: Omit<ComponentProps<typeof Button>, "aria-label" | "title"> & {
  label: string
}) {
  return <Button size={size} variant={variant} {...props} aria-label={label} title={label} />
}
