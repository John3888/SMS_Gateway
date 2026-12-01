import { apps, recentFailures, n, pct } from "@/lib/data";

const status = (d: number) =>
  d <= 7 ? { text: "Expiring soon", cls: "bg-failed/10 text-failed" }
  : d <= 21 ? { text: "Renew soon", cls: "bg-warn/10 text-warn" }
  : { text: "Healthy", cls: "bg-sent/10 text-sent" };

export default function Monitoring() {
  const sorted = [...apps].sort((a, b) => a.daysToExpiry - b.daysToExpiry);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Monitoring</h1>
        <p className="text-sm text-ink/60">Load balance and expiry per application, soonest expiry first.</p>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        {sorted.map((a) => {
          const s = status(a.daysToExpiry);
          const low = a.loadRemaining / a.loadTotal < 0.2;
          return (
            <article key={a.id} className="rounded-lg border border-line bg-white p-5">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-medium">{a.name}</h2>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${s.cls}`}>{s.text}</span>
              </div>
              <p className="mt-4 text-2xl font-semibold">
                {a.daysToExpiry} <span className="text-sm font-normal text-ink/60">days until load expires</span>
              </p>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-line" role="progressbar"
                aria-valuenow={a.loadRemaining} aria-valuemax={a.loadTotal} aria-label="Load remaining">
                <div className={`h-full ${low ? "bg-failed" : "bg-sent"}`} style={{ width: pct(a.loadRemaining, a.loadTotal) }} />
              </div>
              <p className="mt-2 text-xs text-ink/60">
                {n(a.loadRemaining)} of {n(a.loadTotal)} SMS left{low && " — running low"}
              </p>
            </article>
          );
        })}
      </section>

      <section className="rounded-lg border border-line bg-white">
        <h2 className="px-5 pt-5 font-medium">Recent failed messages</h2>
        <ul className="mt-3 divide-y divide-line text-sm">
          {recentFailures.map((f, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
              <span className="w-12 text-ink/50">{f.time}</span>
              <span className="w-44 font-medium">{f.app}</span>
              <span className="w-36 text-ink/60">{f.to}</span>
              <span className="text-failed">{f.reason}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
