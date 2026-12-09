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
  const sessions = new Map<string, number>();
  const cookie = { httpOnly: true, sameSite: "strict" as const, secure: admin.secureCookie, path: "/api/admin" };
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

    for (const [id, expires] of sessions) if (expires <= now) sessions.delete(id);
    if (sessions.size >= 128) sessions.delete(sessions.keys().next().value!);
    const token = randomBytes(32).toString("hex");
    sessions.set(token, now + lifetime);
    res.cookie(cookieName, token, { ...cookie, maxAge: lifetime }).sendStatus(204);
  });

  router.use((req, res, next) => {
    const token = req.headers.cookie?.match(/(?:^|;\s*)gateway_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (!token || (sessions.get(token) ?? 0) <= Date.now()) { if (token) sessions.delete(token); }
    else res.locals.sessionId = token;
    next();
  });
  router.get("/authentication/session", (_req, res) => res.json({ authenticated: Boolean(res.locals.sessionId) }));
  router.use((_req, res, next) => res.locals.sessionId ? next() : res.sendStatus(401));
  router.post("/authentication/logout", (_req, res) => {
    sessions.delete(res.locals.sessionId);
    res.clearCookie(cookieName, cookie).sendStatus(204);
  });
  return {
    router,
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
