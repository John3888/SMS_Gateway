"use client";
import { useState } from "react";
import { apps } from "@/lib/data";

const field = "w-full rounded-md border border-line bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sent/40";

export default function Settings() {
  const [expiryDays, setExpiryDays] = useState(7);
  const [lowPct, setLowPct] = useState(20);
  const [email, setEmail] = useState("ops@example.com");
  const [alerts, setAlerts] = useState(true);
  const [saved, setSaved] = useState(false);

  // TODO: POST these values to your gateway API.
  const save = () => { setSaved(true); setTimeout(() => setSaved(false), 2000); };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-ink/60">Alert rules and application access.</p>
      </header>

      <section className="space-y-4 rounded-lg border border-line bg-white p-5">
        <h2 className="font-medium">Load alerts</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm">Warn this many days before expiry
            <input type="number" min={1} className={`${field} mt-1`} value={expiryDays} onChange={(e) => setExpiryDays(+e.target.value)} />
          </label>
          <label className="text-sm">Warn when load left is below (%)
            <input type="number" min={1} max={100} className={`${field} mt-1`} value={lowPct} onChange={(e) => setLowPct(+e.target.value)} />
          </label>
        </div>
        <label className="block text-sm">Send alerts to
          <input type="email" className={`${field} mt-1`} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[#0f766e]" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} />
          Email alerts enabled
        </label>
        <div className="flex items-center gap-3">
          <button onClick={save} className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink/90 focus-visible:ring-2 focus-visible:ring-sent">
            Save changes
          </button>
          {saved && <span role="status" className="text-sm text-sent">Saved</span>}
        </div>
      </section>

      <section className="rounded-lg border border-line bg-white p-5">
        <h2 className="font-medium">Connected applications</h2>
        <ul className="mt-3 divide-y divide-line text-sm">
          {apps.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="font-medium">{a.name}</span>
              <code className="text-xs text-ink/50">sk_live_••••••••{a.id}</code>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
