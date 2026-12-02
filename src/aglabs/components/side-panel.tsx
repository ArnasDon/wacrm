"use client";

// AG LABS: the settings panel of Tom and of the customer-service agent.
// From 640px it is a column beside the chat; on a phone it is a full-width
// Sheet, so focus moves into it, Escape closes it, nothing behind it can be
// reached and focus goes back where it was.
import { useSyncExternalStore, type ReactNode } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

const WIDE = "(min-width: 640px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True from Tailwind's `sm` breakpoint. The server render assumes wide. */
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true
  );
}

export function SidePanel({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Read by screen readers on the phone version. */
  title: string;
  children: ReactNode;
}) {
  const wide = useWide();
  if (wide) {
    if (!open) return null;
    return (
      <aside
        aria-label={title}
        className="flex min-h-0 w-[320px] shrink-0 flex-col border-l border-border bg-background"
      >
        {children}
      </aside>
    );
  }
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" showCloseButton={false} className="w-full gap-0 bg-background p-0 data-[side=right]:w-full">
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
