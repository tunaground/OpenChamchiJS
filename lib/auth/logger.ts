import type { LoggerInstance } from "next-auth";

const CODE_PATTERN = /^[A-Za-z0-9_]{1,64}$/;
const MAX_MESSAGE_LENGTH = 500;

// POST /api/auth/_log forwards `level`, `code` and `metadata` from the request
// body once a logger is configured, so every value is untrusted.
function safeCode(code: unknown): string {
  return typeof code === "string" && CODE_PATTERN.test(code)
    ? code
    : "INVALID_CODE";
}

function rawMessageOf(metadata: unknown): string {
  if (metadata instanceof Error) return metadata.message;
  if (metadata === null || typeof metadata !== "object") return "";
  const { error, message } = metadata as { error?: unknown; message?: unknown };
  if (error instanceof Error) return error.message;
  if (typeof message === "string") return message;
  if (typeof error === "string") return error;
  return "";
}

function messageOf(metadata: unknown): string {
  return rawMessageOf(metadata)
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .slice(0, MAX_MESSAGE_LENGTH);
}

/**
 * NextAuth's default logger prints the whole metadata object, which can hold
 * the OAuth profile (email, name). Print only a sanitized code and the error
 * message.
 */
export const authLogger: Partial<LoggerInstance> = {
  error(code, metadata) {
    console.error("[next-auth][error]", safeCode(code), messageOf(metadata));
  },
  warn(code) {
    console.warn("[next-auth][warn]", safeCode(code));
  },
  debug() {},
};
