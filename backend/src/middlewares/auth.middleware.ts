import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { prisma as db } from "../config/prismaClient.js";
import type { GatewayConfig } from "../types/gateway.types.js";
import type { ApplicationRegistry } from "../modules/applications/application.registry.js";
import { validSecret } from "../config/settings.js";
import { AppError } from "./error.middleware.js";

const digest = (value: string) => createHash("sha256").update(value).digest();

export function matchesToken(header: string | undefined, key: string): boolean {
  return typeof header === "string" && timingSafeEqual(digest(header), digest(`Bearer ${key}`));
}

export function requireApplication(config: GatewayConfig, registry: ApplicationRegistry, databaseAuth = false): RequestHandler {
  return (req, res, next) => {
    const header = req.get("Authorization");
    if (databaseAuth) {
      const rawToken = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!validSecret(rawToken)) return next(new AppError(401, "Invalid application token"));
      const tokenHash = createHash("sha256").update(rawToken).digest("hex");
      void db.applicationCredential.findUnique({ where: { tokenHash } }).then((credential) => {
        const application = credential?.active ? registry.get(credential.applicationId) : undefined;
        if (!application) return next(new AppError(401, "Invalid application token"));
        res.locals.application = application;
        next();
      }).catch(next);
      return;
    }
    const application = config.apps.find((candidate) => candidate.key && matchesToken(header, candidate.key));
    if (!application) return next(new AppError(401, "Invalid application token"));
    res.locals.application = application;
    next();
  };
}
