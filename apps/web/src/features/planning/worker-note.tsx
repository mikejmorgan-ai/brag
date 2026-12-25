import { Blocked, Notice } from "@/components/ui";
import type { Readiness } from "./data";

/** Says plainly when a step can't run now. Writing by hand never depends on it. */
export function WorkerNote({ worker, children }: { worker: Readiness; children?: React.ReactNode }) {
  if (worker.blocked) return <Blocked code={worker.blocked}>{children}</Blocked>;
  return worker.online ? null : <Notice tone="info" title="This may take longer than usual">You can start now. Your request is saved, and you can leave and come back.{children}</Notice>;
}
