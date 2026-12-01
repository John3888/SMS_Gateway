"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { login } from "@/services/auth.service";

const inputClass = "mt-1 w-full rounded-md border border-line bg-white px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-sent/40";

export default function Login() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(username, password);
      const requestedPath = new URLSearchParams(window.location.search).get("next") ?? "/";
      const destination = requestedPath.startsWith("/") && !requestedPath.startsWith("//") ? requestedPath : "/";
      router.replace(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed.");
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-[calc(100vh-4rem)] place-items-center">
      <div className="w-full max-w-md space-y-6">
        <header>
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
            <span className="h-2.5 w-2.5 rounded-full bg-sent" aria-hidden />
            SMS Gateway
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Sign in to your dashboard</h1>
          <p className="mt-1 text-sm text-ink/60">Use your gateway administrator credentials to continue.</p>
        </header>

        <form onSubmit={signIn} className="space-y-4 rounded-lg border border-line bg-white p-5 sm:p-6">
          <label className="block text-sm">Username
            <input autoComplete="username" autoFocus required className={inputClass} value={username} onChange={(event) => setUsername(event.target.value)} />
          </label>
          <label className="block text-sm">Password
            <input type="password" autoComplete="current-password" required className={inputClass} value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          {error && <p role="alert" className="rounded-md bg-failed/10 px-3 py-2 text-sm text-failed">{error}</p>}
          <button disabled={submitting} className="w-full rounded-md bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-ink/90 disabled:cursor-wait disabled:opacity-70">
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
