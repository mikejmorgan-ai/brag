import type { Metadata, Viewport } from "next";
import "./globals.css";
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: { default: "Brag: free walkthrough videos for SaaS founders", template: "%s · Brag" },
  description: "Enter your app's address, follow a guided script while you record your screen, and get a narrated walkthrough video. Free from AI Venture Holdings.",
};
export const viewport: Viewport = { themeColor: "#050607" };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="min-h-dvh"><a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-accent-strong focus:px-4 focus:py-2">Skip to content</a>{children}</body></html>;
}
