import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { integer, validateConfig } from "./settings.js";
import type { GatewayConfig } from "../types/gateway.types.js";
export { validateConfig } from "./settings.js";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  let apps: unknown;
  try {
    const keyFile = resolve(env.APP_KEYS_FILE || "./app-keys.json");
    if (env.APP_KEYS) apps = JSON.parse(env.APP_KEYS);
    else if (existsSync(keyFile)) apps = JSON.parse(readFileSync(keyFile, "utf8"));
    else if (env.DATABASE_URL) apps = [];
    else throw new Error("No application configuration file");
  } catch {
    throw new Error(
      "Configure APP_KEYS JSON or APP_KEYS_FILE; run npm run setup for a new installation",
    );
  }
  if (env.DATABASE_URL && !env.APP_SECRET_ENCRYPTION_KEY) throw new Error("Configure APP_SECRET_ENCRYPTION_KEY; run npm run setup to generate it.");
  return validateConfig({
    host: env.HOST || "127.0.0.1",
    port: integer(env.PORT, 8500, 1, 65535, "PORT"),
    apps,
    databaseAuth: Boolean(env.DATABASE_URL),
    deviceKey: env.DEVICE_KEY,
    appSecretEncryptionKey: env.APP_SECRET_ENCRYPTION_KEY || env.DEVICE_KEY,
    limits: {
      MAX_PENDING: env.MAX_PENDING,
      GLOBAL_SMS_PER_MINUTE: env.GLOBAL_SMS_PER_MINUTE,
      GLOBAL_SMS_BURST: env.GLOBAL_SMS_BURST,
      MAX_COMPLETED: env.MAX_COMPLETED,
      HISTORY_TTL_SECONDS: env.HISTORY_TTL_SECONDS,
    },
  });
}

export function loadAdminConfig(env: NodeJS.ProcessEnv = process.env) {
  const { DATABASE_URL, ADMIN_USERNAME, ADMIN_PASSWORD } = env;
  if (!DATABASE_URL) return null;
  const bootstrapUsername = ADMIN_USERNAME?.trim() || null;
  const bootstrapPassword = ADMIN_PASSWORD || null;
  if ((bootstrapUsername && !bootstrapPassword) || (!bootstrapUsername && bootstrapPassword) || (bootstrapPassword && bootstrapPassword.length < 12))
    throw new Error("For one-time admin migration, set both ADMIN_USERNAME and ADMIN_PASSWORD (12 or more characters), or remove both after creating a database user.");
  return {
    bootstrapUsername,
    bootstrapPassword,
    secureCookie: env.ADMIN_COOKIE_SECURE !== "false",
  };
}
