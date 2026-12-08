import { NextResponse } from "next/server";
import { ServiceErrorCode, ServiceError } from "@/lib/services/errors";

// A full password gate queue drains in about two seconds
const RETRY_AFTER_SECONDS = "2";

const STATUS_MAP: Record<ServiceErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  BAD_REQUEST: 400,
  CONFLICT: 409,
  WATCH_LIMIT_EXCEEDED: 409,
  FEATURE_DISABLED: 404,
  TOO_MANY_REQUESTS: 429,
};

export function handleServiceError(error: ServiceError): NextResponse {
  const status = STATUS_MAP[error.code] ?? 500;
  // Clients branch on this code to show the "list is full" message
  const message = error.code === "WATCH_LIMIT_EXCEEDED" ? error.code : error.message;
  // Only the password gate answers 429: tell the caller when to come back
  const headers = status === 429 ? { "Retry-After": RETRY_AFTER_SECONDS } : undefined;
  return NextResponse.json({ error: message }, { status, headers });
}

/** 429 for a thread password check turned away by the password gate. */
export function passwordGateBusyResponse(): NextResponse {
  return NextResponse.json(
    { error: "Too many requests" },
    { status: 429, headers: { "Retry-After": RETRY_AFTER_SECONDS } }
  );
}
