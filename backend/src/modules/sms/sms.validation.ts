import { randomUUID } from "node:crypto";
import { AppError } from "../../middlewares/error.middleware.js";
import type { SmsInput, ValidatedSms } from "./sms.types.js";

export const SMS_ID = /^[A-Za-z0-9_-]{1,64}$/;

const GSM7_BASIC = new Set([
  ...Array.from({ length: 32 }, (_, i) => String.fromCharCode(0x20 + i)),
  "@", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_",
  ..."£$¥èéùìòÇ\nØø\rÅåΔΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà",
]);
const GSM7_EXTENSION = new Set(["\f", "^", "{", "}", "\\", "[", "]", "~", "|", "€"]);

function gsm7SegmentCount(message: string): number | null {
  const units: number[] = [];
  let septets = 0;
  for (const character of message) {
    if (GSM7_BASIC.has(character)) { septets++; units.push(1); }
    else if (GSM7_EXTENSION.has(character)) { septets += 2; units.push(2); }
    else return null;
  }
  if (septets <= 160) return 1;
  let segments = 1;
  let segmentSeptets = 0;
  for (const length of units) {
    if (segmentSeptets + length > 153) { segments++; segmentSeptets = 0; }
    segmentSeptets += length;
  }
  return segments;
}

export function validateSms(data: SmsInput): ValidatedSms {
  const { phone, message, idempotency_key } = data;
  if (
    typeof phone !== "string" ||
    typeof message !== "string" ||
    typeof idempotency_key !== "string"
  )
    throw new AppError(400, "phone, message and idempotency_key must be strings");
  if (!/^\+[1-9][0-9]{1,14}$/.test(phone) || !SMS_ID.test(idempotency_key))
    throw new AppError(422, "Invalid phone or idempotency_key");
  const chars = [...message];
  const gsm7Segments = gsm7SegmentCount(message);
  if (
    !chars.length ||
    chars.length > 400 ||
    (gsm7Segments === null ? false : gsm7Segments > 6) ||
    chars.some(
      (c) => !c.codePointAt(0) || c.codePointAt(0)! > 0xffff || /^[\uD800-\uDFFF]$/.test(c),
    )
  )
    throw new AppError(422, "SMS messages are limited to 400 BMP characters and six concatenated segments; NUL and emoji are unsupported");
  const ttl = data.ttl_seconds ?? 3600;
  if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 60 || ttl > 86400)
    throw new AppError(422, "ttl_seconds must be 60-86400");
  return { phone, message, idempotency_key, ttl_seconds: ttl };
}

export function normalizeSms(
  data: Record<string, unknown>,
  headerKey: string | undefined,
  allowGeneratedKey = false,
): SmsInput {
  if (data.number !== undefined && data.phone !== undefined && data.number !== data.phone)
    throw new AppError(422, "number and phone must match when both are provided");
  if (headerKey && data.idempotency_key !== undefined && headerKey !== data.idempotency_key)
    throw new AppError(409, "Idempotency-Key header and body key must match");
  return {
    phone: data.phone ?? data.number,
    message: data.message,
    idempotency_key:
      headerKey ?? data.idempotency_key ?? (allowGeneratedKey ? randomUUID() : undefined),
    ...(data.ttl_seconds === undefined ? {} : { ttl_seconds: data.ttl_seconds }),
  };
}

export function readWaitMilliseconds(body: Record<string, unknown>): number {
  const value = body.wait_ms ?? 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 30000)
    throw new AppError(422, "wait_ms must be 0-30000");
  return value;
}
