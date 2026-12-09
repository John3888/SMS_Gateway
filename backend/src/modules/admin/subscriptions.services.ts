import { randomUUID } from "node:crypto";
import express, { Router } from "express";
import { prisma as db } from "../../config/prismaClient.js";
import { AppError } from "../../middlewares/error.middleware.js";
import type { SmsJob } from "../sms/sms.types.js";

type SaveSubscription = {
  startDate: string; durationDays: number; smsTotal: number; smsRemaining: number;
  warnDays: number; warnBelowPercent: number; unlimited: boolean; alertPhone: string;
};
const kinds = ["warn_before", "day_before"] as const;

function readInput(body: unknown): SaveSubscription {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AppError(400, "Subscription details are required.");
  const value = body as Record<string, unknown>;
  const int = (key: string, min: number, max: number) => {
    const n = value[key];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max) throw new AppError(422, `${key} must be between ${min} and ${max}.`);
    return n;
  };
  if (typeof value.startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.startDate) || Number.isNaN(Date.parse(`${value.startDate}T00:00:00Z`)) || new Date(`${value.startDate}T00:00:00Z`).toISOString().slice(0, 10) !== value.startDate) throw new AppError(422, "Enter a valid reload date.");
  if (typeof value.unlimited !== "boolean") throw new AppError(422, "unlimited must be true or false.");
  if (typeof value.alertPhone !== "string" || !/^\+[1-9]\d{7,14}$/.test(value.alertPhone)) throw new AppError(422, "Alert phone must use international format, for example +639171234567.");
  const smsTotal = int("smsTotal", 0, 1000000000);
  const smsRemaining = int("smsRemaining", 0, 1000000000);
  if (!value.unlimited && (smsTotal < 1 || smsRemaining > smsTotal)) throw new AppError(422, "SMS remaining must not exceed the included SMS allowance.");
  return {
    startDate: value.startDate, durationDays: int("durationDays", 1, 3650), smsTotal,
    smsRemaining, warnDays: int("warnDays", 0, 3650), warnBelowPercent: int("warnBelowPercent", 0, 100),
    unlimited: value.unlimited, alertPhone: value.alertPhone,
  };
}

function plannedAlerts(startDate: Date, durationDays: number, warnDays: number) {
  const expiry = new Date(startDate);
  expiry.setUTCDate(expiry.getUTCDate() + durationDays);
  const plan: { kind: string; scheduledAt: Date }[] = [];
  const atNineUtc = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 9));
  if (warnDays > 0 && warnDays !== 1) {
    const warning = new Date(expiry);
    warning.setUTCDate(warning.getUTCDate() - warnDays);
    plan.push({ kind: kinds[0], scheduledAt: atNineUtc(warning) });
  }
  const dayBefore = new Date(expiry);
  dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
  plan.push({ kind: kinds[1], scheduledAt: atNineUtc(dayBefore) });
  return plan;
}

export function createSubscriptionAdmin(sendSms: (phone: string, message: string, key: string) => SmsJob) {
  const router = Router();
  router.use(express.json({ limit: "8kb" }));

  router.get("/subscriptions", async (_req, res) => {
    const [current, history] = await Promise.all([
      db.subscription.findFirst({ where: { status: "active" }, orderBy: { createdAt: "desc" }, include: { alerts: { orderBy: { scheduledAt: "asc" } } } }),
      db.subscription.findMany({ where: { status: "superseded" }, orderBy: { startDate: "desc" }, include: { alerts: { orderBy: { scheduledAt: "asc" } } } }),
    ]);
    res.json({ current, history });
  });

  router.put("/subscriptions", async (req, res) => {
    const input = readInput(req.body);
    const startDate = new Date(`${input.startDate}T00:00:00.000Z`);
    const data = {
      startDate, durationDays: input.durationDays, smsTotal: input.smsTotal, smsRemaining: input.smsRemaining,
      warnDays: input.warnDays, warnBelowPercent: input.warnBelowPercent, unlimited: input.unlimited, alertPhone: input.alertPhone,
    };
    const active = await db.subscription.findFirst({ where: { status: "active" }, orderBy: { createdAt: "desc" } });
    const subscription = await db.$transaction(async (tx) => {
      if (active && active.startDate.toISOString().slice(0, 10) === input.startDate) {
        return tx.subscription.update({ where: { id: active.id }, data });
      }
      await tx.subscription.updateMany({ where: { status: "active" }, data: { status: "superseded" } });
      if (active) await tx.subscriptionAlert.updateMany({ where: { subscriptionId: active.id, status: { in: ["pending", "failed"] } }, data: { status: "skipped", error: "Subscription was replaced before this reminder was due." } });
      return tx.subscription.create({ data });
    });

    const planned = plannedAlerts(startDate, input.durationDays, input.warnDays);
    for (const item of planned) {
      const where = { subscriptionId_kind: { subscriptionId: subscription.id, kind: item.kind } };
      const existing = await db.subscriptionAlert.findUnique({ where });
      if (!existing) await db.subscriptionAlert.create({ data: { subscriptionId: subscription.id, ...item } });
      else if (["pending", "failed"].includes(existing.status)) await db.subscriptionAlert.update({ where: { id: existing.id }, data: { status: "pending", scheduledAt: item.scheduledAt, jobId: null, error: null } });
    }
    await db.subscriptionAlert.deleteMany({ where: { subscriptionId: subscription.id, kind: { notIn: planned.map((item) => item.kind) }, status: { in: ["pending", "failed"] } } });
    res.json(await db.subscription.findUnique({ where: { id: subscription.id }, include: { alerts: { orderBy: { scheduledAt: "asc" } } } }));
  });

  async function processDueAlerts() {
    const now = new Date();
    const finished = await db.subscriptionAlert.findMany({ where: { status: "queued", jobId: { not: null } } });
    for (const alert of finished) {
      const job = await db.requestRecord.findUnique({ where: { id: alert.jobId! }, select: { status: true, updated: true } });
      if (!job || ["queued", "claimed", "sending"].includes(job.status)) continue;
      if (job.status === "submitted") {
        await db.subscriptionAlert.update({ where: { id: alert.id }, data: { status: "sent", sentAt: job.updated, error: null } });
      } else {
        await db.subscriptionAlert.update({ where: { id: alert.id }, data: { status: "failed", error: `SMS job ${job.status}; retry scheduled`, scheduledAt: new Date(now.getTime() + 5 * 60_000) } });
      }
    }
    const due = await db.subscriptionAlert.findMany({
      where: { status: { in: ["pending", "failed"] }, scheduledAt: { lte: now }, subscription: { status: "active" } },
      include: { subscription: true }, orderBy: { scheduledAt: "asc" }, take: 20,
    });
    for (const alert of due) {
      const claimed = await db.subscriptionAlert.updateMany({ where: { id: alert.id, status: { in: ["pending", "failed"] } }, data: { status: "dispatching", attempts: { increment: 1 }, error: null } });
      if (!claimed.count) continue;
      const expires = new Date(alert.subscription.startDate);
      expires.setUTCDate(expires.getUTCDate() + alert.subscription.durationDays);
      const dateText = expires.toISOString().slice(0, 10);
      const suffix = alert.kind === "day_before" ? "This is your final reminder." : "Your configured renewal reminder is due.";
      const key = `sub_${alert.subscriptionId.replaceAll("-", "").slice(0, 24)}_${alert.kind}_${alert.attempts + 1}`;
      try {
        const job = sendSms(alert.subscription.alertPhone, `SMS gateway reminder: your SIM subscription expires on ${dateText}. ${suffix} Please reload the SIM.`, key);
        await db.subscriptionAlert.update({ where: { id: alert.id }, data: { status: "queued", jobId: job.id, error: null } });
      } catch (error) {
        await db.subscriptionAlert.update({ where: { id: alert.id }, data: { status: "failed", scheduledAt: new Date(now.getTime() + 5 * 60_000), error: error instanceof Error ? error.message.slice(0, 390) : "Could not enqueue reminder" } });
      }
    }
  }

  return {
    router,
    async initialize() {
      await db.subscriptionAlert.updateMany({ where: { status: "dispatching" }, data: { status: "pending" } });
      await processDueAlerts();
    },
    processDueAlerts,
  };
}
