export async function login(username: string, password: string) {
  let response: Response;
  try {
    response = await fetch("/api/admin/authentication/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ username, password }),
    });
  } catch {
    throw new Error("Could not reach the gateway. Check your connection and try again.");
  }
  if (response.status === 401) throw new Error("Incorrect username or password.");
  if (response.status === 429) throw new Error("Too many attempts. Try again in a minute.");
  if (!response.ok) throw new Error("Gateway unavailable (" + response.status + ").");

  // Confirm that the browser stored and returns the session cookie before leaving login.
  const session = await fetch("/api/admin/authentication/session", {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!session?.ok || !(await session.json()).authenticated) {
    throw new Error("Sign-in was accepted, but the session could not be verified. Please try again.");
  }
}

export async function logout() {
  const response = await fetch("/api/admin/authentication/logout", { method: "POST" });
  if (!response.ok && response.status !== 401) throw new Error("Sign-out failed. Please try again.");
}
