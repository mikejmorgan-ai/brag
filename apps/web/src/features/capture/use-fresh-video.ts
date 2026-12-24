"use client";
import { useCallback, useRef, useState } from "react";

export const videoUrl = (artifactId: string) => `/api/artifacts/${artifactId}`;
/** The address behind a video link lasts two minutes, so a paused player can lose it. Loads a fresh one and carries on. */
export function useFreshVideo() {
  const ref = useRef<HTMLVideoElement>(null), tries = useRef(0);
  const [lost, setLost] = useState(false);
  const onError = useCallback(() => {
    const v = ref.current;
    if (!v) return;
    if (tries.current++ >= 2) return setLost(true);
    const at = v.currentTime;
    v.addEventListener("loadedmetadata", () => { v.currentTime = at; tries.current = 0; }, { once: true });
    v.load();
  }, []);
  const seekTo = useCallback((ms: number) => { if (ref.current) ref.current.currentTime = ms / 1000; }, []);
  return { ref, onError, lost, seekTo };
}
