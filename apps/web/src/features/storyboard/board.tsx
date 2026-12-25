import type { Panel, Sketch } from "./panels";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A rough black-and-white picture of the shot. It shows the kind of moment, not the real screen. */
function Drawing({ kind, caption }: { kind: Sketch; caption: string }) {
  const bar = (x: number, y: number, w: number, h = 8) => <rect x={x} y={y} width={w} height={h} rx={3} fill="#c9c9c9" />;
  return (
    <svg viewBox="0 0 320 180" className="aspect-video w-full rounded-lg border border-line" aria-hidden>
      <rect width={320} height={180} fill="#fff" />
      {kind === "open" || kind === "close" ? (
        <g textAnchor="middle" fill="#111">
          <text x={160} y={80} fontSize={17} fontWeight={700}>{clip(caption, 32)}</text>
          {kind === "close" ? <><rect x={105} y={105} width={110} height={30} rx={6} fill="#111" /><rect x={128} y={117} width={64} height={6} rx={3} fill="#fff" /></> : <>{bar(90, 105, 140)}{bar(115, 123, 90)}</>}
        </g>
      ) : (
        <g>
          <rect x={14} y={12} width={292} height={156} rx={8} fill="none" stroke="#111" strokeWidth={2} />
          <path d="M14 32h292" stroke="#111" strokeWidth={2} />
          {[26, 36, 46].map((x) => <circle key={x} cx={x} cy={22} r={3} fill="#111" />)}
          <path d="M72 32v136" stroke="#999" />
          {[46, 64, 82, 100].map((y) => <g key={y}>{bar(24, y, 38, 6)}</g>)}
          {kind === "type" ? <>{bar(86, 46, 90)}{[66, 96].map((y) => <rect key={y} x={86} y={y} width={200} height={20} rx={4} fill="none" stroke="#777" />)}<path d="M94 71v10" stroke="#111" strokeWidth={2} />{bar(100, 73, 70, 6)}<rect x={86} y={130} width={64} height={20} rx={4} fill="#111" /></>
            : kind === "click" ? <>{bar(86, 46, 110)}<rect x={222} y={42} width={64} height={20} rx={4} fill="#111" />{[78, 100, 122, 144].map((y) => <g key={y}>{bar(86, y, 200)}</g>)}<path d="M252 56l4 26 7-7 9 12 6-4-9-12 10-2z" fill="#fff" stroke="#111" strokeWidth={2} /></>
            : <>{bar(86, 46, 120)}{[86, 156, 226].map((x) => <rect key={x} x={x} y={66} width={60} height={40} rx={4} fill="#e4e4e4" />)}{[118, 136, 150].map((y) => <g key={y}>{bar(86, y, 200, 6)}</g>)}</>}
        </g>
      )}
    </svg>
  );
}

export function StoryboardView({ panels, product, shots, version }: { panels: Panel[]; product: string; shots: Record<string, string>; version: number }) {
  const total = panels.reduce((n, p) => n + p.seconds, 0);
  return (
    <section className="panel p-5" aria-labelledby="storyboard">
      <h2 id="storyboard" className="text-xl font-semibold">Storyboard</h2>
      <p className="mt-1 max-w-2xl text-muted">Version {version} in {panels.length} pictures, about {total} seconds. Get the story right here, before anything is recorded or voiced. Drawings are rough; where Brag has seen the page, you see it in black and white.</p>
      <ol className="mt-4 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {panels.map((p, i) => {
          const shot = p.sketch === "open" || p.sketch === "close" ? undefined : shots[p.startUrl.split("#")[0]!];
          return (
            <li key={i}>
              {shot
                /* The route checks access, then redirects to a short-lived private link, so next/image can't cache it. */
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={`/api/artifacts/${shot}`} alt="" loading="lazy" className="aspect-video w-full rounded-lg border border-line object-cover object-top grayscale" />
                : <Drawing kind={p.sketch} caption={p.label || (p.sketch === "open" ? p.title : product)} />}
              <p className="mt-2 text-sm font-semibold">{i + 1}. {p.title} <span className="font-normal text-muted">· scene {p.scene}, about {p.seconds}s</span></p>
              <p className="mt-1">{p.says ? <>&ldquo;{p.says}&rdquo;</> : <span className="text-muted">No voice here</span>}</p>
              <p className="mt-1 text-sm text-muted">On screen: {p.action}{p.label && <> · Label: {p.label}</>}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
