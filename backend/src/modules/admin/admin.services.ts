import { prisma as db } from "../../config/prismaClient.js";
import { Router } from "express";
import { authenticationRoutes } from "../authentication/authentication.routes.js";
import type { loadAdminConfig } from "../../config/env.js";
import type { SmsJob } from "../sms/sms.types.js";
import { createSubscriptionAdmin } from "./subscriptions.services.js";

export function createAudit(applications: string[], admin: NonNullable<ReturnType<typeof loadAdminConfig>>, pruneQueue: () => void, sendSms: (phone: string, message: string, key: string) => SmsJob) {
  let pending = Promise.resolve();
  let writeFailed = false;
  const router = Router();
  const authentication = authenticationRoutes(admin);
  router.use(authentication.router);
  const subscriptions = createSubscriptionAdmin(sendSms);
  router.use(subscriptions.router);
  router.get("/applications", async (_req, res) => {
    const historical = await db.requestRecord.findMany({
      distinct: ["application"],
      select: { application: true },
    });
    res.json(
      [
        ...new Set([
          ...applications,
          ...historical.map((item) => item.application),
        ]),
      ].sort(),
    );
  });
  router.get("/summary", async (_req, res) => {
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

    const appNames = [...new Set([...applications, ...historicalApps.map((item) => item.application)])].sort();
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

    res.json({ generatedAt: now.toISOString(), writeFailed, applications: aggregate(groups), applications7d: aggregate(weeklyGroups), hours, days });
  });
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
      await db.$disconnect();
    },
  };
}
