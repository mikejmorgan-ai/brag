"use client";
import { useEffect } from "react";

interface NavigateEvent extends Event { navigationType: string; hashChange: boolean }
const MESSAGE = "You have a recording that isn't saved. Leave and lose it?";

/** Asks before anything on this page that would drop an unsaved take: closing the tab, links and the back button. */
export function useLeaveGuard(active: boolean, message = MESSAGE) {
  useEffect(() => {
    if (!active) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    // In-app links don't unload the page. Capture on document runs before the router sees the click.
    const click = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a") : null;
      if (!a || a.target === "_blank" || a.hasAttribute("download") || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      if (!window.confirm(message)) { e.preventDefault(); e.stopPropagation(); }
    };
    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    const back = (e: Event) => {
      const n = e as NavigateEvent;
      if (n.navigationType === "traverse" && !n.hashChange && n.cancelable && !window.confirm(message)) n.preventDefault();
    };
    window.addEventListener("beforeunload", unload); document.addEventListener("click", click, true); nav?.addEventListener("navigate", back);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); nav?.removeEventListener("navigate", back); };
  }, [active, message]);
}
