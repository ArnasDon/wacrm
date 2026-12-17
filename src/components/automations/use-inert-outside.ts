"use client"

import { useEffect, type RefObject } from "react"

/**
 * The editor covers the whole screen, so the menu and the header behind it
 * must not take focus: a person would press Tab fifteen times into things
 * they cannot see. Marks everything outside `ref` as inert while it is
 * mounted, and puts it back as it was after.
 *
 * Dialogs and menus can mark and unmark their own surroundings; whatever
 * they take off is put back, so the editor stays the only thing in reach.
 */
export function useInertOutside(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const marked: HTMLElement[] = []
    for (let node: HTMLElement | null = root; node && node !== document.body; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement?.children ?? [])) {
        if (sibling === node || !(sibling instanceof HTMLElement)) continue
        // Notices (toasts) and what is already off-limits stay as they are.
        if (sibling.hasAttribute("inert") || sibling.matches("[data-sonner-toaster], script, style, template")) continue
        if (sibling.querySelector("[data-sonner-toaster]")) continue
        sibling.setAttribute("inert", "")
        marked.push(sibling)
      }
    }
    const watcher = new MutationObserver((records) => {
      for (const { target } of records) {
        if (target instanceof HTMLElement && !target.hasAttribute("inert")) target.setAttribute("inert", "")
      }
    })
    for (const element of marked) watcher.observe(element, { attributes: true, attributeFilter: ["inert"] })
    return () => {
      watcher.disconnect()
      for (const element of marked) element.removeAttribute("inert")
    }
  }, [ref])
}
