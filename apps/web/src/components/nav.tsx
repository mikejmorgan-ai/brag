"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Clapperboard, FileText, FolderOpen, Inbox, Map, Mic, MonitorPlay, Palette, PlusSquare, Settings, SquareStack } from "lucide-react";

const Item = ({ href, icon: Icon, label, exact }: { href: string; icon: typeof Map; label: string; exact?: boolean }) => {
  const path = usePathname();
  const on = exact ? path === href : path === href || path.startsWith(`${href}/`);
  return <Link href={href} aria-current={on ? "page" : undefined} className={`flex min-h-10 items-center gap-3 rounded-lg px-3 text-[0.9375rem] transition-colors ${on ? "bg-raised font-semibold text-text" : "text-muted hover:bg-raised hover:text-text"}`}><Icon aria-hidden size={18} strokeWidth={1.75} />{label}</Link>;
};
export function MainNav({ reviewer }: { reviewer: boolean }) {
  const m = /^\/projects\/([0-9a-f-]{36})/.exec(usePathname());
  const p = m && `/projects/${m[1]}`;
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      <Item href="/projects" icon={FolderOpen} label="Projects" exact />
      <Item href="/projects/new" icon={PlusSquare} label="New Video" />
      {p && <div className="my-3 flex flex-col gap-1 border-y border-line py-3">
        <Item href={p} icon={FileText} label="Your app" exact />
        <Item href={`${p}/map`} icon={Map} label="Application Map" />
        <Item href={`${p}/storyboard`} icon={SquareStack} label="Outline & Script" />
        <Item href={`${p}/capture`} icon={MonitorPlay} label="Record" />
        <Item href={`${p}/voiceover`} icon={Mic} label="Voiceover" />
        <Item href={`${p}/review`} icon={Clapperboard} label="Review & Export" />
      </div>}
      <Item href="/brand" icon={Palette} label="Brand Kit" />
      {reviewer && <Item href="/submissions" icon={Inbox} label="Submissions" />}
      <Item href="/settings" icon={Settings} label="Settings" />
    </nav>
  );
}
