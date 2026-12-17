"use client";

import { useState, type ComponentType, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { useBackToClose } from "@/lib/inbox/back-layers";
import { cn } from "@/lib/utils";

/** Turns a centred DialogContent into a bottom sheet below lg. */
export const MOBILE_DIALOG_SHEET =
  "max-lg:top-auto max-lg:bottom-0 max-lg:left-0 max-lg:max-h-[85dvh] max-lg:max-w-none! max-lg:translate-x-0 max-lg:translate-y-0 max-lg:overflow-y-auto max-lg:rounded-b-none max-lg:rounded-t-2xl max-lg:pb-[max(1rem,env(safe-area-inset-bottom))] max-lg:pl-[max(1rem,env(safe-area-inset-left))] max-lg:pr-[max(1rem,env(safe-area-inset-right))] max-lg:shadow-[0_0_0_100vmax_rgb(16_19_27/0.35)]";

type Icon = ComponentType<{ className?: string }>;

interface ActionSheetProps {
  title: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Rendered as a Menu.Trigger; omit for sheets opened from another one. */
  trigger?: ReactNode;
  triggerProps?: Omit<Menu.Trigger.Props, "children">;
  children: ReactNode;
}

const pageAnchor = () => document.body;

/**
 * Bottom sheet with menu semantics: focus moves in and back, arrow keys
 * work, and choosing an item or going back closes it. Mobile only; desktop
 * keeps its anchored dropdowns.
 */
export function ActionSheet({ title, open, onOpenChange, trigger, triggerProps, children }: ActionSheetProps) {
  const [opened, setOpened] = useState(false);
  const isOpen = open ?? opened;
  const change = (next: boolean) => {
    setOpened(next);
    onOpenChange?.(next);
  };
  useBackToClose(isOpen, () => change(false));
  return (
    <Menu.Root open={isOpen} onOpenChange={(next) => change(next)}>
      {trigger && <Menu.Trigger {...triggerProps}>{trigger}</Menu.Trigger>}
      <Menu.Portal>
        <Menu.Backdrop className="fixed inset-0 z-50 bg-[rgb(16_19_27/0.35)] transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 lg:hidden" />
        {/* The sheet sits at the bottom by CSS. It still needs an anchor:
            without one Base UI never considers it positioned and keeps it
            at opacity 0, and sheets opened from code have no trigger. */}
        <Menu.Positioner anchor={pageAnchor} className="fixed! inset-x-0! top-auto! bottom-0! isolate z-50 h-auto! w-full! transform-none! outline-none lg:hidden">
          <Menu.Popup
            aria-label={title}
            className="bg-background text-foreground max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl pt-2 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] pb-[max(1rem,env(safe-area-inset-bottom))] outline-none transition-transform duration-200 ease-out data-ending-style:translate-y-10 data-starting-style:translate-y-10 motion-reduce:transition-none"
          >
            <div aria-hidden className="bg-muted-foreground/40 mx-auto mb-3 h-1 w-9 rounded-full" />
            <p aria-hidden className="mb-2 text-[17px] font-semibold">{title}</p>
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

const ROW =
  "flex min-h-12 w-full cursor-default items-center gap-3 border-b py-2 text-left text-sm outline-none select-none last:border-b-0 data-disabled:opacity-45 data-highlighted:bg-muted/60";

interface SheetItemProps {
  icon: Icon;
  children: ReactNode;
  trailing?: ReactNode;
  disabled?: boolean;
  destructive?: boolean;
  onClick: () => void;
}

export function SheetItem({ icon: Icon, children, trailing, disabled, destructive, onClick }: SheetItemProps) {
  return (
    <Menu.Item disabled={disabled} onClick={onClick} className={cn(ROW, destructive && "text-destructive")}>
      <Icon className={cn("size-5 shrink-0", !destructive && "text-muted-foreground")} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing ?? <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />}
    </Menu.Item>
  );
}

export interface SheetOption {
  value: string;
  label: string;
  icon: Icon;
  detail?: ReactNode;
  iconClassName?: string;
}

/** Single choice. Picking the current value again only closes the sheet. */
export function SheetOptions({ value, options, onSelect }: {
  value: string | null;
  options: SheetOption[];
  onSelect: (value: string) => void;
}) {
  return (
    <Menu.RadioGroup value={value} onValueChange={(next) => onSelect(String(next))}>
      {options.map(({ value: option, label, icon: Icon, detail, iconClassName }) => (
        <Menu.RadioItem key={option} value={option} closeOnClick className={ROW}>
          <Icon className={cn("text-muted-foreground size-5 shrink-0", iconClassName)} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {detail}
          <Menu.RadioItemIndicator><Check className="text-primary size-4" /></Menu.RadioItemIndicator>
        </Menu.RadioItem>
      ))}
    </Menu.RadioGroup>
  );
}
