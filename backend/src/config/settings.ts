import type {
  ApplicationConfig,
  GatewayConfig,
  GatewayOptions,
  QueueLimits,
} from "../types/gateway.types.js";

export function integer(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`Invalid ${name}`);
  return parsed;
}

export function validSecret(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 32 &&
    value.length <= 256 &&
    !/^(REPLACE_|YOUR_|COPY_)/.test(value) &&
    !/[\r\n]/.test(value)
  );
}

export function validateConfig(config: GatewayOptions): GatewayConfig {
  if (!validSecret(config.deviceKey))
    throw new Error("Configure a random DEVICE_KEY of at least 32 characters");
  const appSecretEncryptionKey = typeof config.appSecretEncryptionKey === "string" ? config.appSecretEncryptionKey : config.deviceKey;
  if (!validSecret(appSecretEncryptionKey)) throw new Error("Configure a random APP_SECRET_ENCRYPTION_KEY of at least 32 characters");
  if (!Array.isArray(config.apps) || config.apps.length > 32 || (!config.databaseAuth && config.apps.length < 1))
    throw new Error(config.databaseAuth ? "Configure no more than 32 applications" : "Configure 1-32 application keys");
  const input = config.limits || {};
  const limits: QueueLimits = {
    MAX_PENDING: integer(input.MAX_PENDING, 100, 1, 10000, "MAX_PENDING"),
    GLOBAL_SMS_PER_MINUTE: integer(
      input.GLOBAL_SMS_PER_MINUTE,
      12,
      1,
      1000,
      "GLOBAL_SMS_PER_MINUTE",
    ),
    GLOBAL_SMS_BURST: integer(input.GLOBAL_SMS_BURST, 10, 1, 1000, "GLOBAL_SMS_BURST"),
    MAX_COMPLETED: integer(input.MAX_COMPLETED, 200, 1, 10000, "MAX_COMPLETED"),
    HISTORY_TTL_SECONDS: integer(input.HISTORY_TTL_SECONDS, 900, 30, 86400, "HISTORY_TTL_SECONDS"),
  };
  const apps = config.apps.map((value: unknown): ApplicationConfig => {
    if (!value || typeof value !== "object")
      throw new Error("Application configuration is invalid");
    const app = value as Record<string, unknown>;
    if (
      typeof app.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,32}$/.test(app.id) ||
      (app.key === undefined ? !config.databaseAuth : (!validSecret(app.key) || app.key === config.deviceKey))
    )
      throw new Error("Application ids/keys must be valid and distinct from DEVICE_KEY");
    let webhook: ApplicationConfig["webhook"];
    if (app.webhook !== undefined) {
      const hook = app.webhook as Record<string, unknown> | null;
      const url = typeof hook?.url === "string" ? URL.parse(hook.url) : null;
      const secret = hook?.secret;
      if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash ||
          (secret === undefined ? !config.databaseAuth : (!validSecret(secret) || secret === app.key || secret === config.deviceKey)))
        throw new Error("Configure a webhook URL and a separate random signing secret for " + app.id);
      webhook = { url: url.href, secret: typeof secret === "string" ? secret : undefined };
    }
    return {
      ...app,
      webhook,
      id: app.id,
      key: typeof app.key === "string" ? app.key : undefined,
      rate_per_minute: integer(app.rate_per_minute, 10, 1, 1000, "rate_per_minute"),
      burst: integer(app.burst, 5, 1, 1000, "burst"),
      daily_limit: integer(app.daily_limit, 200, 1, 100000, "daily_limit"),
      max_pending: integer(
        app.max_pending,
        Math.min(20, limits.MAX_PENDING),
        1,
        limits.MAX_PENDING,
        "max_pending",
      ),
    };
  });
  const configuredKeys = apps.map((app) => app.key).filter((key): key is string => Boolean(key));
  if (new Set(apps.map((app) => app.id)).size !== apps.length || new Set(configuredKeys).size !== configuredKeys.length)
    throw new Error("Each application needs a unique id and key");
  return { ...config, databaseAuth: Boolean(config.databaseAuth), deviceKey: config.deviceKey, appSecretEncryptionKey, apps, limits };
}
