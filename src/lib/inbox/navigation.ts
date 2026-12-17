// Moving between chats changes the URL without asking the server: the screen
// and its data are already here, and it has to work with no connection. The
// router follows `pushState` and `replaceState`, and `usePathname` with them.

interface EntryState {
  /** Opened from the list, which is the entry before this one. */
  wacrmFromList?: boolean;
}

/** `/inbox` → null, `/inbox/<id>` → the id. Anything deeper is ignored. */
export function chatIdFromPath(pathname: string | null): string | null {
  const id = /^\/inbox\/([^/?#]+)/.exec(pathname ?? '')?.[1];
  return id ? decodeURIComponent(id) : null;
}

export function openChat(id: string, fromList: boolean) {
  const state: EntryState = fromList ? { wacrmFromList: true } : {};
  window.history.pushState(state, '', `/inbox/${id}`);
}

/**
 * Back to the list, never to whatever is behind the inbox. It goes back when
 * the list is what is behind, so that Back does not open the chat again.
 */
export function closeChat() {
  if ((window.history.state as EntryState | null)?.wacrmFromList)
    window.history.back();
  else leaveChat();
}

/** The chat is gone: it must not stay in the history either. */
export function leaveChat() {
  window.history.replaceState(null, '', '/inbox');
}
