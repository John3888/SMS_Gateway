import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const tokenAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export function generateApplicationToken(length: number) {
  if (!Number.isSafeInteger(length) || length < 3 || length > 256) throw new Error("Invalid application token length.");
  while (true) {
    let token = "";
    while (token.length < length) {
      for (const byte of randomBytes(Math.ceil((length - token.length) * 1.2))) {
        if (byte < 248) token += tokenAlphabet[byte % tokenAlphabet.length];
        if (token.length === length) break;
      }
    }
    if (/[A-Z]/.test(token) && /[a-z]/.test(token) && /[0-9]/.test(token)) return token;
  }
}

function encryptionKey(deviceKey: string, context: string) {
  return Buffer.from(hkdfSync("sha256", Buffer.from(deviceKey), Buffer.from("sms-gateway"), Buffer.from(context), 32));
}

function encryptSecret(secret: string, deviceKey: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(deviceKey, context), iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return { cipher: encrypted.toString("base64"), iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex") };
}

function decryptSecret(ciphertext: string, iv: string, tag: string, deviceKey: string, context: string) {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(deviceKey, context), Buffer.from(iv, "hex"));
  decipher.setAuthTag(Buffer.from(tag, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
}

export const encryptWebhookSecret = (secret: string, key: string) => encryptSecret(secret, key, "application-webhook-secrets");
export const decryptWebhookSecret = (ciphertext: string, iv: string, tag: string, key: string) => decryptSecret(ciphertext, iv, tag, key, "application-webhook-secrets");
export const encryptApiToken = (secret: string, key: string) => encryptSecret(secret, key, "application-api-tokens");
export const decryptApiToken = (ciphertext: string, iv: string, tag: string, key: string) => decryptSecret(ciphertext, iv, tag, key, "application-api-tokens");
