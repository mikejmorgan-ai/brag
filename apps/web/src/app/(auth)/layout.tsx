import Link from "next/link";
import { Logo } from "@/components/logo";
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-12"><Link href="/" className="mb-10 self-start"><Logo /></Link>{children}</main>;
}
