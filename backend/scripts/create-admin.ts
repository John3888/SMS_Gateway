import dotenv from "dotenv";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { prisma } from "../src/config/prismaClient.js";
import { hashPassword, normalizeUsername, validPassword, validUsername } from "../src/modules/authentication/passwords.js";

dotenv.config({ quiet: true });

function readSecret(prompt: string): Promise<string> {
  if (!stdin.isTTY || !stdin.setRawMode) return Promise.reject(new Error("Run this command in an interactive terminal so the password can be hidden."));
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = (error?: Error) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdout.write("\n");
      error ? reject(error) : resolve(value);
    };
    const onData = (chunk: Buffer) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") { finish(new Error("Cancelled.")); return; }
        if (character === "\r" || character === "\n") { finish(); return; }
        if (character === "\u007f" || character === "\b") {
          const chars = Array.from(value);
          if (chars.length) { chars.pop(); value = chars.join(""); stdout.write("\b \b"); }
        } else if (character >= " ") { value += character; stdout.write("*"); }
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const terminal = createInterface({ input: stdin, output: stdout });
  try {
    const username = normalizeUsername(await terminal.question("Admin username: "));
    if (!validUsername(username)) throw new Error("Username must be 1-191 characters and contain no control characters.");
    const password = await readSecret("Password (12+ characters): ");
    if (!validPassword(password)) throw new Error("Password must be between 12 and 1024 characters.");
    const confirm = await readSecret("Confirm password: ");
    if (password !== confirm) throw new Error("Passwords do not match.");
    const existing = await prisma.adminUser.findUnique({ where: { username }, select: { id: true } });
    if (existing) throw new Error("That username already exists.");
    await prisma.adminUser.create({ data: { username, ...await hashPassword(password) } });
    console.log(`Created database admin user '${username}'. The password is stored as a salted scrypt hash.`);
  } finally {
    terminal.close();
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not create admin user.");
  process.exitCode = 1;
});
