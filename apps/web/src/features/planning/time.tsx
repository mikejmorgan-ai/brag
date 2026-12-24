"use client";
import { useSyncExternalStore } from "react";
const show = (iso: string, timeZone?: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
const never = () => () => {};
/** The reader's own time. The server doesn't know their time zone, so the first paint is in UTC. */
export function When({ iso }: { iso: string }) {
  return <time dateTime={iso}>{useSyncExternalStore(never, () => show(iso), () => show(iso, "UTC"))}</time>;
}
