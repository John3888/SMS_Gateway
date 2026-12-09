"use client";

import { useEffect, useState } from "react";
import { adminGet, adminRequest, SessionExpired } from "@/services/admin.services";
import { defaultSubscription, type Subscription, type SubscriptionBundle, type SubscriptionRecord } from "@/lib/subscription";

const input = "mt-2 block w-full rounded-lg border border-line bg-[#fcfdfb] px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-sent focus:bg-white focus:ring-2 focus:ring-sent/15 disabled:bg-[#f2f4f1]";
const toForm = (record: SubscriptionRecord): Subscription => ({
  startDate: record.startDate.slice(0, 10), durationDays: record.durationDays, smsTotal: record.smsTotal,
  smsRemaining: record.smsRemaining, warnDays: record.warnDays, warnBelowPercent: record.warnBelowPercent,
  unlimited: record.unlimited, alertPhone: record.alertPhone,
});
function readLegacySubscription(): Subscription {
  try {
    const saved = localStorage.getItem("sms-gateway-subscription");
    return saved ? { ...defaultSubscription, ...JSON.parse(saved), alertPhone: "" } : defaultSubscription;
  } catch { return defaultSubscription; }
}
const date = (value: string) => new Date(value).toLocaleDateString();

export default function Settings() {
  const [subscription, setSubscription] = useState<Subscription>(defaultSubscription);
  const [bundle, setBundle] = useState<SubscriptionBundle>({ current: null, history: [] });
  const [applications, setApplications] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([adminGet<SubscriptionBundle>("subscriptions", controller.signal), adminGet<string[]>("applications", controller.signal)])
      .then(([data, apps]) => { setBundle(data); setApplications(apps); setSubscription(data.current ? toForm(data.current) : readLegacySubscription()); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load settings."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  function update<K extends keyof Subscription>(key: K, value: Subscription[K]) {
    setSubscription((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }
  async function save() {
    setSaving(true); setError(""); setSaved(false);
    try {
      await adminRequest("subscriptions", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(subscription) });
      const data = await adminGet<SubscriptionBundle>("subscriptions");
      setBundle(data);
      if (data.current) setSubscription(toForm(data.current));
      localStorage.removeItem("sms-gateway-subscription");
      setSaved(true);
      window.dispatchEvent(new Event("subscription-updated"));
    } catch (cause) {
      if (cause instanceof SessionExpired) { setError("Your session expired. Sign in again to save subscription details."); }
      else setError(cause instanceof Error ? cause.message : "Could not save subscription.");
    } finally { setSaving(false); }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-line pb-6">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.16em] text-sent">Gateway configuration</p>
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-ink/60">Manage the active SIM load, reminder schedule, and gateway applications.</p>
      </header>

      {error && <p role="alert" className="rounded-lg border border-failed/20 bg-failed/5 px-4 py-3 text-sm text-failed">{error}</p>}
      <section className="overflow-hidden rounded-xl border border-line bg-white shadow-[0_8px_28px_rgba(23,53,47,.04)]">
        <div className="border-b border-line bg-[#fafbf9] px-6 py-5">
          <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-sent">SIM card · database tracked</p>
          <h2 className="mt-1 text-lg font-semibold">Subscription and load</h2>
          <p className="mt-1 text-sm text-ink/55">Reminder SMS goes to this number through the GSM module at your lead time and again one day before expiry.</p>
        </div>
        <div className="space-y-6 p-6">
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm font-medium">Reload date<input required type="date" className={input} value={subscription.startDate} onChange={(e) => update("startDate", e.target.value)} disabled={loading} /></label>
            <label className="text-sm font-medium">Subscription duration (days)<input type="number" min="1" className={input} value={subscription.durationDays} onChange={(e) => update("durationDays", Math.max(1, +e.target.value))} disabled={loading} /></label>
            <label className="text-sm font-medium">SMS included<input type="number" min="1" className={input} value={subscription.smsTotal} onChange={(e) => update("smsTotal", Math.max(1, +e.target.value))} disabled={loading || subscription.unlimited} /></label>
            <label className="text-sm font-medium">SMS remaining<input type="number" min="0" max={subscription.smsTotal} className={input} value={subscription.smsRemaining} onChange={(e) => update("smsRemaining", Math.max(0, +e.target.value))} disabled={loading || subscription.unlimited} /></label>
            <label className="text-sm font-medium">Warn before expiry (days)<input type="number" min="0" className={input} value={subscription.warnDays} onChange={(e) => update("warnDays", Math.max(0, +e.target.value))} disabled={loading} /></label>
            <label className="text-sm font-medium">Warn below remaining (%)<input type="number" min="0" max="100" className={input} value={subscription.warnBelowPercent} onChange={(e) => update("warnBelowPercent", Math.min(100, Math.max(0, +e.target.value)))} disabled={loading} /></label>
            <label className="text-sm font-medium sm:col-span-2 lg:col-span-1">Reminder phone (international format)<input required type="tel" pattern="\+[1-9][0-9]{7,14}" placeholder="+639171234567" className={input} value={subscription.alertPhone} onChange={(e) => update("alertPhone", e.target.value)} disabled={loading} /></label>
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-[#fafbf9] p-4 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#147b67]" checked={subscription.unlimited} onChange={(e) => update("unlimited", e.target.checked)} disabled={loading} />
            <span><span className="block font-medium">Unlimited SMS plan</span><span className="mt-0.5 block text-xs text-ink/55">Tracks expiry while hiding balance warnings.</span></span>
          </label>
          <div className="flex items-center gap-4 border-t border-line pt-5">
            <button onClick={() => void save()} disabled={loading || saving} className="rounded-lg bg-[#173b33] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#245548] disabled:cursor-wait disabled:opacity-60">{saving ? "Saving…" : "Save subscription"}</button>
            {saved && <span role="status" className="text-sm font-medium text-sent">Saved to database</span>}
            {loading && <span className="text-sm text-ink/50">Loading saved settings…</span>}
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-line bg-white">
        <div className="border-b border-line px-6 py-5"><h2 className="text-lg font-semibold">Subscription history</h2><p className="mt-1 text-sm text-ink/55">Previous loads stay here when you record a new reload date.</p></div>
        {bundle.history.length ? <div className="divide-y divide-line">{bundle.history.map((item) => <article key={item.id} className="px-6 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium">Reloaded {date(item.startDate)} <span className="font-normal text-ink/50">· expires {date(new Date(new Date(item.startDate).getTime() + item.durationDays * 86400000).toISOString())}</span></p><p className="mt-1 text-xs text-ink/55">{item.unlimited ? "Unlimited SMS" : `${item.smsRemaining.toLocaleString()} of ${item.smsTotal.toLocaleString()} SMS recorded`} · alerts to {item.alertPhone}</p></div><span className="rounded-full bg-[#eef1ed] px-2.5 py-1 text-[11px] font-medium text-ink/60">Archived</span></div>
          {item.alerts.length > 0 && <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink/55">{item.alerts.map((alert) => <li key={alert.id}>{alert.kind === "day_before" ? "Day before" : "Advance"}: {alert.status}{alert.sentAt ? ` · ${date(alert.sentAt)}` : ""}</li>)}</ul>}
        </article>)}</div> : <p className="px-6 py-6 text-sm text-ink/50">No past subscriptions yet.</p>}
      </section>

      <section className="rounded-xl border border-line bg-white p-6">
        <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-ink/45">Access</p><h2 className="mt-1 text-lg font-semibold">Connected applications</h2>
        <ul className="mt-4 divide-y divide-line text-sm">{applications.map((app) => <li key={app} className="flex flex-wrap items-center justify-between gap-2 py-3"><span className="font-medium">{app}</span><span className="text-xs text-ink/45">Gateway application</span></li>)}</ul>
        {!loading && applications.length === 0 && <p className="mt-3 text-sm text-ink/50">No applications are configured.</p>}
      </section>
    </div>
  );
}
