"use client";

// ============================================================
// GatedButton — Button + role-gated "Read-only" tooltip helper.
//
// The wider problem this solves:
//
//   A bare `<Button disabled title="Read-only — ...">` doesn't
//   render a tooltip in Safari or older Firefox because those
//   browsers don't fire mouse events on disabled form controls.
//   Title attributes only render when the element receives a
//   mouseover. The 9-PR multi-user series relied on this pattern
//   for every "read-only for viewer" CTA across the app, which
//   meant viewers on those browsers saw a silently-disabled
//   button with no explanation.
//
//   Wrapping the disabled button in a `<span title=...>` makes
//   the tooltip target a non-disabled ancestor that does receive
//   mouseover, so the tooltip renders everywhere. The span also
//   serves as a single mounting point for `aria-label` /
//   `aria-disabled` if a screen reader needs richer signalling
//   later.
//
// The minor problem it also solves:
//
//   Five list pages had near-identical
//   `READ_ONLY_TITLE = "Read-only — your role can't ..."`
//   constants. GatedButton takes a single `gateReason` prop
//   and centralises the tooltip wording.
//
// Use it like:
//
//   <GatedButton
//     canAct={canCreate}
//     gateReason="create broadcasts"
//     onClick={() => router.push("/broadcasts/new")}
//   >
//     <Plus className="h-4 w-4" /> New Broadcast
//   </GatedButton>
//
// `canAct` defaults to true so unrelated usages still work.
// When `canAct` is false, the button is `disabled` and the
// wrapping span gets a `title` with the translated reason.
// ============================================================

import { Children, isValidElement, type ComponentProps, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** What the role cannot do → its sentence in `Ui.readOnly`. */
export const GATE_REASONS = {
  "send messages": "sendMessages",
  "create pipelines": "createPipelines",
  "create deals": "createDeals",
  "create flows": "createFlows",
  "create automations": "createAutomations",
  "create broadcasts": "createBroadcasts",
  "add or import contacts": "addContacts",
  "delete contacts": "deleteContacts",
} as const;

interface GatedButtonProps extends Omit<ComponentProps<typeof Button>, "title"> {
  /** False → button is disabled and the wrapper span shows the
   *  "Read-only" tooltip. Defaults to `true` so a `<GatedButton>`
   *  without the prop is just a Button. */
  canAct?: boolean;
  /** Which sentence explains the disabled button. A new one needs an
   *  entry in GATE_REASONS and its text in every language. */
  gateReason?: keyof typeof GATE_REASONS;
  /** Optional fallback title for the non-gated case. */
  title?: string;
  children?: ReactNode;
}

function hasText(node: ReactNode): boolean {
  return Children.toArray(node).some((child) =>
    typeof child === "string" || typeof child === "number"
      ? String(child).trim() !== ""
      : isValidElement<{ children?: ReactNode }>(child) && hasText(child.props.children));
}

export function GatedButton({
  canAct = true,
  gateReason,
  title,
  disabled,
  className,
  children,
  ...rest
}: GatedButtonProps) {
  const t = useTranslations("Ui");
  // A title on the span does not name the button. When the button is only an
  // icon, that title is its name.
  const name = rest["aria-label"] ?? (hasText(children) ? undefined : title);
  const effectivelyDisabled = disabled || !canAct;
  const tooltip = !canAct && gateReason
    ? t(`readOnly.${GATE_REASONS[gateReason]}`)
    : title;

  return (
    <span
      // `inline-flex` so the span sizes to the button and doesn't
      // collapse to zero width / break inline layouts. `title`
      // here (not on the button) is what makes the tooltip work
      // in Safari / older Firefox — those browsers don't fire
      // mouseover on disabled buttons.
      className={cn("inline-flex", !canAct && "cursor-not-allowed")}
      title={tooltip}
    >
      <Button
        disabled={effectivelyDisabled}
        className={className}
        {...rest}
        aria-label={name}
      >
        {children}
      </Button>
    </span>
  );
}
