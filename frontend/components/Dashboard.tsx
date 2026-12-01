"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { adminGet, SessionExpired } from "@/services/admin.services";
import { logout } from "@/services/auth.service";
import type { DashboardSummary } from "@/types/dashboard.types";

const number = (value: number) => value.toLocaleString("en-US");
const percent = (value: number, total: number) => `${total ? ((value / total) * 100).toFixed(1) : "0.0"}%`;
export default function Dashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const [authenticated, setAuthenticated] = useState(false);
  const [ready, setReady] = useState(false);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    adminGet<{ authenticated: boolean }>("authentication/session", controller.signal)
      .then(({ authenticated: hasSession }) => setAuthenticated(hasSession))
      .catch((cause) => {
        if (!controller.signal.aborted && !(cause instanceof SessionExpired)) {
          setError(cause instanceof Error ? cause.message : "Could not connect to the gateway.");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setReady(true); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (ready && !authenticated) {
      router.replace(`/login?next=${encodeURIComponent(pathname || "/")}`);
    }
  }, [authenticated, pathname, ready, router]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const result = await adminGet<DashboardSummary>("summary", signal);
      if (!signal?.aborted) {
        setSummary(result);
        setError("");
      }
    } catch (cause) {
      if (signal?.aborted) return;
      if (cause instanceof SessionExpired) {
        setAuthenticated(false);
        setSummary(null);
      }
      setError(cause instanceof Error ? cause.message : "Could not load dashboard data.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const controller = new AbortController();
    void refresh(controller.signal);
    const timer = setInterval(() => void refresh(controller.signal), 15000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [authenticated, refresh]);

  const totals = useMemo(() => (summary?.applications ?? []).reduce(
    (sum, app) => ({ requests: sum.requests + app.requests, sent: sum.sent + app.sent, failed: sum.failed + app.failed, pending: sum.pending + app.pending }),
    { requests: 0, sent: 0, failed: 0, pending: 0 },
  ), [summary]);
  const maxHour = Math.max(1, ...(summary?.hours ?? []).map((hour) => hour.sent + hour.failed));

  async function signOut() {
    try {
      await logout();
      setAuthenticated(false);
      setSummary(null);
      setError("");
      router.replace("/login");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-out failed.");
    }
  }

  if (!ready || !authenticated) return <p className="text-sm text-ink/60">{ready ? "Taking you to sign in…" : "Checking gateway session…"}</p>;

  const stats = [
    { label: "Successfully submitted", value: number(totals.sent), note: `${percent(totals.sent, totals.requests)} of requests`, color: "text-sent" },
    { label: "Failed", value: number(totals.failed), note: "Failed, expired, cancelled, or unknown", color: "text-failed" },
    { label: "SMS requests", value: number(totals.requests), note: `${number(totals.pending)} still in progress`, color: "text-ink" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-ink/60">Gateway request activity for the last 24 hours.</p>
        </div>
        <div className="flex items-center gap-3">
          {summary && <span className="text-xs text-ink/50">Updated {new Date(summary.generatedAt).toLocaleTimeString()}</span>}
          <button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-md border border-line bg-white px-3 py-2 text-sm hover:bg-panel disabled:opacity-60">
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" onClick={() => void signOut()} className="text-sm text-ink/60 hover:text-ink">Sign out</button>
        </div>
      </header>

      {error && <p role="alert" className="rounded-md bg-failed/10 px-4 py-3 text-sm text-failed">{error}</p>}
      {summary?.writeFailed && <p role="status" className="rounded-md bg-warn/10 px-4 py-3 text-sm text-warn">Some request history could not be saved, so the totals may be incomplete.</p>}

      <section className="grid gap-4 sm:grid-cols-3">
        {stats.map((stat) => <article key={stat.label} className="rounded-lg border border-line bg-white p-5">
          <p className="text-sm text-ink/60">{stat.label}</p>
          <p className={`mt-1 text-3xl font-semibold ${stat.color}`}>{summary ? stat.value : "—"}</p>
          <p className="mt-1 text-xs text-ink/50">{stat.note}</p>
        </article>)}
      </section>

      <section className="rounded-lg border border-line bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="font-medium">Completed messages by hour</h2><p className="text-xs text-ink/50">Counts final status changes recorded by the gateway.</p></div>
          <div className="flex gap-4 text-xs text-ink/60">
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-sent" />Submitted</span>
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-failed" />Unsuccessful</span>
          </div>
        </div>
        <div className="mt-5 flex h-44 items-end gap-1" role="img" aria-label="Submitted and unsuccessful message results for each of the last 24 hours">
          {(summary?.hours ?? []).map((item) => {
            const total = item.sent + item.failed;
            return <div key={item.at} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}: ${number(item.sent)} submitted, ${number(item.failed)} unsuccessful`}>
              <div className="flex w-full flex-col justify-end" style={{ height: `${(total / maxHour) * 100}%` }}>
                {item.failed > 0 && <div className="min-h-px bg-failed" style={{ height: `${(item.failed / total) * 100}%` }} />}
                {item.sent > 0 && <div className="min-h-px rounded-t-sm bg-sent" style={{ height: `${(item.sent / total) * 100}%` }} />}
              </div>
            </div>;
          })}
        </div>
        <div className="mt-2 flex justify-between text-xs text-ink/50"><span>24 hours ago</span><span>12 hours ago</span><span>Now</span></div>
        {summary?.hours.every((item) => item.sent === 0 && item.failed === 0) && <p className="mt-3 text-center text-sm text-ink/50">No completed messages recorded in this period.</p>}
      </section>

      <section className="overflow-hidden rounded-lg border border-line bg-white">
        <div className="px-5 pt-5"><h2 className="font-medium">Requests per application</h2><p className="text-xs text-ink/50">Includes applications configured on the gateway and applications in its history.</p></div>
        <div className="overflow-x-auto">
          <table className="mt-3 w-full min-w-[600px] text-sm">
            <thead className="border-b border-line text-left text-ink/60"><tr>
              <th className="px-5 py-2 font-normal">Application</th><th className="px-3 py-2 text-right font-normal">Requests</th><th className="px-3 py-2 text-right font-normal">Submitted</th><th className="px-3 py-2 text-right font-normal">Unsuccessful</th><th className="px-5 py-2 font-normal">Delivery rate</th>
            </tr></thead>
            <tbody>
              {summary?.applications.map((app) => <tr key={app.application} className="border-b border-line last:border-0">
                <td className="px-5 py-3 font-medium">{app.application}</td><td className="px-3 py-3 text-right">{number(app.requests)}</td><td className="px-3 py-3 text-right text-sent">{number(app.sent)}</td><td className="px-3 py-3 text-right text-failed">{number(app.failed)}</td>
                <td className="px-5 py-3"><div className="flex items-center gap-2"><div className="h-1.5 w-24 overflow-hidden rounded-full bg-line"><div className="h-full bg-sent" style={{ width: percent(app.sent, app.requests) }} /></div><span className="text-xs text-ink/60">{percent(app.sent, app.requests)}</span></div></td>
              </tr>)}
              {summary?.applications.length === 0 && <tr><td colSpan={5} className="px-5 py-8 text-center text-sm text-ink/50">No applications are configured and no request history was found.</td></tr>}
              {!summary && <tr><td colSpan={5} className="px-5 py-8 text-center text-sm text-ink/50">Loading gateway activity…</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
