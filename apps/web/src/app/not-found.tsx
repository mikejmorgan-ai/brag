import { TextLink } from "@/components/ui";
export default function NotFound() { return <main id="main" className="mx-auto max-w-xl px-6 py-24"><h1 className="text-3xl font-bold">Page not found</h1><p className="mt-3 text-muted">It may have been deleted, or it belongs to another workspace.</p><p className="mt-6"><TextLink href="/projects">Go to projects</TextLink></p></main>; }
