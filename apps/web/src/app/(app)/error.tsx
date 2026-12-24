"use client";
import { Button, Notice } from "@/components/ui";
export default function ErrorPage({ reset, error }: { reset: () => void; error: Error & { digest?: string } }) {
  return <div className="max-w-xl"><Notice tone="error" title="This page couldn't load"><p>Your saved work isn't affected.{error.digest && <> Reference: <span className="timecode">{error.digest}</span></>}</p></Notice><Button className="mt-4" onClick={reset}>Try again</Button></div>;
}
