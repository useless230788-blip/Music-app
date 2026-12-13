/**
 * Tiny, dependency-free way for any module (including the player context) to
 * show a short user-facing message. <Toaster /> (mounted once in app-shell)
 * listens for it. Safe to call on the server / before mount: it is a no-op.
 */
export type NoticeKind = "info" | "error";

export const NOTICE_EVENT = "elite:notice";

export function notify(message: string, kind: NoticeKind = "info"): void {
  if (typeof window === "undefined" || !message) return;
  window.dispatchEvent(new CustomEvent(NOTICE_EVENT, { detail: { message, kind } }));
}
