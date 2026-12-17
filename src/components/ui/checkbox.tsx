"use client"

import * as React from "react"
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"
import { Check, Minus } from "lucide-react"

import { cn } from "@/lib/utils"

// Root: primary token when checked or indeterminate (responds to the active
// color theme), control border when unchecked. Mirrors switch.tsx conventions.
// Base UI renders a <span>: without `inline-flex` the size does not apply.
// The ::after is the 24 px target, wider under a finger; the box stays at 16.
function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer relative inline-flex size-4 align-middle shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-control bg-card shadow-sm transition-colors",
        "after:absolute after:-inset-[5px] pointer-coarse:after:-inset-x-[15px] pointer-coarse:after:-inset-y-[9px]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        "data-[checked]:border-control-on data-[checked]:bg-control-on data-[checked]:text-control-on-foreground",
        "data-[indeterminate]:border-control-on data-[indeterminate]:bg-control-on data-[indeterminate]:text-control-on-foreground",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current"
      >
        {props.indeterminate ? (
          <Minus className="size-3.5" />
        ) : (
          <Check className="size-3.5" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
