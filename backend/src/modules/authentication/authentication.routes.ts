import { randomBytes } from "node:crypto";
import express, { Router } from "express";
import { prisma as db } from "../../config/prismaClient.js";
import type { loadAdminConfig } from "../../config/env.js";
import { hashPassword, normalizeUsername, validUsername, verifyPassword } from "./passwords.js";

const lifetime = 8 * 60 * 60 * 1000;
const cookieName = "gateway_session";
const dummySalt = Buffer.alloc(16);
const dummyHash = Buffer.alloc(64);

export function authenticationRoutes(admin: NonNullable<ReturnType<typeof loadAdminConfig>>) {
  const router = Router();
  const sessions = new Map<string, { expires: number; username: string }>();
  const reauthFailures = new Map<string, { count: number; resetAt: number }>();
  const sessionEndListeners = new Set<(sessionId: string) => void>();
  const endSession = (sessionId: string) => {
    if (!sessions.delete(sessionId)) return;
    reauthFailures.delete(sessionId);
    for (const listener of sessionEndListeners) listener(sessionId);
  };
  const cookie = { httpOnly: true, sameSite: "strict" as const, secure: admin.secureCookie, path: "/" };
  const legacyCookie = { ...cookie, path: "/api/admin" };
  let failures = 0;
  let windowEnd = 0;

  router.post("/authentication/login", express.json({ limit: "2kb" }), async (req, res) => {
    const now = Date.now();
    if (now >= windowEnd) { failures = 0; windowEnd = now + 60000; }
    if (failures >= 15) { res.set("Retry-After", String(Math.ceil((windowEnd - now) / 1000))).sendStatus(429); return; }
    const body = req.body;
    if (typeof body?.username !== "string" || typeof body.password !== "string" || body.password.length > 1024) {
      failures++; res.sendStatus(401); return;
    }
    const username = normalizeUsername(body.username);
    const user = validUsername(username) ? await db.adminUser.findUnique({ where: { username } }) : null;
    const matches = await verifyPassword(body.password, user?.passwordSalt ?? dummySalt.toString("hex"), user?.passwordHash ?? dummyHash.toString("hex"));
    if (!user?.isActive || !matches) { failures++; res.sendStatus(401); return; }

    for (const [id, session] of sessions) if (session.expires <= now) endSession(id);
    if (sessions.size >= 128) endSession(sessions.keys().next().value!);
    const token = randomBytes(32).toString("hex");
    sessions.set(token, { expires: now + lifetime, username });
    res.clearCookie(cookieName, legacyCookie).cookie(cookieName, token, { ...cookie, maxAge: lifetime }).sendStatus(204);
  });

  router.use((req, res, next) => {
    const token = req.headers.cookie?.match(/(?:^|;\s*)gateway_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const session = token ? sessions.get(token) : undefined;
    if (!token || !session || session.expires <= Date.now()) { if (token) sessions.delete(token); }
    else { res.locals.sessionId = token; res.locals.adminUsername = session.username; }
    next();
  });
  router.get("/authentication/session", (_req, res) => {
    const sessionId = res.locals.sessionId as string | undefined;
    const session = sessionId ? sessions.get(sessionId) : undefined;
    if (session && session.expires > Date.now()) res.cookie(cookieName, sessionId!, { ...cookie, maxAge: session.expires - Date.now() });
    res.json({ authenticated: Boolean(session && session.expires > Date.now()) });
  });
  router.use((_req, res, next) => res.locals.sessionId ? next() : res.sendStatus(401));
  router.post("/authentication/logout", (_req, res) => {
    endSession(res.locals.sessionId);
    res.clearCookie(cookieName, legacyCookie).clearCookie(cookieName, cookie).sendStatus(204);
  });
  return {
    router,
    isSessionValid(sessionId: string | undefined) {
      const session = sessionId ? sessions.get(sessionId) : undefined;
      return Boolean(session && session.expires > Date.now());
    },
    onSessionEnd(listener: (sessionId: string) => void) {
      sessionEndListeners.add(listener);
      return () => sessionEndListeners.delete(listener);
    },
    sessionExpiry(sessionId: string | undefined) {
      const session = sessionId ? sessions.get(sessionId) : undefined;
      return session && session.expires > Date.now() ? session.expires : null;
    },
    async verifyCurrentPassword(sessionId: string | undefined, password: unknown) {
      if (!sessionId || typeof password !== "string" || password.length > 1024) return false;
      const session = sessions.get(sessionId);
      if (!session || session.expires <= Date.now()) return false;
      const now = Date.now();
      const failures = reauthFailures.get(sessionId);
      if (failures && failures.resetAt <= now) reauthFailures.delete(sessionId);
      else if (failures && failures.count >= 5) return false;
      const user = await db.adminUser.findUnique({ where: { username: session.username } });
      const matches = Boolean(user?.isActive && await verifyPassword(password, user.passwordSalt, user.passwordHash));
      if (matches) reauthFailures.delete(sessionId);
      else {
        const current = reauthFailures.get(sessionId);
        reauthFailures.set(sessionId, { count: current && current.resetAt > now ? current.count + 1 : 1, resetAt: current && current.resetAt > now ? current.resetAt : now + 60000 });
      }
      return matches;
    },
    async initialize() {
      const count = await db.adminUser.count();
      if (count === 0 && admin.bootstrapUsername && admin.bootstrapPassword) {
        const username = normalizeUsername(admin.bootstrapUsername);
        if (!validUsername(username)) throw new Error("ADMIN_USERNAME must be 1-191 characters and contain no control characters.");
        const password = await hashPassword(admin.bootstrapPassword);
        await db.adminUser.create({ data: { username, ...password } });
        console.warn(`Imported the initial admin account '${username}' into the database. Remove ADMIN_USERNAME and ADMIN_PASSWORD from backend/.env now.`);
      } else if (count === 0) console.warn("No admin users exist. Run 'npm run admin:create' from backend to create the first account.");
      else if (admin.bootstrapUsername || admin.bootstrapPassword) console.warn("Admin login now uses database accounts. Remove the unused ADMIN_USERNAME and ADMIN_PASSWORD settings from backend/.env.");
      admin.bootstrapPassword = null;
      delete process.env.ADMIN_USERNAME;
      delete process.env.ADMIN_PASSWORD;
    },
  };
}
