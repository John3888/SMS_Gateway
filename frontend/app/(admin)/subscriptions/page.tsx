"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, CalendarClock, CircleAlert, Clock3, RotateCcw, Save, Smartphone, Undo2 } from "lucide-react";
import { adminGet, adminRequest } from "@/services/admin.services";
import { ConfirmationDialog, useConfirmation } from "@/components/confirmation-dialog";
import { defaultSubscription, subscriptionStatus, type Subscription, type SubscriptionBundle, type SubscriptionReloadRecord } from "@/lib/subscription";

const inputClass = "mt-1.5 block w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-ink/35 focus:border-sent focus:ring-2 focus:ring-sent/15 disabled:opacity-60";
const labelClass = "block text-sm font-medium text-ink/75";
const panelClass = "overflow-hidden rounded-xl border border-line bg-white";
const dateOnly = (value: string) => value.slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const expiryFor = (value: Subscription) => {
  if (!value.startDate) return null;
  const expiry = new Date(`${dateOnly(value.startDate)}T00:00:00Z`);
  expiry.setUTCDate(expiry.getUTCDate() + value.durationDays);
  return expiry.toISOString().slice(0, 10);
};
const dateLabel = (value: string) => new Date(`${dateOnly(value)}T00:00:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const num = (value: number) => new Intl.NumberFormat().format(value);

export default function SimSubscriptionPage() {
  const [bundle, setBundle] = useState<SubscriptionBundle>({ current: null, history: [], reloads: [] });
  const [form, setForm] = useState<Subscription>(defaultSubscription);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const confirmation = useConfirmation();

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const data = await adminGet<SubscriptionBundle>("subscriptions", signal);
    setBundle(data);
    if (data.current) setForm({ ...data.current, startDate: dateOnly(data.current.startDate) });
    else setForm((current) => current.startDate ? current : { ...current, startDate: today() });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    adminGet<SubscriptionBundle>("subscriptions", controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setBundle(data);
        if (data.current) setForm({ ...data.current, startDate: dateOnly(data.current.startDate) });
        else setForm((current) => current.startDate ? current : { ...current, startDate: today() });
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load SIM subscription."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const update = <K extends keyof Subscription>(key: K, value: Subscription[K]) => setForm((current) => ({ ...current, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await adminRequest("subscriptions", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      await refresh();
      setNotice("Subscription details saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save subscription."); }
    finally { setBusy(false); }
  }

  async function reloadSim() {
    if (!bundle.current) { setError("Save subscription details before recording a reload."); return; }
    const extraDays = form.reloadDays;
    const expiry = expiryFor(bundle.current);
    const projectedExpiry = expiry ? new Date(`${expiry}T00:00:00Z`) : new Date();
    const currentDays = Math.max(0, Math.ceil((projectedExpiry.getTime() - new Date(`${today()}T00:00:00Z`).getTime()) / 86400000));
    projectedExpiry.setUTCDate(projectedExpiry.getUTCDate() + extraDays);
    if (!await confirmation.confirm({ title: "Record SIM reload?", description: `This records ${extraDays} added days. There are ${currentDays} days remaining now, and the tracked expiry will move to ${projectedExpiry.toISOString().slice(0, 10)}.`, confirmLabel: "Record reload" })) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await adminRequest("subscriptions/reload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      await refresh();
      setNotice(`SIM reload recorded. ${extraDays} days were added to the current remaining term.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not record SIM reload."); }
    finally { setBusy(false); }
  }

  async function undoReload(reload: SubscriptionReloadRecord) {
    if (!await confirmation.confirm({ title: "Undo this SIM reload?", description: `Remove the ${reload.daysAdded} days added on ${dateLabel(reload.createdAt)}? The active expiry and its reminder schedule will be adjusted.`, confirmLabel: "Undo reload", tone: "danger" })) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await adminRequest(`subscriptions/reloads/${reload.id}/undo`, { method: "POST" });
      await refresh();
      setNotice(`The reload recorded ${dateLabel(reload.createdAt)} was undone.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not undo the SIM reload."); }
    finally { setBusy(false); }
  }

  const status = bundle.current ? subscriptionStatus(bundle.current) : null;
  const savedForm = bundle.current ? { ...bundle.current, startDate: dateOnly(bundle.current.startDate) } : null;
  const hasUnsavedChanges = savedForm ? JSON.stringify(form) !== JSON.stringify(savedForm) : form.startDate !== "";

  return <div className="mx-auto max-w-5xl space-y-7">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
      <div><Link href="/" className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-ink/55 hover:text-ink"><ArrowLeftRight className="h-3.5 w-3.5" /> Dashboard</Link><p className="mb-2 text-[11px] font-semibold uppercase tracking-[.16em] text-sent">SIM management</p><h1 className="text-3xl font-semibold tracking-tight">SIM subscription</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-ink/60">Track the active SIM load, record a confirmed reload, and review past subscription periods.</p></div>
      {status && <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium ${status.expired ? "bg-failed/10 text-failed" : status.expiring || status.low ? "bg-warn/10 text-warn" : "bg-sent/10 text-sent"}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{status.expired ? "Expired" : status.daysLeft === 0 ? "Expires today" : `${status.daysLeft} days remaining`}</span>}
    </header>

    {error && <p role="alert" className="rounded-lg border border-failed/20 bg-failed/5 px-4 py-3 text-sm text-failed">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-sent/20 bg-sent/5 px-4 py-3 text-sm text-sent">{notice}</p>}
    <ConfirmationDialog options={confirmation.options} onClose={confirmation.close} />
    {loading ? <div className={`${panelClass} p-8 text-sm text-ink/50`}>Loading subscription…</div> : <>
      <section className={panelClass}>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line bg-[#fafbf9] px-6 py-5"><div className="flex gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-sent/10 text-sent"><Smartphone className="h-5 w-5" /></span><div><p className="text-[11px] font-semibold uppercase tracking-[.14em] text-sent">Active tracker</p><h2 className="mt-0.5 text-lg font-semibold">{bundle.current ? "Subscription and SMS allowance" : "Set up SIM load monitoring"}</h2></div></div>{bundle.current && <div className="text-right text-xs text-ink/50">{status?.expiryDate && <>Expires <strong className="font-semibold text-ink/75">{status.expiryDate.toLocaleDateString()}</strong></>}</div>}</div>
        <form onSubmit={save} className="space-y-6 p-6">
          <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className={labelClass}>Last reload date<input required type="date" className={inputClass} value={form.startDate} onChange={(e) => update("startDate", e.target.value)} /></label>
            <label className={labelClass}>Current subscription duration (days)<input required min={1} max={3650} type="number" className={inputClass} value={form.durationDays} onChange={(e) => update("durationDays", Number(e.target.value))} /><span className="mt-1 block text-xs font-normal text-ink/45">Length of the active term being tracked.</span></label>
            <label className={labelClass}>Days added per reload<input required min={1} max={3650} type="number" className={inputClass} value={form.reloadDays} onChange={(e) => update("reloadDays", Number(e.target.value))} /><span className="mt-1 block text-xs font-normal text-ink/45">The added period recorded by the reload button.</span></label>
            <label className={labelClass}>SMS included<input min={0} type="number" disabled={form.unlimited} className={inputClass} value={form.smsTotal} onChange={(e) => update("smsTotal", Number(e.target.value))} /></label>
            <label className={labelClass}>SMS remaining<input min={0} type="number" disabled={form.unlimited} className={inputClass} value={form.smsRemaining} onChange={(e) => update("smsRemaining", Number(e.target.value))} /></label>
            <label className={labelClass}>Warn before expiry (days)<input min={0} max={3650} type="number" className={inputClass} value={form.warnDays} onChange={(e) => update("warnDays", Number(e.target.value))} /><span className="mt-1 block text-xs font-normal text-ink/45">A final reminder is also scheduled one day before expiry.</span></label>
            <label className={labelClass}>Low SMS warning threshold (%)<input min={0} max={100} type="number" className={inputClass} value={form.warnBelowPercent} onChange={(e) => update("warnBelowPercent", Number(e.target.value))} /></label>
            <label className={`${labelClass} sm:col-span-2`}>Alert phone number<input required type="tel" autoComplete="tel" placeholder="+639171234567" className={inputClass} value={form.alertPhone} onChange={(e) => update("alertPhone", e.target.value)} /><span className="mt-1 block text-xs font-normal text-ink/45">Use international format. Expiry reminders are sent to this SIM through the gateway.</span></label>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-ink/70"><input type="checkbox" checked={form.unlimited} onChange={(e) => update("unlimited", e.target.checked)} className="h-4 w-4 rounded border-line accent-sent" />SMS allowance is unlimited</label>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <p className="flex max-w-xl items-start gap-2 text-xs leading-5 text-ink/50"><CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />Save edits before recording a reload. The reload action is available only with saved details and asks you to confirm the SIM was reloaded.</p>
            <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy || !hasUnsavedChanges} className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-3.5 py-2.5 text-sm font-medium text-ink/75 transition hover:bg-[#fafbf9] disabled:opacity-50"><Save className="h-4 w-4" />Save details</button><button type="button" disabled={busy || !bundle.current || hasUnsavedChanges} onClick={reloadSim} className="inline-flex items-center gap-2 rounded-lg bg-[#143d35] px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0f302a] disabled:opacity-45"><RotateCcw className="h-4 w-4" />SIM reloaded</button></div>
          </div>
        </form>
      </section>

      <section className={panelClass}>
        <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-5"><div><p className="text-[11px] font-semibold uppercase tracking-[.14em] text-ink/45">Subscription records</p><h2 className="mt-1 text-lg font-semibold">History</h2></div><span className="rounded-full bg-[#f2f4f1] px-2.5 py-1 text-xs tabular-nums text-ink/55">{bundle.history.length} previous</span></div>
        {bundle.reloads.length > 0 && <div className="border-b border-line px-6 py-5"><h3 className="text-sm font-semibold text-ink/75">Reload history</h3><p className="mt-1 text-xs text-ink/50">Choose a specific reload to reverse. Removing an older reload adjusts the current expiry while keeping later reloads in place.</p><div className="mt-3 divide-y divide-line">{bundle.reloads.map((reload) => <div key={reload.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium text-ink/75">{dateLabel(reload.createdAt)} <span className="font-normal text-ink/50">· {reload.daysAdded} days added</span></p><p className="mt-1 text-xs text-ink/50">Expiry {dateLabel(reload.previousExpiry)} → {dateLabel(reload.newExpiry)}{reload.undoneAt ? ` · undone ${dateLabel(reload.undoneAt)}` : ""}</p></div>{reload.undoneAt ? <span className="rounded-full bg-[#f2f4f1] px-2.5 py-1 text-xs text-ink/50">Undone</span> : reload.canUndo ? <button type="button" disabled={busy} onClick={() => void undoReload(reload)} className="inline-flex items-center gap-1.5 rounded-lg border border-warn/30 bg-white px-3 py-2 text-xs font-medium text-ink/70 transition hover:bg-warn/5 disabled:opacity-50"><Undo2 className="h-3.5 w-3.5" />Undo this reload</button> : <span className="text-xs text-ink/45">Unavailable</span>}</div>)}</div></div>}
        {bundle.history.length ? <div className="divide-y divide-line">{bundle.history.map((entry) => {
          const previousExpiry = expiryFor(entry);
          const activeAlerts = entry.alerts.filter((alert) => alert.status === "sent").length;
          return <details key={entry.id} className="group px-6 py-4"><summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3"><span className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-lg bg-[#f2f4f1] text-ink/50"><Clock3 className="h-4 w-4" /></span><span><span className="block text-sm font-medium">{dateLabel(entry.startDate)} – {previousExpiry ? dateLabel(previousExpiry) : "Unknown expiry"}</span><span className="mt-0.5 block text-xs text-ink/50">{entry.unlimited ? "Unlimited SMS" : `${num(entry.smsRemaining)} of ${num(entry.smsTotal)} SMS remaining`} · {entry.durationDays} day term</span></span></span><span className="text-xs text-ink/45">{activeAlerts} reminders sent <span className="ml-1 inline-block transition group-open:rotate-180">⌄</span></span></summary><div className="mt-4 grid gap-3 border-t border-line pt-4 text-xs text-ink/60 sm:grid-cols-2">{entry.alerts.map((alert) => <div key={alert.id} className="flex items-start justify-between gap-3"><span>{alert.kind === "day_before" ? "One day before expiry" : "Configured expiry warning"}</span><span className="text-right">{alert.status.replaceAll("_", " ")} · {dateLabel(alert.scheduledAt)}</span></div>)}</div></details>;
        })}</div> : <div className="px-6 py-9 text-center"><CircleAlert className="mx-auto h-5 w-5 text-ink/35" /><p className="mt-2 text-sm font-medium text-ink/65">No past subscriptions yet</p><p className="mt-1 text-xs text-ink/45">When you confirm a SIM reload, the previous subscription will be kept here.</p></div>}
      </section>
      <p className="flex items-center gap-2 text-xs text-ink/45"><Clock3 className="h-3.5 w-3.5" />Reminder jobs are queued automatically for the configured warning date and one day before expiry.</p>
    </>}
  </div>;
}
