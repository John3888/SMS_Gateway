import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prisma as db } from "../../config/prismaClient.js";
import { Router } from "express";
import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import { authenticationRoutes } from "../authentication/authentication.routes.js";
import type { loadAdminConfig } from "../../config/env.js";
import type { SmsJob } from "../sms/sms.types.js";
import type { ApplicationConfig } from "../../types/gateway.types.js";
import type { ApplicationRegistry } from "../applications/application.registry.js";
import { generateApplicationToken, encryptApiToken, decryptApiToken, encryptWebhookSecret, decryptWebhookSecret } from "../applications/secrets.js";
import { validSecret } from "../../config/settings.js";
import { AppError } from "../../middlewares/error.middleware.js";
import { createSubscriptionAdmin } from "./subscriptions.services.js";

function readApplicationInput(body: unknown, globalMaxPending: number) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AppError(400, "Application details are required.");
  const value = body as Record<string, unknown>;
  if (typeof value.id !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(value.id)) throw new AppError(422, "Application ID must use 1–32 letters, numbers, underscores, or hyphens.");
  const integer = (key: string, min: number, max: number, fallback: number) => {
    const candidate = value[key] === undefined ? fallback : value[key];
    if (typeof candidate !== "number" || !Number.isSafeInteger(candidate) || candidate < min || candidate > max) throw new AppError(422, `${key} must be between ${min} and ${max}.`);
    return candidate;
  };
  let webhookUrl: string | null = null;
  if (value.webhookUrl !== undefined && value.webhookUrl !== null && value.webhookUrl !== "") {
    if (typeof value.webhookUrl !== "string") throw new AppError(422, "Webhook URL must be a valid HTTP or HTTPS URL.");
    let url: URL;
    try { url = new URL(value.webhookUrl); } catch { throw new AppError(422, "Webhook URL must be a valid HTTP or HTTPS URL."); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) throw new AppError(422, "Webhook URL must be HTTP or HTTPS and cannot include credentials or a fragment.");
    if (url.href.length > 2048) throw new AppError(422, "Webhook URL cannot exceed 2048 characters.");
    webhookUrl = url.href;
  }
  return {
    id: value.id,
    ratePerMinute: integer("ratePerMinute", 1, 1000, 10),
    burst: integer("burst", 1, 1000, 5),
    dailyLimit: integer("dailyLimit", 1, 100000, 200),
    maxPending: integer("maxPending", 1, globalMaxPending, Math.min(20, globalMaxPending)),
    webhookUrl,
  };
}

function runtimeApplication(row: Awaited<ReturnType<typeof db.gatewayApplication.findMany>>[number], encryptionKey: string, globalMaxPending: number): ApplicationConfig {
  const webhook = row.webhookUrl && row.webhookSecretCipher && row.webhookSecretIv && row.webhookSecretTag
    ? { url: row.webhookUrl, secret: decryptWebhookSecret(row.webhookSecretCipher, row.webhookSecretIv, row.webhookSecretTag, encryptionKey) }
    : undefined;
  return { id: row.id, rate_per_minute: row.ratePerMinute, burst: row.burst, daily_limit: row.dailyLimit, max_pending: Math.min(row.maxPending, globalMaxPending), webhook };
}

export function createAudit(applications: ApplicationRegistry, admin: NonNullable<ReturnType<typeof loadAdminConfig>>, encryptionKey: string, maxPending: number, pruneQueue: () => void, sendSms: (phone: string, message: string, key: string) => SmsJob, server: HttpServer) {
  let pending = Promise.resolve();
  let writeFailed = false;
  const router = Router();
  const authentication = authenticationRoutes(admin);
  const dashboardSocket = new SocketIOServer(server, {
    path: "/socket.io",
    // The browser's polling requests use /socket.io without a trailing slash.
    // Accept that exact path instead of letting Express's API auth middleware
    // treat it as an ordinary request and return 401.
    addTrailingSlash: false,
    serveClient: true,
    cors: {
      credentials: true,
      origin(origin, callback) { callback(null, origin || false); },
    },
    allowRequest(request, callback) {
      const token = request.headers.cookie?.match(/(?:^|;\s*)gateway_session=([a-f0-9]{64})(?:;|$)/)?.[1];
      if (!authentication.isSessionValid(token)) return callback("unauthorized", false);
      const origin = request.headers.origin;
      if (origin) {
        try {
          const originUrl = new URL(origin);
          const forwardedHost = request.headers["x-forwarded-host"];
          const hostHeader = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost)?.split(",")[0]?.trim() || request.headers.host || "";
          const host = new URL(`http://${hostHeader}`).hostname;
          if (originUrl.hostname !== host) return callback("forbidden", false);
        } catch { return callback("forbidden", false); }
      }
      callback(null, true);
    },
  });
  dashboardSocket.use((socket, next) => {
    const token = socket.request.headers.cookie?.match(/(?:^|;\s*)gateway_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const expiresAt = authentication.sessionExpiry(token);
    if (!expiresAt) return next(new Error("unauthorized"));
    socket.data.sessionExpiresAt = expiresAt;
    socket.data.adminSessionId = token;
    next();
  });
  const stopSessionListener = authentication.onSessionEnd((sessionId) => {
    dashboardSocket.in(`admin-session:${sessionId}`).disconnectSockets(true);
  });
  dashboardSocket.on("connection", (socket) => {
    socket.join(["admin-dashboard", `admin-session:${socket.data.adminSessionId}`]);
    const expiryTimer = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.sessionExpiresAt - Date.now()));
    socket.on("disconnect", () => clearTimeout(expiryTimer));
  });
  let summaryTimer: NodeJS.Timeout | undefined;
  function notifyDashboard() {
    if (dashboardSocket.sockets.adapter.rooms.get("admin-dashboard")?.size) {
      if (summaryTimer) clearTimeout(summaryTimer);
      summaryTimer = setTimeout(() => {
        void buildSummary().then((summary) => dashboardSocket.to("admin-dashboard").emit("dashboard:summary", summary))
          .catch((error) => console.error("Dashboard realtime update failed:", error instanceof Error ? error.message : "unknown error"));
      }, 150);
      summaryTimer.unref();
    }
  }
  router.use(authentication.router);
  const subscriptions = createSubscriptionAdmin(sendSms);
  router.use(subscriptions.router);
  router.get("/application-credentials", async (_req, res) => {
    const rows = await db.applicationCredential.findMany({ where: { active: true }, orderBy: { createdAt: "desc" }, select: { applicationId: true, createdAt: true } });
    res.json(applications.list().map(({ id }) => {
      const credential = rows.find((row) => row.applicationId === id);
      return { applicationId: id, active: Boolean(credential), createdAt: credential?.createdAt ?? null };
    }));
  });
  router.post("/application-credentials/:applicationId/rotate", async (req, res) => {
    const applicationId = req.params.applicationId;
    if (!applications.get(applicationId)) throw new AppError(404, "Application is not configured in the gateway.");
    const token = generateApplicationToken(64);
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const encryptedToken = encryptApiToken(token, encryptionKey);
    const now = new Date();
    await db.$transaction(async (tx) => {
      await tx.applicationCredential.updateMany({ where: { applicationId, active: true }, data: { active: false, revokedAt: now } });
      await tx.applicationCredential.create({ data: { applicationId, tokenHash, tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag } });
    });
    res.status(201).json({ applicationId, token });
  });
  router.post("/application-configurations/:applicationId/api-key/restore", async (req, res) => {
    if (!await authentication.verifyCurrentPassword(res.locals.sessionId, req.body?.password)) throw new AppError(401, "Password verification failed.");
    const applicationId = req.params.applicationId;
    if (!applications.get(applicationId)) throw new AppError(404, "Application is not configured in the gateway.");
    const token = req.body?.apiToken;
    if (!validSecret(token)) throw new AppError(422, "Enter a valid legacy API key (32–256 characters).");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const encryptedToken = encryptApiToken(token, encryptionKey);
    await db.$transaction(async (tx) => {
      await tx.applicationCredential.updateMany({ where: { applicationId, active: true }, data: { active: false, revokedAt: new Date() } });
      await tx.applicationCredential.create({ data: { applicationId, tokenHash, tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag } });
    });
    res.sendStatus(204);
  });
  router.post("/application-configurations/:applicationId/reveal-keys", async (req, res) => {
    if (!await authentication.verifyCurrentPassword(res.locals.sessionId, req.body?.password)) throw new AppError(401, "Password verification failed.");
    const applicationId = req.params.applicationId;
    const current = await db.gatewayApplication.findUnique({ where: { id: applicationId } });
    if (!current || !current.enabled) throw new AppError(404, "Application is not configured in the gateway.");

    const credential = await db.applicationCredential.findFirst({ where: { applicationId, active: true }, orderBy: { createdAt: "desc" } });
    let apiToken = credential?.tokenCipher && credential.tokenIv && credential.tokenTag
      ? decryptApiToken(credential.tokenCipher, credential.tokenIv, credential.tokenTag, encryptionKey)
      : null;
    if (!credential) throw new AppError(409, "Generate an API key first.");
    if (!apiToken) {
      // Hash-only legacy keys cannot be recovered; replace them once, then future retrievals are stable.
      apiToken = generateApplicationToken(64);
      const tokenHash = createHash("sha256").update(apiToken).digest("hex");
      const encryptedToken = encryptApiToken(apiToken, encryptionKey);
      await db.$transaction(async (tx) => {
        await tx.applicationCredential.updateMany({ where: { applicationId, active: true }, data: { active: false, revokedAt: new Date() } });
        await tx.applicationCredential.create({ data: { applicationId, tokenHash, tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag } });
      });
    }
    let webhookSecret: string | null;
    if (current.webhookSecretCipher && current.webhookSecretIv && current.webhookSecretTag) {
      webhookSecret = decryptWebhookSecret(current.webhookSecretCipher, current.webhookSecretIv, current.webhookSecretTag, encryptionKey);
    } else webhookSecret = null;
    res.json({ applicationId, apiToken, webhookSecret });
  });
  router.delete("/application-configurations/:applicationId", async (req, res) => {
    const applicationId = req.params.applicationId;
    const current = await db.gatewayApplication.findUnique({ where: { id: applicationId } });
    if (!current) throw new AppError(404, "Application was not found.");
    await db.gatewayApplication.delete({ where: { id: applicationId } });
    applications.delete(applicationId);
    res.sendStatus(204);
  });
  router.delete("/application-credentials/:applicationId", async (req, res) => {
    const applicationId = req.params.applicationId;
    if (!applications.get(applicationId)) throw new AppError(404, "Application is not configured in the gateway.");
    await db.applicationCredential.updateMany({ where: { applicationId, active: true }, data: { active: false, revokedAt: new Date() } });
    res.sendStatus(204);
  });
  router.get("/application-configurations", async (_req, res) => {
    const [rows, credentials] = await Promise.all([
      db.gatewayApplication.findMany({ where: { enabled: true }, orderBy: { id: "asc" } }),
      db.applicationCredential.findMany({ where: { active: true }, select: { applicationId: true } }),
    ]);
    const active = new Set(credentials.map((item) => item.applicationId));
    res.json(rows.map((row) => ({
      applicationId: row.id, ratePerMinute: row.ratePerMinute, burst: row.burst,
      dailyLimit: row.dailyLimit, maxPending: row.maxPending,
      webhookUrl: row.webhookUrl, webhookEnabled: Boolean(row.webhookSecretCipher),
      hasApiKey: active.has(row.id), createdAt: row.createdAt,
    })));
  });
  router.post("/key-generator", async (req, res) => {
    const kind = req.body?.kind;
    if (kind !== "api" && kind !== "webhook") throw new AppError(422, "Choose an API key or webhook key.");
    const length = kind === "api" ? 64 : 32;
    res.status(201).json({ kind, token: generateApplicationToken(length), length });
  });
  router.post("/application-configurations", async (req, res) => {
    const input = readApplicationInput(req.body, maxPending);
    if (applications.get(input.id) || await db.gatewayApplication.findUnique({ where: { id: input.id } })) throw new AppError(409, "An application with this ID already exists.");
    const body = req.body as Record<string, unknown>;
    const apiToken = body.apiKey;
    const webhookSecret = body.webhookSecret;
    if (!validSecret(apiToken) || !validSecret(webhookSecret)) throw new AppError(422, "Paste valid API and webhook keys (32–256 characters) from the key generator.");
    if (apiToken === webhookSecret) throw new AppError(422, "The API key and webhook key must be different.");
    const tokenHash = createHash("sha256").update(apiToken).digest("hex");
    if (await db.applicationCredential.findUnique({ where: { tokenHash } })) throw new AppError(409, "This API key is already registered. Generate a new API key.");
    const encryptedToken = encryptApiToken(apiToken, encryptionKey);
    const encryptedWebhook = encryptWebhookSecret(webhookSecret, encryptionKey);
    const row = await db.$transaction(async (tx) => {
      const application = await tx.gatewayApplication.create({ data: {
        id: input.id, ratePerMinute: input.ratePerMinute, burst: input.burst,
        dailyLimit: input.dailyLimit, maxPending: input.maxPending,
        webhookUrl: input.webhookUrl,
        webhookSecretCipher: encryptedWebhook.cipher,
        webhookSecretIv: encryptedWebhook.iv,
        webhookSecretTag: encryptedWebhook.tag,
        managed: true,
      } });
      await tx.applicationCredential.create({ data: {
        applicationId: input.id, tokenHash,
        tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag,
      } });
      return application;
    });
    applications.set(runtimeApplication(row, encryptionKey, maxPending));
    res.status(201).json({ applicationId: input.id });
  });
  router.put("/application-configurations/:applicationId", async (req, res) => {
    const applicationId = req.params.applicationId;
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) throw new AppError(400, "Application settings are required.");
    const input = readApplicationInput({ ...(req.body as Record<string, unknown>), id: applicationId }, maxPending);
    const current = await db.gatewayApplication.findUnique({ where: { id: applicationId } });
    if (!current || !current.enabled) throw new AppError(404, "Application is not configured in the gateway.");
    const row = await db.gatewayApplication.update({ where: { id: applicationId }, data: {
      ratePerMinute: input.ratePerMinute, burst: input.burst,
      dailyLimit: input.dailyLimit, maxPending: input.maxPending,
      webhookUrl: input.webhookUrl,
      managed: true,
    } });
    applications.set(runtimeApplication(row, encryptionKey, maxPending));
    res.json({ applicationId, webhookSecret: null });
  });
  router.post("/application-configurations/:applicationId/webhook-key/rotate", async (req, res) => {
    const applicationId = req.params.applicationId;
    const current = await db.gatewayApplication.findUnique({ where: { id: applicationId } });
    if (!current || !current.enabled) throw new AppError(404, "Application is not configured in the gateway.");
    const webhookSecret = generateApplicationToken(32);
    const encrypted = encryptWebhookSecret(webhookSecret, encryptionKey);
    const row = await db.gatewayApplication.update({ where: { id: applicationId }, data: {
      webhookSecretCipher: encrypted.cipher, webhookSecretIv: encrypted.iv, webhookSecretTag: encrypted.tag,
    } });
    applications.set(runtimeApplication(row, encryptionKey, maxPending));
    res.json({ applicationId, webhookSecret });
  });
  router.get("/applications", async (_req, res) => {
    const historical = await db.requestRecord.findMany({
      distinct: ["application"],
      select: { application: true },
    });
    res.json(
      [
        ...new Set([
          ...applications.list().map((application) => application.id),
          ...historical.map((item) => item.application),
        ]),
      ].sort(),
    );
  });
  async function buildSummary() {
    const now = new Date();
    const day = 24 * 60 * 60 * 1000;
    const hour = 60 * 60 * 1000;
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const firstDay = new Date(today.getTime() - 6 * day);
    const since24Hours = new Date(now.getTime() - day);
    const firstHour = Math.floor(now.getTime() / hour) - 23;

    await pending;
    const [groups, weeklyGroups, dailyEvents, historicalApps] = await Promise.all([
      db.requestRecord.groupBy({
        by: ["application", "status"],
        where: { created: { gte: since24Hours } },
        _count: { _all: true },
      }),
      db.requestRecord.groupBy({
        by: ["application", "status"],
        where: { created: { gte: firstDay } },
        _count: { _all: true },
      }),
      db.requestEvent.findMany({
        where: {
          at: { gte: firstDay },
          status: { in: ["submitted", "failed", "expired", "cancelled", "unknown"] },
        },
        select: { at: true, status: true },
      }),
      db.requestRecord.findMany({ distinct: ["application"], select: { application: true } }),
    ]);

    const appNames = [...new Set([...applications.list().map((application) => application.id), ...historicalApps.map((item) => item.application)])].sort();
    const aggregate = (rows: typeof groups) => {
      const statsByApp = new Map(appNames.map((application) => [application, { application, requests: 0, sent: 0, failed: 0, pending: 0 }]));
      for (const group of rows) {
        const stats = statsByApp.get(group.application)!;
        const count = group._count._all;
        stats.requests += count;
        if (group.status === "submitted") stats.sent += count;
        else if (["failed", "expired", "cancelled", "unknown"].includes(group.status)) stats.failed += count;
        else stats.pending += count;
      }
      return [...statsByApp.values()];
    };

    const days = Array.from({ length: 7 }, (_, index) => ({
      at: new Date(firstDay.getTime() + index * day).toISOString(), sent: 0, failed: 0,
    }));
    const hours = Array.from({ length: 24 }, (_, index) => ({
      at: new Date((firstHour + index) * hour).toISOString(), sent: 0, failed: 0,
    }));
    for (const event of dailyEvents) {
      const dayIndex = Math.floor((event.at.getTime() - firstDay.getTime()) / day);
      const hourIndex = Math.floor(event.at.getTime() / hour) - firstHour;
      const dayBucket = days[dayIndex];
      const hourBucket = hours[hourIndex];
      if (dayBucket) {
        if (event.status === "submitted") dayBucket.sent++;
        else dayBucket.failed++;
      }
      if (hourBucket) {
        if (event.status === "submitted") hourBucket.sent++;
        else hourBucket.failed++;
      }
    }

    return { generatedAt: now.toISOString(), writeFailed, applications: aggregate(groups), applications7d: aggregate(weeklyGroups), hours, days };
  }
  router.get("/summary", async (_req, res) => res.json(await buildSummary()));
  router.get("/requests", async (req, res) => {
    pruneQueue();
    const application =
      typeof req.query.application === "string"
        ? req.query.application || undefined
        : undefined;
    const page = Number(req.query.page || 0);
    if (!Number.isSafeInteger(page) || page < 0 || page > 100000) {
      res.status(400).json({ error: "Invalid page" });
      return;
    }
    await pending;
    const rows = await db.requestRecord.findMany({
      where: { application },
      orderBy: [{ created: "desc" }, { id: "desc" }],
      skip: page * 50,
      take: 51,
    });
    res.json({ rows: rows.slice(0, 50), more: rows.length > 50, writeFailed });
  });
  router.get("/requests/:id/logs", async (req, res) => {
    await pending;
    res.json(
      await db.requestEvent.findMany({
        where: { requestId: req.params.id },
        orderBy: { id: "asc" },
      }),
    );
  });
  function record(job: SmsJob) {
    const { id, app_id: application, status } = job;
    const updated = new Date(job.updated_at);
    const created = new Date(job.created_at);
    const detail =
      job.error ||
      (job.modem_reference != null
        ? "Modem reference " + job.modem_reference
        : null);
    const events = { create: { status, at: updated, detail } };
    pending = pending
      .then(async () => {
        await db.requestRecord.upsert({
          where: { id },
          create: { id, application, status, created, updated, events },
          update: { status, updated, events },
        });
        notifyDashboard();
      })
      .catch(() => {
        writeFailed = true;
        console.error("Request audit write failed for", id, status);
      });
  }
  return {
    router,
    record,
    processDueAlerts: subscriptions.processDueAlerts,
    async initialize() {
      await authentication.initialize();
      const initialApplications = applications.list();
      for (const application of initialApplications) {
        const encrypted = application.webhook?.secret ? encryptWebhookSecret(application.webhook.secret, encryptionKey) : null;
        let row = await db.gatewayApplication.findUnique({ where: { id: application.id } });
        if (!row) {
          row = await db.gatewayApplication.create({ data: {
            id: application.id, ratePerMinute: application.rate_per_minute, burst: application.burst,
            dailyLimit: application.daily_limit, maxPending: application.max_pending,
            webhookUrl: application.webhook?.url ?? null, webhookSecretCipher: encrypted?.cipher ?? null,
            webhookSecretIv: encrypted?.iv ?? null, webhookSecretTag: encrypted?.tag ?? null, managed: true,
          } });
        } else if (!row.managed) {
          row = await db.gatewayApplication.update({ where: { id: application.id }, data: {
            ratePerMinute: application.rate_per_minute, burst: application.burst,
            dailyLimit: application.daily_limit, maxPending: application.max_pending,
            webhookUrl: application.webhook?.url ?? null, webhookSecretCipher: encrypted?.cipher ?? null,
            webhookSecretIv: encrypted?.iv ?? null, webhookSecretTag: encrypted?.tag ?? null, managed: true,
          } });
        }
        if (application.key) {
          const tokenHash = createHash("sha256").update(application.key).digest("hex");
          const existing = await db.applicationCredential.findUnique({ where: { tokenHash } });
          const encryptedToken = encryptApiToken(application.key, encryptionKey);
          if (!existing) await db.applicationCredential.create({ data: { applicationId: application.id, tokenHash, tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag } });
          else if (!existing.tokenCipher) await db.applicationCredential.update({ where: { id: existing.id }, data: { tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag } });
        }
      }
      if (initialApplications.length === 0 && await db.gatewayApplication.count() === 0) {
        const historicalApps = await db.requestRecord.findMany({ distinct: ["application"], select: { application: true } });
        for (const { application } of historicalApps) {
          if (!/^[A-Za-z0-9_-]{1,32}$/.test(application)) continue;
          await db.gatewayApplication.create({ data: { id: application, managed: true } });
        }
      }
      const rows = await db.gatewayApplication.findMany({ where: { enabled: true } });
      applications.replace(rows.map((row) => runtimeApplication(row, encryptionKey, maxPending)));
      if (initialApplications.some((application) => application.key || application.webhook?.secret)) {
        if (process.env.APP_KEYS) {
          console.warn("Legacy application secrets were migrated into the database. Remove APP_KEYS from backend/.env to delete the cleartext copy.");
        } else {
          const keyFile = resolve(process.env.APP_KEYS_FILE || "./app-keys.json");
          try {
            const stored = JSON.parse(readFileSync(keyFile, "utf8")) as unknown;
            if (Array.isArray(stored)) {
              const sanitized = stored.map((entry) => {
                if (!entry || typeof entry !== "object") return entry;
                const { key: _key, webhook, ...settings } = entry as Record<string, unknown>;
                if (!webhook || typeof webhook !== "object") return settings;
                const { secret: _secret, ...webhookSettings } = webhook as Record<string, unknown>;
                return { ...settings, webhook: webhookSettings };
              });
              writeFileSync(keyFile, JSON.stringify(sanitized, null, 2) + "\n", { mode: 0o600 });
              console.log("Imported legacy application secrets into the database and removed cleartext keys from app-keys.json.");
            }
          } catch (error) {
            console.warn("Legacy app-keys.json tokens remain in the file because automatic cleanup failed:", error instanceof Error ? error.message : "unknown error");
          }
        }
      }
      // A single gateway owns the volatile queue. Outstanding jobs from an earlier process cannot resume.
      const interrupted = await db.requestRecord.findMany({
        where: { status: { in: ["queued", "claimed", "sending"] } },
        select: { id: true },
      });
      for (const { id } of interrupted) {
        const at = new Date();
        await db.requestRecord.update({
          where: { id },
          data: {
            status: "unknown",
            updated: at,
            events: {
              create: {
                status: "unknown",
                at,
                detail: "Gateway restarted before a final result was recorded",
              },
            },
          },
        });
      }
      await subscriptions.initialize();
    },
    async close() {
      await pending;
      if (summaryTimer) clearTimeout(summaryTimer);
      stopSessionListener();
      await new Promise<void>((resolve) => dashboardSocket.close(() => resolve()));
      await db.$disconnect();
    },
  };
}
