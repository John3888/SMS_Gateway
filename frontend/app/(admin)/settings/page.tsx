"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { adminGet, adminRequest } from "@/services/admin.services";
import { defaultDashboardPreferences, saveDashboardPreferences, type DashboardPreferences } from "@/lib/dashboard-preferences";
import { ConfirmationDialog, useConfirmation } from "@/components/confirmation-dialog";

const select = "mt-2 block w-full rounded-lg border border-line bg-[#fcfdfb] px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-sent focus:bg-white focus:ring-2 focus:ring-sent/15";
const field = "mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sent focus:ring-2 focus:ring-sent/15";
type ApplicationInfo = { applicationId: string; ratePerMinute: number; burst: number; dailyLimit: number; maxPending: number; webhookUrl: string | null; webhookEnabled: boolean; hasApiKey: boolean; createdAt: string };
type ApplicationDraft = { ratePerMinute: number; burst: number; dailyLimit: number; maxPending: number; webhookUrl: string };
type IssuedKeys = { applicationId: string; apiToken: string | null; webhookSecret: string | null };
type GeneratedKeyKind = "api" | "webhook";
type GeneratedKeys = { api: string | null; webhook: string | null };
const blankApplication = { id: "", apiKey: "", webhookSecret: "", ratePerMinute: 10, burst: 5, dailyLimit: 200, maxPending: 20, webhookUrl: "" };

export default function Settings() {
  const [preferences, setPreferences] = useState<DashboardPreferences>(() => {
    if (typeof window === "undefined") return defaultDashboardPreferences;
    try {
      const saved = localStorage.getItem("sms-gateway-dashboard-preferences");
      return saved ? { ...defaultDashboardPreferences, ...JSON.parse(saved) } : defaultDashboardPreferences;
    } catch { return defaultDashboardPreferences; }
  });
  const [applications, setApplications] = useState<ApplicationInfo[]>([]);
  const [newApplication, setNewApplication] = useState(blankApplication);
  const [editingApplication, setEditingApplication] = useState<{ id: string; values: ApplicationDraft } | null>(null);
  const [issuedKeys, setIssuedKeys] = useState<IssuedKeys | null>(null);
  const [keyPasswordFor, setKeyPasswordFor] = useState("");
  const [keyPassword, setKeyPassword] = useState("");
  const [keyPasswordError, setKeyPasswordError] = useState("");
  const [restoreKeyFor, setRestoreKeyFor] = useState("");
  const [restoreKeyValue, setRestoreKeyValue] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [keyGeneratorKind, setKeyGeneratorKind] = useState<GeneratedKeyKind>("api");
  const [generatedKeys, setGeneratedKeys] = useState<GeneratedKeys>({ api: null, webhook: null });
  const [busyApplication, setBusyApplication] = useState("");
  const [deleteConfirmationFor, setDeleteConfirmationFor] = useState<string | null>(null);
  const [deleteConfirmationText, setDeleteConfirmationText] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const deleteConfirmationInput = useRef<HTMLInputElement>(null);
  const deleteDialog = useRef<HTMLElement>(null);
  const deleteTrigger = useRef<HTMLElement | null>(null);
  const [copied, setCopied] = useState<"api" | "webhook" | false>(false);
  const [error, setError] = useState("");
  const confirmation = useConfirmation();

  const closeDeleteConfirmation = useCallback(() => {
    if (busyApplication) return;
    setDeleteConfirmationFor(null);
    setDeleteConfirmationText("");
    requestAnimationFrame(() => deleteTrigger.current?.focus());
  }, [busyApplication]);

  useEffect(() => {
    const controller = new AbortController();
    adminGet<ApplicationInfo[]>("application-configurations", controller.signal).then(setApplications)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load application credentials."); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!deleteConfirmationFor) return;
    deleteConfirmationInput.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (!busyApplication) closeDeleteConfirmation();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = deleteDialog.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable?.length) {
        event.preventDefault();
        deleteDialog.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !deleteDialog.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !deleteDialog.current?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteConfirmationFor, busyApplication, closeDeleteConfirmation]);

  function update<K extends keyof DashboardPreferences>(key: K, value: DashboardPreferences[K]) {
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    saveDashboardPreferences(next);
  }

  async function loadApplications() {
    setApplications(await adminGet<ApplicationInfo[]>("application-configurations"));
  }

  async function createApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusyApplication("__new__"); setError(""); setIssuedKeys(null); setCopied(false);
    try {
      await adminRequest("application-configurations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(newApplication) });
      setGeneratedKeys((current) => ({
        api: current.api === newApplication.apiKey ? null : current.api,
        webhook: current.webhook === newApplication.webhookSecret ? null : current.webhook,
      }));
      setNewApplication({ ...blankApplication }); await loadApplications();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not add application."); }
    finally { setBusyApplication(""); }
  }

  async function generateSelectedKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyApplication("__generator__"); setError(""); setCopied(false);
    try {
      const result = await adminRequest<{ kind: GeneratedKeyKind; token: string }>("key-generator", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: keyGeneratorKind }),
      });
      setGeneratedKeys((current) => ({ ...current, [result.kind]: result.token }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not generate key."); }
    finally { setBusyApplication(""); }
  }

  async function saveApplication(event: FormEvent<HTMLFormElement>, applicationId: string) {
    event.preventDefault();
    if (!editingApplication || editingApplication.id !== applicationId) return;
    setBusyApplication(applicationId); setError(""); setIssuedKeys(null); setCopied(false);
    try {
      const result = await adminRequest<{ applicationId: string; webhookSecret: string | null }>(`application-configurations/${encodeURIComponent(applicationId)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editingApplication.values),
      });
      if (result.webhookSecret) setIssuedKeys({ applicationId, apiToken: null, webhookSecret: result.webhookSecret });
      setEditingApplication(null); await loadApplications();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update application settings."); }
    finally { setBusyApplication(""); }
  }

  async function revokeCredential(applicationId: string) {
    setBusyApplication(applicationId); setError("");
    try {
      await adminRequest(`application-credentials/${encodeURIComponent(applicationId)}`, { method: "DELETE" });
      await loadApplications();
      if (issuedKeys?.applicationId === applicationId) setIssuedKeys(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not revoke application token."); }
    finally { setBusyApplication(""); }
  }

  async function revealKeys(applicationId: string) {
    setBusyApplication(applicationId); setError(""); setKeyPasswordError(""); setIssuedKeys(null); setCopied(false);
    try {
      const issued = await adminRequest<IssuedKeys>(`application-configurations/${encodeURIComponent(applicationId)}/reveal-keys`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: keyPassword }),
      });
      setIssuedKeys(issued); setKeyPasswordFor(""); setKeyPassword(""); await loadApplications();
    } catch (cause) { setKeyPasswordError(cause instanceof Error ? cause.message : "Could not verify password or retrieve keys."); }
    finally { setBusyApplication(""); }
  }

  function openDeleteConfirmation(applicationId: string, trigger: HTMLElement) {
    deleteTrigger.current = trigger;
    setDeleteConfirmationText("");
    setDeleteError("");
    setDeleteConfirmationFor(applicationId);
  }

  async function deleteApplication() {
    const applicationId = deleteConfirmationFor;
    if (!applicationId || deleteConfirmationText !== "DELETE") return;
    setBusyApplication(applicationId); setError(""); setDeleteError("");
    try {
      await adminRequest(`application-configurations/${encodeURIComponent(applicationId)}`, { method: "DELETE" });
      await loadApplications();
      if (issuedKeys?.applicationId === applicationId) setIssuedKeys(null);
      if (editingApplication?.id === applicationId) setEditingApplication(null);
      setDeleteConfirmationFor(null); setDeleteConfirmationText("");
    } catch (cause) { setDeleteError(cause instanceof Error ? cause.message : "Could not delete application."); }
    finally { setBusyApplication(""); }
  }

  async function restoreLegacyKey(event: FormEvent<HTMLFormElement>, applicationId: string) {
    event.preventDefault();
    if (!await confirmation.confirm({ title: "Restore the legacy API key?", description: `This restores the existing API key for ${applicationId}. The gateway's current API key will stop working immediately, so requests using it will fail.`, confirmLabel: "Restore API key", tone: "danger" })) return;
    setBusyApplication(applicationId); setError("");
    try {
      await adminRequest(`application-configurations/${encodeURIComponent(applicationId)}/api-key/restore`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: restorePassword, apiToken: restoreKeyValue }),
      });
      setRestoreKeyFor(""); setRestorePassword(""); setRestoreKeyValue(""); setIssuedKeys(null); await loadApplications();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not restore the legacy API key."); }
    finally { setBusyApplication(""); }
  }

  async function copySecret(secret: string, fieldName: "api" | "webhook") {
    await navigator.clipboard.writeText(secret);
    setCopied(fieldName === "api" ? "api" : "webhook");
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-line pb-6">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.16em] text-sent">Gateway configuration</p>
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-ink/60">Adjust the dashboard and review the applications connected to this gateway.</p>
      </header>

      {error && <p role="alert" className="rounded-lg border border-failed/20 bg-failed/5 px-4 py-3 text-sm text-failed">{error}</p>}
      <ConfirmationDialog options={confirmation.options} onClose={confirmation.close} />
      {deleteConfirmationFor && <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10241f]/45 px-4 py-6" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDeleteConfirmation(); }}>
        <section ref={deleteDialog} role="alertdialog" aria-modal="true" aria-labelledby="delete-application-title" aria-describedby="delete-application-description" tabIndex={-1} className="w-full max-w-md rounded-xl border border-line bg-white p-6 shadow-[0_24px_80px_rgba(15,35,29,0.24)] focus:outline-none">
          <div className="flex items-start gap-3">
            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-failed/10 text-sm font-semibold text-failed">!</span>
            <div className="min-w-0"><h2 id="delete-application-title" className="text-lg font-semibold text-ink">Delete application?</h2><p id="delete-application-description" className="mt-1 text-sm leading-5 text-ink/65">Deleting <span className="font-semibold text-ink">{deleteConfirmationFor}</span> immediately disables its API key and webhook and removes its configuration. This cannot be undone.</p></div>
          </div>
          <label htmlFor="delete-application-confirmation" className="mt-5 block text-sm font-medium text-ink">Type <span className="font-mono">DELETE</span> to confirm</label>
          <input ref={deleteConfirmationInput} id="delete-application-confirmation" autoComplete="off" spellCheck={false} value={deleteConfirmationText} onChange={(event) => setDeleteConfirmationText(event.target.value)} className="mt-2 block w-full rounded-lg border border-line bg-white px-3.5 py-2.5 font-mono text-sm text-ink outline-none transition focus:border-failed focus:ring-2 focus:ring-failed/15" />
          {deleteError && <p role="alert" className="mt-3 rounded-lg border border-failed/20 bg-failed/5 px-3 py-2 text-sm text-failed">{deleteError}</p>}
          <div className="mt-6 flex justify-end gap-2"><button type="button" disabled={Boolean(busyApplication)} onClick={closeDeleteConfirmation} className="rounded-lg border border-line px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-[#fafbf9] focus:outline-none focus:ring-2 focus:ring-sent/30 disabled:opacity-50">Cancel</button><button type="button" disabled={deleteConfirmationText !== "DELETE" || Boolean(busyApplication)} onClick={() => void deleteApplication()} className="rounded-lg bg-failed px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-failed/90 focus:outline-none focus:ring-2 focus:ring-failed/30 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-45">{busyApplication === deleteConfirmationFor ? "Deleting…" : "Delete application"}</button></div>
        </section>
      </div>}
      <section className="overflow-hidden rounded-xl border border-line bg-white">
        <div className="border-b border-line bg-[#fafbf9] px-6 py-5"><p className="text-[11px] font-semibold uppercase tracking-[.14em] text-sent">Display</p><h2 className="mt-1 text-lg font-semibold">Dashboard preferences</h2><p className="mt-1 text-sm text-ink/55">These preferences are saved in this browser.</p></div>
        <div className="grid gap-5 p-6 sm:grid-cols-2">
          <label className="text-sm font-medium">Default message activity range<select className={select} value={preferences.defaultRange} onChange={(e) => update("defaultRange", e.target.value as DashboardPreferences["defaultRange"])}><option value="24h">24 hours</option><option value="7d">7 days</option></select></label>
          <label className="text-sm font-medium">Refresh fallback when live updates disconnect<select className={select} value={preferences.refreshSeconds} onChange={(e) => update("refreshSeconds", Number(e.target.value) as DashboardPreferences["refreshSeconds"])}><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>60 seconds</option></select></label>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-line bg-white">
        <div className="border-b border-line px-6 py-5"><p className="text-[11px] font-semibold uppercase tracking-[.14em] text-ink/45">Access</p><h2 className="mt-1 text-lg font-semibold">Third-party applications</h2><p className="mt-1 text-sm text-ink/55">Generate keys separately, then paste both into the application registration form below.</p></div>
        {issuedKeys && <div className="space-y-3 border-b border-sent/20 bg-sent/5 px-6 py-4"><div><p className="text-sm font-semibold text-ink">Keys for {issuedKeys.applicationId}</p><p className="mt-1 text-xs text-ink/55">Copy both keys into the matching third-party application. They are encrypted at rest in the database. New keys appear here after registration; later retrieval requires password verification.</p></div>{issuedKeys.apiToken && <div><p className="mb-1 text-xs font-medium text-ink/65">API key</p><div className="flex flex-wrap gap-2"><code className="min-w-0 flex-1 break-all rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink">{issuedKeys.apiToken}</code><button type="button" onClick={() => void copySecret(issuedKeys.apiToken!, "api")} className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium">{copied === "api" ? "Copied" : "Copy"}</button></div></div>}{issuedKeys.webhookSecret && <div><p className="mb-1 text-xs font-medium text-ink/65">Webhook signing key</p><div className="flex flex-wrap gap-2"><code className="min-w-0 flex-1 break-all rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink">{issuedKeys.webhookSecret}</code><button type="button" onClick={() => void copySecret(issuedKeys.webhookSecret!, "webhook")} className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium">{copied === "webhook" ? "Copied" : "Copy"}</button></div></div>}<button type="button" onClick={() => setIssuedKeys(null)} className="text-xs text-ink/55 underline">Hide keys</button></div>}
        <div className="border-b border-line bg-[#fafbf9] px-6 py-5">
          <div className="mb-4"><p className="text-[11px] font-semibold uppercase tracking-[.14em] text-sent">Credentials</p><h3 className="mt-1 text-base font-semibold">Key generator</h3><p className="mt-1 text-sm text-ink/55">Generate keys here, then copy and paste them into the registration form. Generation alone does not activate or assign a key.</p></div>
          <form onSubmit={(event) => void generateSelectedKey(event)} className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="text-xs font-medium text-ink/65">Key type<select className={field} value={keyGeneratorKind} onChange={(event) => setKeyGeneratorKind(event.target.value as GeneratedKeyKind)}><option value="api">API key · 64 characters</option><option value="webhook">Webhook signing key · 32 characters</option></select></label>
            <button type="submit" disabled={Boolean(busyApplication)} className="rounded-lg bg-[#143d35] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0f302a] disabled:opacity-50">{busyApplication === "__generator__" ? "Generating…" : `Generate ${keyGeneratorKind === "api" ? "API key" : "webhook key"}`}</button>
          </form>
          {generatedKeys.api && <div className="mt-4"><p className="mb-1 text-xs font-medium text-ink/65">Generated API key · 64 characters</p><div className="flex flex-wrap gap-2"><code className="min-w-0 flex-1 break-all rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink">{generatedKeys.api}</code><button type="button" onClick={() => void copySecret(generatedKeys.api!, "api")} className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium">{copied === "api" ? "Copied" : "Copy"}</button></div></div>}
          {generatedKeys.webhook && <div className="mt-4"><p className="mb-1 text-xs font-medium text-ink/65">Generated webhook key · 32 characters</p><div className="flex flex-wrap gap-2"><code className="min-w-0 flex-1 break-all rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink">{generatedKeys.webhook}</code><button type="button" onClick={() => void copySecret(generatedKeys.webhook!, "webhook")} className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium">{copied === "webhook" ? "Copied" : "Copy"}</button></div></div>}
          <p className="mt-3 text-xs text-ink/50">Keys use cryptographically random uppercase letters, lowercase letters, and numbers. Generated keys are not saved until you submit the registration form.</p>
        </div>
        <form onSubmit={(event) => void createApplication(event)} className="grid gap-4 border-b border-line bg-[#fafbf9] p-6 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs font-medium text-ink/65">Application ID<input required pattern="[A-Za-z0-9_-]{1,32}" maxLength={32} autoComplete="off" placeholder="orders-service" className={field} value={newApplication.id} onChange={(event) => setNewApplication({ ...newApplication, id: event.target.value })} /></label>
          <label className="text-xs font-medium text-ink/65 sm:col-span-1 lg:col-span-1">API key<input required autoComplete="off" autoCapitalize="none" spellCheck={false} className={field} value={newApplication.apiKey} onChange={(event) => setNewApplication({ ...newApplication, apiKey: event.target.value })} /></label>
          <label className="text-xs font-medium text-ink/65 sm:col-span-2 lg:col-span-1">Webhook signing key<input required autoComplete="off" autoCapitalize="none" spellCheck={false} className={field} value={newApplication.webhookSecret} onChange={(event) => setNewApplication({ ...newApplication, webhookSecret: event.target.value })} /></label>
          <label className="text-xs font-medium text-ink/65">Requests per minute<input required min={1} max={1000} type="number" className={field} value={newApplication.ratePerMinute} onChange={(event) => setNewApplication({ ...newApplication, ratePerMinute: Number(event.target.value) })} /></label>
          <label className="text-xs font-medium text-ink/65">Burst limit<input required min={1} max={1000} type="number" className={field} value={newApplication.burst} onChange={(event) => setNewApplication({ ...newApplication, burst: Number(event.target.value) })} /></label>
          <label className="text-xs font-medium text-ink/65">Daily SMS limit<input required min={1} max={100000} type="number" className={field} value={newApplication.dailyLimit} onChange={(event) => setNewApplication({ ...newApplication, dailyLimit: Number(event.target.value) })} /></label>
          <label className="text-xs font-medium text-ink/65">Maximum pending requests<input required min={1} max={10000} type="number" className={field} value={newApplication.maxPending} onChange={(event) => setNewApplication({ ...newApplication, maxPending: Number(event.target.value) })} /></label>
          <label className="text-xs font-medium text-ink/65 sm:col-span-2 lg:col-span-1">Webhook URL (optional)<input type="url" className={field} placeholder="https://example.com/webhook" value={newApplication.webhookUrl} onChange={(event) => setNewApplication({ ...newApplication, webhookUrl: event.target.value })} /></label>
          <div className="flex items-end lg:col-span-3"><button type="submit" disabled={Boolean(busyApplication)} className="rounded-lg bg-[#143d35] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0f302a] disabled:opacity-50">{busyApplication === "__new__" ? "Registering…" : "Register application"}</button><p className="ml-3 self-center text-xs text-ink/50">Pasted keys become active for this application after registration.</p></div>
        </form>
        {applications.length ? <ul className="divide-y divide-line px-6">{applications.map((app) => <li key={app.applicationId} className="py-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3"><span><span className="block font-medium">{app.applicationId}</span><span className="mt-1 block text-xs text-ink/45">API key {app.hasApiKey ? "active" : "not issued"} · {app.webhookUrl ? `Webhook ${app.webhookEnabled ? "enabled" : "key missing"}` : "Webhook URL not set"} · {app.dailyLimit} SMS/day</span></span><span className="flex flex-wrap gap-2"><button type="button" disabled={Boolean(busyApplication)} onClick={() => setEditingApplication(editingApplication?.id === app.applicationId ? null : { id: app.applicationId, values: { ratePerMinute: app.ratePerMinute, burst: app.burst, dailyLimit: app.dailyLimit, maxPending: app.maxPending, webhookUrl: app.webhookUrl ?? "" } })} className="rounded-lg border border-line px-3 py-2 text-xs font-medium hover:bg-[#fafbf9] disabled:opacity-50">{editingApplication?.id === app.applicationId ? "Close settings" : "Edit settings"}</button><button type="button" disabled={Boolean(busyApplication)} onClick={() => { setKeyPasswordFor(keyPasswordFor === app.applicationId ? "" : app.applicationId); setKeyPassword(""); setKeyPasswordError(""); }} className="rounded-lg border border-line px-3 py-2 text-xs font-medium hover:bg-[#fafbf9] disabled:opacity-50">Show keys…</button><button type="button" disabled={Boolean(busyApplication)} onClick={() => { setRestoreKeyFor(restoreKeyFor === app.applicationId ? "" : app.applicationId); setRestoreKeyValue(""); setRestorePassword(""); }} className="rounded-lg border border-line px-3 py-2 text-xs font-medium hover:bg-[#fafbf9] disabled:opacity-50">Restore legacy API key</button>{app.hasApiKey && <button type="button" disabled={Boolean(busyApplication)} onClick={() => void revokeCredential(app.applicationId)} className="rounded-lg px-3 py-2 text-xs font-medium text-failed hover:bg-failed/5 disabled:opacity-50">Revoke API key</button>}<button type="button" disabled={Boolean(busyApplication)} onClick={(event) => openDeleteConfirmation(app.applicationId, event.currentTarget)} className="rounded-lg px-3 py-2 text-xs font-medium text-failed hover:bg-failed/5 disabled:opacity-50">Delete</button></span></div>
          {keyPasswordFor === app.applicationId && <form onSubmit={(event) => { event.preventDefault(); void revealKeys(app.applicationId); }} className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-[#fafbf9] p-4"><label className="min-w-56 flex-1 text-xs font-medium text-ink/65">Confirm admin password<input required autoComplete="current-password" type="password" className={field} value={keyPassword} onChange={(event) => setKeyPassword(event.target.value)} /></label><button type="submit" disabled={Boolean(busyApplication) || !keyPassword} className="rounded-lg bg-[#143d35] px-3.5 py-2.5 text-xs font-semibold text-white disabled:opacity-50">{busyApplication === app.applicationId ? "Verifying…" : "Verify and show keys"}</button>{keyPasswordError && <p role="alert" className="w-full text-xs text-failed">{keyPasswordError}</p>}<p className="w-full text-xs text-ink/50">The API key is retrieved without changing it when encrypted storage is available. Hash-only legacy keys must be replaced once because their original value cannot be recovered.</p></form>}
          {restoreKeyFor === app.applicationId && <form onSubmit={(event) => void restoreLegacyKey(event, app.applicationId)} className="mt-4 grid gap-3 rounded-lg border border-line bg-[#fafbf9] p-4 sm:grid-cols-2"><label className="text-xs font-medium text-ink/65">Existing API key from the third-party app<input required type="password" autoComplete="off" className={field} value={restoreKeyValue} onChange={(event) => setRestoreKeyValue(event.target.value)} /></label><label className="text-xs font-medium text-ink/65">Confirm admin password<input required type="password" autoComplete="current-password" className={field} value={restorePassword} onChange={(event) => setRestorePassword(event.target.value)} /></label><div className="sm:col-span-2"><button type="submit" disabled={Boolean(busyApplication)} className="rounded-lg border border-failed/30 px-3.5 py-2.5 text-xs font-semibold text-failed disabled:opacity-50">Restore this API key</button><p className="mt-2 text-xs text-ink/50">Paste the key already configured in the legacy third-party app. This replaces the gateway’s current key for this application.</p></div></form>}
          {editingApplication?.id === app.applicationId && <form onSubmit={(event) => void saveApplication(event, app.applicationId)} className="mt-4 grid gap-3 rounded-lg border border-line bg-[#fafbf9] p-4 sm:grid-cols-2 lg:grid-cols-3"><label className="text-xs font-medium text-ink/65">Requests per minute<input required min={1} max={1000} type="number" className={field} value={editingApplication.values.ratePerMinute} onChange={(event) => setEditingApplication({ ...editingApplication, values: { ...editingApplication.values, ratePerMinute: Number(event.target.value) } })} /></label><label className="text-xs font-medium text-ink/65">Burst limit<input required min={1} max={1000} type="number" className={field} value={editingApplication.values.burst} onChange={(event) => setEditingApplication({ ...editingApplication, values: { ...editingApplication.values, burst: Number(event.target.value) } })} /></label><label className="text-xs font-medium text-ink/65">Daily SMS limit<input required min={1} max={100000} type="number" className={field} value={editingApplication.values.dailyLimit} onChange={(event) => setEditingApplication({ ...editingApplication, values: { ...editingApplication.values, dailyLimit: Number(event.target.value) } })} /></label><label className="text-xs font-medium text-ink/65">Maximum pending requests<input required min={1} max={10000} type="number" className={field} value={editingApplication.values.maxPending} onChange={(event) => setEditingApplication({ ...editingApplication, values: { ...editingApplication.values, maxPending: Number(event.target.value) } })} /></label><label className="text-xs font-medium text-ink/65 sm:col-span-2">Webhook URL<input type="url" className={field} placeholder="https://example.com/webhook" value={editingApplication.values.webhookUrl} onChange={(event) => setEditingApplication({ ...editingApplication, values: { ...editingApplication.values, webhookUrl: event.target.value } })} /><span className="mt-1 block font-normal text-ink/45">Changing this URL keeps the existing webhook signing key.</span></label><div className="flex items-end"><button type="submit" disabled={Boolean(busyApplication)} className="rounded-lg bg-[#143d35] px-3.5 py-2.5 text-xs font-semibold text-white disabled:opacity-50">{busyApplication === app.applicationId ? "Saving…" : "Save application settings"}</button></div></form>}
        </li>)}</ul> : !error && <p className="px-6 py-6 text-sm text-ink/50">No applications have been added.</p>}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-white p-6">
        <div><h2 className="font-semibold">SIM subscription and load</h2><p className="mt-1 text-sm text-ink/55">Manage reload dates, balances, reminders, and subscription history.</p></div>
        <Link href="/subscriptions" className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium text-ink/70 transition hover:border-sent/40 hover:bg-[#f8fbf9]">Open SIM subscription</Link>
      </section>
    </div>
  );
}
