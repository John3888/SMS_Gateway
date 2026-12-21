"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Activity, Clock3, LogOut, RefreshCw, Send, CircleCheck, CircleX, Hourglass, CardSim, Settings2 } from "lucide-react";
import { adminGet, adminRequest, SessionExpired } from "@/services/admin.services";
import { logout } from "@/services/auth.service";
import type { DashboardSummary } from "@/types/dashboard.types";
import { defaultSubscription, subscriptionStatus, type Subscription, type SubscriptionAlert, type SubscriptionBundle } from "@/lib/subscription";
import { readDashboardPreferences } from "@/lib/dashboard-preferences";
import Link from "next/link";

type DashboardSocket = {
  on(event: "connect" | "disconnect" | "connect_error", listener: (...args: unknown[]) => void): DashboardSocket;
  on(event: "dashboard:summary", listener: (summary: DashboardSummary) => void): DashboardSocket;
  disconnect(): void;
};
type SocketClientFactory = (url: string, options: { path: string; withCredentials: boolean; transports: string[] }) => DashboardSocket;
declare global { interface Window { io?: SocketClientFactory } }

const number = (value: number) => value.toLocaleString("en-US");
const percent = (value: number, total: number) => `${total ? ((value / total) * 100).toFixed(1) : "0.0"}%`;
const safeCount = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
function normalizeApplications(value: unknown): DashboardSummary["applications"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row: unknown) => {
    if (!row || typeof row !== "object" || typeof (row as { application?: unknown }).application !== "string") return [];
    const app = row as Record<string, unknown>;
    return [{
      application: app.application as string,
      requests: safeCount(app.requests),
      sent: safeCount(app.sent),
      failed: safeCount(app.failed),
      pending: safeCount(app.pending),
    }];
  });
}

export default function DashboardPage() {
  const router = useRouter();
  const pathname = usePathname();
  const [authenticated, setAuthenticated] = useState(false);
  const [ready, setReady] = useState(false);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [subscription, setSubscription] = useState<Subscription>(defaultSubscription);
  const [subscriptionHistory, setSubscriptionHistory] = useState<SubscriptionBundle["history"]>([]);
  const [subscriptionAlerts, setSubscriptionAlerts] = useState<SubscriptionAlert[]>([]);
  const [activityRange, setActivityRange] = useState<"24h" | "7d">("7d");
  const [summaryRange, setSummaryRange] = useState<"24h" | "7d">("24h");
  const [refreshSeconds, setRefreshSeconds] = useState<15 | 30 | 60>(15);
  const [socketConnected, setSocketConnected] = useState(false);

  useEffect(() => {
    const syncPreferences = () => {
      const preferences = readDashboardPreferences();
      setActivityRange(preferences.defaultRange);
      setRefreshSeconds(preferences.refreshSeconds);
    };
    syncPreferences();
    window.addEventListener("storage", syncPreferences);
    window.addEventListener("dashboard-preferences-updated", syncPreferences);
    return () => {
      window.removeEventListener("storage", syncPreferences);
      window.removeEventListener("dashboard-preferences-updated", syncPreferences);
    };
  }, []);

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
    if (ready && !authenticated) router.replace(`/login?next=${encodeURIComponent(pathname || "/")}`);
  }, [authenticated, pathname, ready, router]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const result = await adminGet<DashboardSummary>("summary", signal);
      if (!signal?.aborted) {
        setSummary({
          ...result,
          applications: normalizeApplications(result?.applications),
          applications7d: normalizeApplications(result?.applications7d),
        });
        setError("");
      }
    } catch (cause) {
      if (signal?.aborted) return;
      if (cause instanceof SessionExpired) { setAuthenticated(false); setSummary(null); }
      setError(cause instanceof Error ? cause.message : "Could not load dashboard data.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const controller = new AbortController();
    const initialRefresh = window.setTimeout(() => void refresh(controller.signal), 0);
    let fallbackTimer: ReturnType<typeof setInterval> | undefined;
    let scriptRetryTimer: number | undefined;
    let socket: DashboardSocket | undefined;
    let script: HTMLScriptElement | undefined;
    const startFallback = () => {
      if (controller.signal.aborted) return;
      setSocketConnected(false);
      if (!fallbackTimer) fallbackTimer = setInterval(() => void refresh(controller.signal), refreshSeconds * 1000);
    };
    const stopFallback = () => {
      if (controller.signal.aborted) return;
      setSocketConnected(true);
      if (fallbackTimer) clearInterval(fallbackTimer);
      fallbackTimer = undefined;
    };
    const connect = () => {
      if (controller.signal.aborted) return;
      // Next's development rewrite proxy can reset Socket.IO polling/upgrade
      // requests. Connect directly to the gateway in local development; in
      // production, keep the same-origin reverse-proxy path for HTTPS/cookies.
      const socketUrl = process.env.NEXT_PUBLIC_SOCKET_URL ||
        (window.location.port === "3400" || window.location.port === "3000"
          ? `${window.location.protocol}//${window.location.hostname}:5400`
          : window.location.origin);
      if (!window.io) {
        script = document.createElement("script");
        script.src = `${socketUrl.replace(/\/$/, "")}/socket.io/socket.io.js`;
        script.async = true;
        script.onerror = () => {
          startFallback();
          if (!scriptRetryTimer) scriptRetryTimer = window.setTimeout(() => {
            scriptRetryTimer = undefined;
            script?.remove();
            script = undefined;
            connect();
          }, refreshSeconds * 1000);
        };
        script.onload = connect;
        document.head.appendChild(script);
        return;
      }
      // The deployed Next.js rewrite forwards Engine.IO polling but cannot
      // reliably tunnel the subsequent WebSocket upgrade. Keep Socket.IO on
      // polling so the live dashboard stays connected without repeated errors.
      socket = window.io(socketUrl, { path: "/socket.io", withCredentials: true, transports: ["polling"] });
      socket.on("connect", stopFallback);
      socket.on("disconnect", startFallback);
      socket.on("connect_error", startFallback);
      socket.on("dashboard:summary", (result) => {
        if (controller.signal.aborted) return;
        setSummary({
          ...result,
          applications: normalizeApplications(result?.applications),
          applications7d: normalizeApplications(result?.applications7d),
        });
        setError("");
        setLoading(false);
      });
    };
    connect();
    return () => {
      controller.abort();
      window.clearTimeout(initialRefresh);
      if (fallbackTimer) clearInterval(fallbackTimer);
      if (scriptRetryTimer) window.clearTimeout(scriptRetryTimer);
      socket?.disconnect();
      script?.remove();
      setSocketConnected(false);
    };
  }, [authenticated, refresh, refreshSeconds]);

  useEffect(() => {
    if (!authenticated) return;
    const controller = new AbortController();
    const syncSubscription = () => adminRequest<SubscriptionBundle>("subscriptions", { signal: controller.signal })
      .then(({ current, history }) => {
        if (controller.signal.aborted) return;
        setSubscriptionHistory(history);
        setSubscriptionAlerts(current?.alerts ?? []);
        setSubscription(current ? {
          startDate: current.startDate.slice(0, 10), durationDays: current.durationDays,
          reloadDays: current.reloadDays,
          smsTotal: current.smsTotal, smsRemaining: current.smsRemaining, warnDays: current.warnDays,
          warnBelowPercent: current.warnBelowPercent, unlimited: current.unlimited, alertPhone: current.alertPhone,
        } : defaultSubscription);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        if (cause instanceof SessionExpired) setAuthenticated(false);
        else setError(cause instanceof Error ? cause.message : "Could not load SIM monitoring.");
      });
    void syncSubscription();
    const timer = setInterval(() => void syncSubscription(), 60000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [authenticated]);

  const summaryApplications = useMemo(
    () => normalizeApplications(summaryRange === "24h" ? summary?.applications : summary?.applications7d),
    [summary, summaryRange],
  );
  const totals = useMemo(() => summaryApplications.reduce(
    (sum, app) => ({ requests: sum.requests + app.requests, sent: sum.sent + app.sent, failed: sum.failed + app.failed, pending: sum.pending + app.pending }),
    { requests: 0, sent: 0, failed: 0, pending: 0 },
  ), [summaryApplications]);
  const activityData = activityRange === "24h" ? summary?.hours ?? [] : summary?.days ?? [];
  const maxActivity = Math.max(1, ...activityData.map((item) => item.sent + item.failed));

  async function signOut() {
    try { await logout(); setAuthenticated(false); setSummary(null); setError(""); router.replace("/login"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Sign-out failed."); }
  }

  if (!ready || !authenticated) return (
    <div className="mx-auto flex min-h-[60vh] max-w-6xl items-center justify-center">
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-white px-5 py-4 text-sm text-ink/65 shadow-sm">
        <span className="h-2 w-2 animate-pulse rounded-full bg-sent" />
        {ready ? "Taking you to sign in…" : "Checking gateway session…"}
      </div>
    </div>
  );

  const load = subscriptionStatus(subscription);

  const stats = [
    { label: "Messages submitted", value: totals.sent, note: `${percent(totals.sent, totals.requests)} delivery rate`, icon: CircleCheck, style: "dashboard-stat--sent" },
    { label: "Unsuccessful", value: totals.failed, note: "Failed, expired, cancelled, or unknown", icon: CircleX, style: "dashboard-stat--failed" },
    { label: "Total requests", value: totals.requests, note: `${number(totals.pending)} currently in progress`, icon: Send, style: "dashboard-stat--total" },
  ];

  return (
    <div className="dashboard-page mx-auto max-w-[1440px] space-y-7">
      <header className="dashboard-heading flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.17em] text-sent/80">
            <span className="h-1.5 w-1.5 rounded-full bg-sent" /> Gateway overview
          </div>
          <h1 className="text-3xl font-semibold tracking-[-0.045em] text-ink sm:text-[2.6rem]">Dashboard</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-2 flex items-center gap-2 text-xs text-ink/50">
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${socketConnected ? "bg-sent" : "bg-ink/30"}`} />{socketConnected ? "Live" : "Reconnecting"}<Clock3 className="ml-2 h-3.5 w-3.5" /> {summary ? `Updated ${new Date(summary.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Waiting for data"}
          </span>
          <button type="button" onClick={() => void refresh()} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-white px-3.5 text-sm font-medium text-ink shadow-sm transition hover:border-sent/30 hover:bg-[#f8fbf9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sent/30 disabled:cursor-wait disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> {loading ? "Refreshing" : "Refresh"}
          </button>
          <button type="button" onClick={() => void signOut()} className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-ink/60 transition hover:bg-white hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sent/30">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </header>

      <nav aria-label="Dashboard sections" className="flex flex-wrap items-center gap-1 border-y border-line py-2">
        <span className="mr-2 hidden text-[10px] font-semibold uppercase tracking-[.14em] text-ink/40 sm:inline">Jump to</span>
        <a href="#subscription-status" className="rounded-md px-3 py-2 text-xs font-medium text-ink/65 transition hover:bg-white hover:text-ink">SIM &amp; load</a>
        <a href="#message-activity" className="rounded-md px-3 py-2 text-xs font-medium text-ink/65 transition hover:bg-white hover:text-ink">Message activity</a>
        <a href="#application-usage" className="rounded-md px-3 py-2 text-xs font-medium text-ink/65 transition hover:bg-white hover:text-ink">Applications</a>
        <span className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${!subscription.startDate ? "bg-[#eef1ed] text-ink/55" : load.expired || load.low ? "bg-failed/10 text-failed" : load.expiring ? "bg-warn/10 text-warn" : "bg-sent/10 text-sent"}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {!subscription.startDate ? "Setup needed" : load.expired ? "Renewal overdue" : load.low ? "Low SMS balance" : load.expiring ? "Renewal approaching" : "SIM healthy"}
        </span>
      </nav>

      {error && <p role="alert" className="flex items-center gap-3 rounded-2xl border border-failed/15 bg-[#fff4f1] px-4 py-3.5 text-sm text-failed"><CircleX className="h-4 w-4 shrink-0" />{error}</p>}
      {summary?.writeFailed && <p role="status" className="rounded-2xl border border-warn/15 bg-[#fff8e9] px-4 py-3.5 text-sm text-warn">Some request history could not be saved, so the totals may be incomplete.</p>}
      <section id="subscription-status" aria-label="SIM subscription status" className={`dashboard-panel dashboard-reveal scroll-mt-5 ${load.expired || load.low ? "border-failed/25" : load.expiring ? "border-warn/25" : ""}`}>
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
          <div className="flex items-start gap-4"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e8f3ee] text-sent"><CardSim className="h-5 w-5" /></span><div>
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-sent">SIM subscription</p>
            <h2 className="mt-1 text-lg font-semibold">{!subscription.startDate ? "Add your SIM subscription details" : load.expired ? "Subscription expired" : load.expiring ? `Renew within ${Math.max(0, load.daysLeft ?? 0)} days` : "Subscription active"}</h2>
            <p className="mt-1 text-sm text-ink/55">{subscription.startDate ? <>Reloaded {new Date(`${subscription.startDate}T00:00:00`).toLocaleDateString()} · expires {load.expiryDate?.toLocaleDateString()}</> : "Set the reload date and allowance in SIM subscription to start monitoring."}</p>
          </div></div>
          <Link href="/subscriptions" className="inline-flex h-9 items-center gap-2 self-start rounded-lg border border-line px-3 text-sm font-medium text-ink/70 transition hover:border-sent/40 hover:bg-[#f8fbf9]"><Settings2 className="h-4 w-4" /> Manage SIM</Link>
        </div>
        <div className="mt-6 grid gap-5 border-t border-line pt-5 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <div><div className="mb-2 flex justify-between text-xs"><span className="font-medium text-ink/65">SMS balance</span><span className="tabular-nums text-ink/55">{!subscription.startDate ? "Not configured" : subscription.unlimited ? "Unlimited" : `${number(subscription.smsRemaining)} / ${number(subscription.smsTotal)}`}</span></div><div className="h-2 overflow-hidden rounded-full bg-[#edf1ed]" role="progressbar" aria-label="SMS remaining" aria-valuenow={!subscription.startDate ? 0 : subscription.unlimited ? 100 : subscription.smsRemaining} aria-valuemax={!subscription.startDate ? 1 : subscription.unlimited ? 100 : subscription.smsTotal}><div className={`h-full rounded-full ${load.low ? "bg-failed" : "bg-sent"}`} style={{ width: `${!subscription.startDate ? 0 : subscription.unlimited ? 100 : Math.min(100, Math.max(0, load.remainingPercent))}%` }} /></div>{load.low && <p className="mt-2 text-xs font-medium text-failed">SMS balance is below your {subscription.warnBelowPercent}% warning level.</p>}</div>
          <div className="sm:border-l sm:border-line sm:pl-5"><p className="text-xs text-ink/50">Time remaining</p><p className={`mt-1 text-lg font-semibold tabular-nums ${load.expired ? "text-failed" : "text-ink"}`}>{load.daysLeft === null ? "—" : load.expired ? `${Math.abs(load.daysLeft)} days overdue` : `${load.daysLeft} days`}</p></div>
          <div className="sm:border-l sm:border-line sm:pl-5"><p className="text-xs text-ink/50">Expiry alert</p><p className="mt-1 text-lg font-semibold tabular-nums text-ink">{subscription.warnDays} days before</p></div>
        </div>
      </section>
      {subscriptionAlerts.length > 0 && <section aria-label="SIM reminder schedule" className="-mt-4 flex flex-wrap gap-2 text-xs">
        {subscriptionAlerts.map((alert) => <span key={alert.id} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white/75 px-2.5 py-1.5 text-ink/60">
          <span className={`h-1.5 w-1.5 rounded-full ${alert.status === "sent" ? "bg-sent" : alert.status === "failed" ? "bg-failed" : "bg-warn"}`} />
          {alert.kind === "day_before" ? "Final reminder" : "Advance reminder"}: {alert.status} · {new Date(alert.scheduledAt).toLocaleDateString()}
        </span>)}
      </section>}
      {subscriptionHistory.length > 0 && <details className="group rounded-xl border border-line bg-white/70 px-5 py-3.5 text-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium text-ink/70">Previous subscriptions <span className="rounded-full bg-[#eef1ed] px-2 py-0.5 text-xs tabular-nums text-ink/55">{subscriptionHistory.length}</span></summary>
        <div className="mt-3 divide-y divide-line border-t border-line">{subscriptionHistory.map((item) => <div key={item.id} className="flex flex-wrap justify-between gap-2 py-3 text-xs"><span>Reloaded {new Date(`${item.startDate.slice(0, 10)}T00:00:00`).toLocaleDateString()} · {item.unlimited ? "Unlimited" : `${number(item.smsRemaining)} / ${number(item.smsTotal)} SMS`}</span><span className="text-ink/50">{item.alerts.filter((alert) => alert.status === "sent").length} reminders sent</span></div>)}</div>
      </details>}

      <section aria-label="Message summary" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-sm font-semibold text-ink/75">Message summary</h2><p className="mt-0.5 text-xs text-ink/45">Totals and application figures for the selected period.</p></div>
          <div className="inline-flex rounded-lg border border-line bg-[#f7f8f5] p-0.5" aria-label="Summary time range">
            <button type="button" aria-pressed={summaryRange === "24h"} onClick={() => setSummaryRange("24h")} className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium transition ${summaryRange === "24h" ? "bg-white text-ink shadow-sm" : "text-ink/50 hover:text-ink"}`}>24 hours</button>
            <button type="button" aria-pressed={summaryRange === "7d"} onClick={() => setSummaryRange("7d")} className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium transition ${summaryRange === "7d" ? "bg-white text-ink shadow-sm" : "text-ink/50 hover:text-ink"}`}>7 days</button>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
        {stats.map(({ label, value, note, icon: Icon, style }, index) => (
          <article key={label} className={`dashboard-stat ${style} dashboard-reveal`} style={{ animationDelay: `${index * 75}ms` }}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-ink/65">{label}</p>
                <p className="mt-3 font-mono text-[2.15rem] font-medium leading-none tracking-[-0.07em] text-ink sm:text-[2.45rem]">{summary ? number(value) : "—"}</p>
              </div>
              <span className="dashboard-stat-icon"><Icon className="h-[19px] w-[19px]" strokeWidth={1.8} /></span>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-ink/[0.07] pt-3.5">
              <p className="text-xs text-ink/55">{note}</p>
            </div>
          </article>
        ))}
        </div>
      </section>

      <section id="message-activity" className="dashboard-panel dashboard-reveal scroll-mt-5" style={{ animationDelay: "180ms" }}>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#e6f2ee] text-sent"><Activity className="h-4 w-4" /></span>
              <h2 className="text-base font-semibold tracking-tight text-ink">Message activity</h2>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 pl-10 sm:pl-0">
            <span className="flex items-center gap-2 text-xs font-medium text-ink/60"><i className="h-2.5 w-2.5 rounded-[3px] bg-sent" /> Submitted</span>
            <span className="flex items-center gap-2 text-xs font-medium text-ink/60"><i className="h-2.5 w-2.5 rounded-[3px] bg-failed" /> Unsuccessful</span>
            <div className="inline-flex rounded-lg border border-line bg-[#f7f8f5] p-0.5" aria-label="Activity graph time range">
              <button type="button" aria-pressed={activityRange === "24h"} onClick={() => setActivityRange("24h")} className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium transition ${activityRange === "24h" ? "bg-white text-ink shadow-sm" : "text-ink/50 hover:text-ink"}`}>24 hours</button>
              <button type="button" aria-pressed={activityRange === "7d"} onClick={() => setActivityRange("7d")} className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium transition ${activityRange === "7d" ? "bg-white text-ink shadow-sm" : "text-ink/50 hover:text-ink"}`}>7 days</button>
            </div>
          </div>
        </div>
        <div className="dashboard-chart mt-6" role="img" aria-label={`Submitted and unsuccessful message results for the last ${activityRange === "24h" ? "24 hours" : "seven days"}`}>
          <div className="dashboard-chart-grid" aria-hidden="true"><i /><i /><i /><i /></div>
          <div className="dashboard-chart-bars">
            {activityData.map((item) => {
                const at = activityRange === "24h"
                  ? new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })
                  : new Date(item.at).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
              return (
                <div key={item.at} className="dashboard-chart-column" title={`${at}: ${number(item.sent)} submitted, ${number(item.failed)} unsuccessful`}>
                  <div className="dashboard-bar-track">
                    {item.sent > 0 && <div className="dashboard-bar-sent" style={{ height: `${(item.sent / maxActivity) * 100}%` }} />}
                    {item.failed > 0 && <div className="dashboard-bar-failed" style={{ height: `${(item.failed / maxActivity) * 100}%` }} />}
                  </div>
                </div>
              );
            })}
            {!summary && Array.from({ length: activityRange === "24h" ? 24 : 7 }, (_, i) => <div key={i} className="dashboard-chart-column" aria-hidden="true"><div className="dashboard-bar-track"><div className="dashboard-bar-skeleton" style={{ height: `${18 + ((i * 37) % 68)}%` }} /></div></div>)}
          </div>
        </div>
        {activityRange === "24h" ? <div className="mt-3 flex justify-between pl-0.5 text-[11px] font-medium tabular-nums text-ink/45"><span>24h ago</span><span>18h</span><span>12h</span><span>6h</span><span>Now</span></div> : <div className="mt-3 grid grid-cols-7 text-center text-[11px] font-medium tabular-nums text-ink/45">{summary?.days.map((item) => <span key={item.at}>{new Date(item.at).toLocaleDateString([], { weekday: "short", timeZone: "UTC" })}</span>)}</div>}
        {summary && activityData.every((item) => item.sent === 0 && item.failed === 0) && <p className="mt-4 rounded-xl bg-[#f5f7f4] px-4 py-3 text-center text-sm text-ink/55">No completed messages recorded in this period.</p>}
      </section>

      <section id="application-usage" className="dashboard-panel dashboard-reveal scroll-mt-5 overflow-hidden p-0" style={{ animationDelay: "260ms" }}>
        <div className="flex flex-col justify-between gap-3 px-5 py-5 sm:flex-row sm:items-center sm:px-6">
          <div>
            <div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#edf1ed] text-ink/70"><Send className="h-4 w-4" /></span><h2 className="text-base font-semibold tracking-tight text-ink">Requests by application</h2></div>
          </div>
          <span className="ml-10 w-fit rounded-lg border border-line px-2.5 py-1.5 text-[11px] font-semibold tabular-nums text-ink/55">{summary ? `${summaryApplications.length} ${summaryApplications.length === 1 ? "APP" : "APPS"} · ${summaryRange === "24h" ? "24 HOURS" : "7 DAYS"}` : "—"}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-sm">
            <thead className="bg-[#f7f8f5] text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-ink/50"><tr className="border-y border-line/80">
              <th className="px-6 py-3.5">Application</th><th className="px-4 py-3.5 text-right">Requests</th><th className="px-4 py-3.5 text-right">Submitted</th><th className="px-4 py-3.5 text-right">Unsuccessful</th><th className="px-6 py-3.5">Delivery rate</th>
            </tr></thead>
            <tbody>
              {summaryApplications.map((app) => <tr key={app.application} className="border-b border-line/70 last:border-0 transition-colors hover:bg-[#fafbf9]">
                <td className="px-6 py-4"><span className="flex items-center gap-3"><span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#eef3ef] text-[11px] font-semibold uppercase text-sent">{app.application.slice(0, 1)}</span><span className="font-medium text-ink">{app.application}</span></span></td>
                <td className="px-4 py-4 text-right font-mono text-[13px] tabular-nums text-ink/70">{number(app.requests)}</td><td className="px-4 py-4 text-right font-mono text-[13px] tabular-nums text-sent">{number(app.sent)}</td><td className="px-4 py-4 text-right font-mono text-[13px] tabular-nums text-failed">{number(app.failed)}</td>
                <td className="px-6 py-4"><div className="flex min-w-36 items-center gap-3"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e9ede8]"><div className="h-full rounded-full bg-sent transition-[width] duration-500" style={{ width: percent(app.sent, app.requests) }} /></div><span className="w-10 text-right font-mono text-xs tabular-nums text-ink/60">{percent(app.sent, app.requests)}</span></div></td>
              </tr>)}
              {summary && summaryApplications.length === 0 && <tr><td colSpan={5} className="px-6 py-12 text-center"><span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#f1f4f0] text-ink/45"><Hourglass className="h-4 w-4" /></span><p className="mt-3 font-medium text-ink/75">No application activity yet</p><p className="mt-1 text-xs text-ink/50">Applications and request history will appear here.</p></td></tr>}
              {!summary && <tr><td colSpan={5} className="px-6 py-8 text-center text-sm text-ink/50">Loading gateway activity…</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {/* <footer className="flex flex-col justify-between gap-2 pb-1 text-[11px] text-ink/40 sm:flex-row sm:items-center"><span>SMS Gateway <span className="mx-1.5">/</span> Admin console</span><span>Activity refreshes automatically every 15 seconds</span></footer> */}
    </div>
  );
}
