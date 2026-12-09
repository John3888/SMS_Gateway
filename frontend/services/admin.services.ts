export class SessionExpired extends Error {}

export async function adminGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return adminRequest<T>(path, { cache: "no-store", signal });
}

export async function adminRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch("/api/admin/" + path, { ...init, cache: "no-store", credentials: "same-origin" });
  if (response.status === 401) throw new SessionExpired("Please sign in.");
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message || body?.error || "Gateway unavailable (" + response.status + ").");
  }
  return response.status === 204 ? undefined as T : response.json();
}
