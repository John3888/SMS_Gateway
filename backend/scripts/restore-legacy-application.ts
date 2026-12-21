import { createHash } from "node:crypto";
import dotenv from "dotenv";

dotenv.config({ quiet: true });
const [{ prisma: db }, { loadConfig }, { encryptApiToken, encryptWebhookSecret }] = await Promise.all([
  import("../src/config/prismaClient.js"),
  import("../src/config/env.js"),
  import("../src/modules/applications/secrets.js"),
]);

try {
  const applicationId = process.argv[2];
  if (!applicationId) throw new Error("Pass the application ID to restore, for example Agent_Commission.");
  const config = loadConfig();
  const legacy = config.apps.find((application) => application.id === applicationId);
  if (!legacy?.key) throw new Error(`No legacy API key was found for ${applicationId}.`);
  if (!legacy.webhook?.url || !legacy.webhook.secret) throw new Error(`No complete legacy webhook configuration was found for ${applicationId}.`);

  const current = await db.gatewayApplication.findUnique({ where: { id: applicationId } });
  if (!current) throw new Error(`Application ${applicationId} is not registered in the database.`);
  const tokenHash = createHash("sha256").update(legacy.key).digest("hex");
  const conflicting = await db.applicationCredential.findUnique({ where: { tokenHash } });
  if (conflicting && conflicting.applicationId !== applicationId) throw new Error("The legacy key is already assigned to another application.");
  const encryptedToken = encryptApiToken(legacy.key, config.appSecretEncryptionKey);
  const encryptedWebhook = encryptWebhookSecret(legacy.webhook.secret, config.appSecretEncryptionKey);

  await db.$transaction(async (tx) => {
    const now = new Date();
    await tx.applicationCredential.updateMany({
      where: { applicationId, active: true },
      data: { active: false, revokedAt: now },
    });
    await tx.applicationCredential.upsert({
      where: { tokenHash },
      create: {
        applicationId,
        tokenHash,
        tokenCipher: encryptedToken.cipher,
        tokenIv: encryptedToken.iv,
        tokenTag: encryptedToken.tag,
      },
      update: {
        active: true,
        revokedAt: null,
        tokenCipher: encryptedToken.cipher,
        tokenIv: encryptedToken.iv,
        tokenTag: encryptedToken.tag,
      },
    });
    await tx.gatewayApplication.update({
      where: { id: applicationId },
      data: {
        webhookUrl: legacy.webhook!.url,
        webhookSecretCipher: encryptedWebhook.cipher,
        webhookSecretIv: encryptedWebhook.iv,
        webhookSecretTag: encryptedWebhook.tag,
      },
    });
  });
  console.log(`Restored legacy API and webhook keys for ${applicationId}. Restart the backend to apply the webhook configuration.`);
} catch (error) {
  console.error("Legacy application key restore failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
