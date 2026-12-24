/** A caption bracket around a play mark: the frame Brag puts around your product. */
export function Logo({ parent = false }: { parent?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 text-xl font-extrabold tracking-tight">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden><path d="M8 3H3v20h5M18 3h5v20h-5" fill="none" stroke="#6ea8fe" strokeWidth="2.6" /><path d="M10.5 8.5v9l7-4.5z" fill="#eef1f5" /></svg>Brag{parent && <span className="border-l border-line-strong pl-2.5 text-sm font-medium tracking-normal text-muted">AI Venture Holdings</span>}
    </span>
  );
}
