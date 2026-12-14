"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminGet } from "@/services/admin.services";
import { defaultDashboardPreferences, saveDashboardPreferences, type DashboardPreferences } from "@/lib/dashboard-preferences";

const select = "mt-2 block w-full rounded-lg border border-line bg-[#fcfdfb] px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-sent focus:bg-white focus:ring-2 focus:ring-sent/15";

export default function Settings() {
  const [preferences, setPreferences] = useState<DashboardPreferences>(() => {
    if (typeof window === "undefined") return defaultDashboardPreferences;
    try {
      const saved = localStorage.getItem("sms-gateway-dashboard-preferences");
      return saved ? { ...defaultDashboardPreferences, ...JSON.parse(saved) } : defaultDashboardPreferences;
    } catch { return defaultDashboardPreferences; }
  });
  const [applications, setApplications] = useState<string[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    adminGet<string[]>("applications", controller.signal).then(setApplications)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load connected applications."); });
    return () => controller.abort();
  }, []);

  function update<K extends keyof DashboardPreferences>(key: K, value: DashboardPreferences[K]) {
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    saveDashboardPreferences(next);
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-line pb-6">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.16em] text-sent">Gateway configuration</p>
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-ink/60">Adjust the dashboard and review the applications connected to this gateway.</p>
      </header>

      {error && <p role="alert" className="rounded-lg border border-failed/20 bg-failed/5 px-4 py-3 text-sm text-failed">{error}</p>}
      <section className="overflow-hidden rounded-xl border border-line bg-white">
        <div className="border-b border-line bg-[#fafbf9] px-6 py-5"><p className="text-[11px] font-semibold uppercase tracking-[.14em] text-sent">Display</p><h2 className="mt-1 text-lg font-semibold">Dashboard preferences</h2><p className="mt-1 text-sm text-ink/55">These preferences are saved in this browser.</p></div>
        <div className="grid gap-5 p-6 sm:grid-cols-2">
          <label className="text-sm font-medium">Default message activity range<select className={select} value={preferences.defaultRange} onChange={(e) => update("defaultRange", e.target.value as DashboardPreferences["defaultRange"])}><option value="24h">24 hours</option><option value="7d">7 days</option></select></label>
          <label className="text-sm font-medium">Dashboard refresh interval<select className={select} value={preferences.refreshSeconds} onChange={(e) => update("refreshSeconds", Number(e.target.value) as DashboardPreferences["refreshSeconds"])}><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>60 seconds</option></select></label>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-line bg-white">
        <div className="border-b border-line px-6 py-5"><p className="text-[11px] font-semibold uppercase tracking-[.14em] text-ink/45">Access</p><h2 className="mt-1 text-lg font-semibold">Connected applications</h2><p className="mt-1 text-sm text-ink/55">Application identities currently configured in the gateway.</p></div>
        {applications.length ? <ul className="divide-y divide-line px-6">{applications.map((app) => <li key={app} className="flex items-center justify-between gap-3 py-4 text-sm"><span className="font-medium">{app}</span><span className="text-xs text-ink/45">Connected</span></li>)}</ul> : !error && <p className="px-6 py-6 text-sm text-ink/50">No applications are configured.</p>}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-white p-6">
        <div><h2 className="font-semibold">SIM subscription and load</h2><p className="mt-1 text-sm text-ink/55">Manage reload dates, balances, reminders, and subscription history.</p></div>
        <Link href="/subscriptions" className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium text-ink/70 transition hover:border-sent/40 hover:bg-[#f8fbf9]">Open SIM subscription</Link>
      </section>
    </div>
  );
}
