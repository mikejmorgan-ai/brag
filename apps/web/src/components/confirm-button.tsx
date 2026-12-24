"use client";
import { useRef, type ReactNode } from "react";
import { Button } from "./ui";

export function ConfirmButton({ action, label, title, children }: { action: () => Promise<void>; label: string; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button variant="danger" onClick={() => ref.current?.showModal()}>{label}</Button>
      <dialog ref={ref} aria-labelledby="confirm-title" className="panel m-auto w-[min(28rem,calc(100vw-2rem))] p-6 text-text backdrop:bg-black/60">
        <h2 id="confirm-title" className="text-lg font-semibold">{title}</h2>
        <div className="mt-2 text-muted">{children}</div>
        <form action={action} className="mt-6 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => ref.current?.close()}>Keep it</Button>
          <Button variant="danger" type="submit">{label}</Button>
        </form>
      </dialog>
    </>
  );
}
