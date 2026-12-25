"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Moves to the next step when this one is finished while the founder is on it.
 * Opening a finished step stays put, so they can always come back. Unsaved recordings (data-busy) are never left behind.
 */
export function AutoAdvance({ done, to }: { done: boolean; to: string | null }) {
  const router = useRouter();
  const was = useRef(done);
  useEffect(() => {
    const finished = done && !was.current;
    was.current = done;
    if (finished && to && !document.querySelector("[data-busy]")) router.push(to);
  }, [done, to, router]);
  return null;
}
