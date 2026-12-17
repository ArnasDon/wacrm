"use client"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * «Leave without saving?» for the two editors. The texts come from the
 * caller because each editor ships its own messages.
 */
export function UnsavedChangesDialog({
  open,
  title,
  description,
  stay,
  leave,
  onStay,
  onLeave,
}: {
  open: boolean
  title: string
  description: string
  stay: string
  leave: string
  onStay: () => void
  onLeave: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onStay()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="destructive" onClick={onLeave}>
            {leave}
          </Button>
          <Button onClick={onStay}>{stay}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
