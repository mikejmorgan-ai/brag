"use client";
import { useEffect } from "react";

const QUESTION = "You have changes that aren't saved. Leave without saving them?";
interface NavigateEventLike extends Event { navigationType: string; cancelable: boolean }
/** Asks before losing typed work: closing the tab, following a link, or going back. */
export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download") || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const to = new URL(a.href);
      // Links to another site already trigger the browser's own question.
      if (to.origin !== location.origin || (to.pathname === location.pathname && to.search === location.search)) return;
      if (!confirm(QUESTION)) { e.preventDefault(); e.stopPropagation(); }
    };
    // Browsers that support it let a page hold the back button. Others fall through.
    const nav = (window as { navigation?: EventTarget }).navigation;
    const back = (e: Event) => { const n = e as NavigateEventLike; if (n.navigationType === "traverse" && n.cancelable && !confirm(QUESTION)) n.preventDefault(); };
    addEventListener("beforeunload", unload); document.addEventListener("click", click, true); nav?.addEventListener("navigate", back);
    return () => { removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); nav?.removeEventListener("navigate", back); };
  }, [dirty]);
}
