import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

const keyLength = 64;
const options = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, result) => error ? reject(error) : resolve(result));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return { passwordSalt: salt.toString("hex"), passwordHash: hash.toString("hex") };
}

export async function verifyPassword(password: string, saltHex: string, hashHex: string) {
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  if (salt.length !== 16 || expected.length !== keyLength) return false;
  const actual = await derive(password, salt);
  return timingSafeEqual(actual, expected);
}

export function normalizeUsername(username: string) {
  return username.trim().toLowerCase();
}

export function validUsername(username: string) {
  return username.length >= 1 && username.length <= 191 && !/[\u0000-\u001f\u007f]/.test(username);
}

export function validPassword(password: string) {
  return password.length >= 12 && password.length <= 1024;
}
