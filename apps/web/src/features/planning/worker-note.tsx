import { Blocked, Notice } from "@/components/ui";
import type { Readiness } from "./data";

/** Says plainly when a step can't run now. Writing by hand never depends on it. */
export function WorkerNote({ worker, children }: { worker: Readiness; children?: React.ReactNode }) {
  if (worker.blocked) return <Blocked code={worker.blocked}>{children}</Blocked>;
  return worker.online ? null : <Notice tone="info" title="No worker is online for this step">Anything you start waits in the queue until one is.{children}</Notice>;
}
