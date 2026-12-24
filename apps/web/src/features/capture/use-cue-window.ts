"use client";
import { useCallback, useEffect, useState } from "react";

interface PipApi { requestWindow(o: { width: number; height: number }): Promise<Window> }
const SIZE = { width: 400, height: 520 };

/**
 * A small window for the cues that stays out of tab and single-window recordings. It floats above other windows
 * where the browser supports that (Document Picture-in-Picture), and is an ordinary pop-up elsewhere.
 */
export function useCueWindow() {
  const [cues, setCues] = useState<{ window: Window; floats: boolean } | null>(null);
  const [refused, setRefused] = useState(false);

  const open = useCallback(async () => {
    const pip = (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
    let w: Window | null = null, floats = false;
    try { if (pip) { w = await pip.requestWindow(SIZE); floats = true; } } catch { /* Fall through to a pop-up. */ }
    w ??= window.open("", "brag-cues", `popup,width=${SIZE.width},height=${SIZE.height}`);
    if (!w) return setRefused(true);
    w.document.title = "Brag cues";
    w.document.documentElement.lang = "en";
    w.document.head.replaceChildren(...[...document.querySelectorAll('link[rel="stylesheet"], style')].map((n) => n.cloneNode(true)));
    w.document.body.replaceChildren();
    w.addEventListener("pagehide", () => setCues((c) => (c?.window === w ? null : c)));
    setRefused(false); setCues({ window: w, floats });
  }, []);
  const close = useCallback(() => { setCues((c) => { c?.window.close(); return null; }); }, []);
  useEffect(() => () => cues?.window.close(), [cues]);
  return { cues, refused, open, close };
}
