"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

export function useMobileSidebar(open: boolean, onClose?: () => void) {
  const pathname = usePathname();
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    onClose?.();
  }, [pathname, onClose]);

  useEffect(() => {
    if (!open) return;

    const desktop = window.matchMedia("(min-width: 64rem)");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose?.();
    };
    const onResize = () => {
      if (desktop.matches) onClose?.();
    };

    window.addEventListener("keydown", onKey);
    desktop.addEventListener("change", onResize);
    onResize();

    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onResize);
      if (!desktop.matches) document.getElementById("wacrm-menu-trigger")?.focus();
    };
  }, [open, onClose]);

  return closeButton;
}
