import { createHmac } from "node:crypto";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashEmail(email: string): string {
  const secret = process.env.EMAIL_HASH_SECRET;
  if (!secret) {
    throw new Error("EMAIL_HASH_SECRET is not set");
  }
  const normalized = normalizeEmail(email);
  if (!normalized) {
    throw new Error("Email is empty");
  }
  return createHmac("sha256", secret).update(normalized).digest("hex");
}
