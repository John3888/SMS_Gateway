import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";

dotenv.config({ quiet: true });
const { prisma: db } = await import("../src/config/prismaClient.js");
const { loadConfig } = await import("../src/config/env.js");
const { encryptApiToken, encryptWebhookSecret } = await import("../src/modules/applications/secrets.js");

try {
  const config = loadConfig();
  const legacy = config.apps.filter((application) => application.key);
  for (const application of config.apps) {
    const existingConfig = await db.gatewayApplication.findUnique({ where: { id: application.id } });
    if (!existingConfig || !existingConfig.managed) {
      const encrypted = application.webhook?.secret ? encryptWebhookSecret(application.webhook.secret, config.appSecretEncryptionKey) : null;
      await db.gatewayApplication.upsert({
        where: { id: application.id },
        create: {
          id: application.id, ratePerMinute: application.rate_per_minute, burst: application.burst,
          dailyLimit: application.daily_limit, maxPending: application.max_pending,
          webhookUrl: application.webhook?.url ?? null, webhookSecretCipher: encrypted?.cipher ?? null,
          webhookSecretIv: encrypted?.iv ?? null, webhookSecretTag: encrypted?.tag ?? null, managed: true,
        },
        update: {
          ratePerMinute: application.rate_per_minute, burst: application.burst,
          dailyLimit: application.daily_limit, maxPending: application.max_pending,
          webhookUrl: application.webhook?.url ?? null, webhookSecretCipher: encrypted?.cipher ?? null,
          webhookSecretIv: encrypted?.iv ?? null, webhookSecretTag: encrypted?.tag ?? null, managed: true,
        },
      });
    }
    if (application.key) {
      const tokenHash = createHash("sha256").update(application.key).digest("hex");
      const existing = await db.applicationCredential.findUnique({ where: { tokenHash } });
      const encryptedToken = encryptApiToken(application.key, config.appSecretEncryptionKey);
      if (!existing) await db.applicationCredential.create({ data: { applicationId: application.id, tokenHash, tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag } });
      else if (!existing.tokenCipher) await db.applicationCredential.update({ where: { id: existing.id }, data: { tokenCipher: encryptedToken.cipher, tokenIv: encryptedToken.iv, tokenTag: encryptedToken.tag } });
    }
  }

  if (config.apps.length === 0 && await db.gatewayApplication.count() === 0) {
    const historicalApps = await db.requestRecord.findMany({ distinct: ["application"], select: { application: true } });
    for (const { application } of historicalApps) {
      if (/^[A-Za-z0-9_-]{1,32}$/.test(application)) await db.gatewayApplication.create({ data: { id: application, managed: true } });
    }
  }

  if (config.apps.some((application) => application.key || application.webhook?.secret) && !process.env.APP_KEYS) {
    const keyFile = resolve(process.env.APP_KEYS_FILE || "./app-keys.json");
    const stored = JSON.parse(readFileSync(keyFile, "utf8")) as unknown;
    if (!Array.isArray(stored)) throw new Error("Application key file must contain a JSON array.");
    const sanitized = stored.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const { key: _key, webhook, ...settings } = entry as Record<string, unknown>;
      if (!webhook || typeof webhook !== "object") return settings;
      const { secret: _secret, ...webhookSettings } = webhook as Record<string, unknown>;
      return { ...settings, webhook: webhookSettings };
    });
    writeFileSync(keyFile, JSON.stringify(sanitized, null, 2) + "\n", { mode: 0o600 });
  }

  console.log(`Migrated ${legacy.length} legacy application credential(s).`);
} catch (error) {
  console.error("Application credential migration failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
