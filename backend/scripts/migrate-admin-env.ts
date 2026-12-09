import { readFileSync, writeFileSync } from "node:fs";
import dotenv from "dotenv";
import { prisma } from "../src/config/prismaClient.js";
import { hashPassword, normalizeUsername, validUsername, verifyPassword, validPassword } from "../src/modules/authentication/passwords.js";

dotenv.config({ quiet: true });

async function main() {
  const path = ".env";
  const source = readFileSync(path, "utf8");
  const values = dotenv.parse(source);
  const username = normalizeUsername(values.ADMIN_USERNAME || "");
  const password = values.ADMIN_PASSWORD || "";
  if (!validUsername(username) || !validPassword(password)) throw new Error("backend/.env must contain a valid ADMIN_USERNAME and ADMIN_PASSWORD before migration.");

  const existing = await prisma.adminUser.findUnique({ where: { username } });
  if (existing) {
    if (!await verifyPassword(password, existing.passwordSalt, existing.passwordHash)) throw new Error("A database account with this username already exists but its password does not match; leaving .env unchanged.");
  } else {
    if (await prisma.adminUser.count() > 0) throw new Error("Admin users already exist. Create or verify an account before removing the .env credentials.");
    await prisma.adminUser.create({ data: { username, ...await hashPassword(password) } });
  }

  const cleaned = source.replace(/^\s*(?:export\s+)?ADMIN_(?:USERNAME|PASSWORD)\s*=.*(?:\r?\n|$)/gm, "");
  writeFileSync(path, cleaned, "utf8");
  console.log(`Migrated '${username}' to the database and removed ADMIN_USERNAME / ADMIN_PASSWORD from backend/.env.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not migrate the admin credentials.");
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
