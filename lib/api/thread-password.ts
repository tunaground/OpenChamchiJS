import { NextRequest, NextResponse } from "next/server";
import { passwordGate, isPasswordGateBusy } from "@/lib/auth/password-gate";
import { threadRepository } from "@/lib/repositories/prisma/thread";
import { passwordGateBusyResponse } from "@/lib/api/error-handler";

/**
 * Checks the thread password sent in the `X-Thread-Password` header.
 *
 * @returns null when it matches, otherwise the response to send back
 * (401 for a missing or wrong password, 429 when too many checks are waiting)
 */
export async function requireThreadPassword(
  threadId: number,
  request: NextRequest
): Promise<NextResponse | null> {
  const unauthorized = () =>
    NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rawPassword = request.headers.get("X-Thread-Password");
  if (!rawPassword) return unauthorized();

  let password: string;
  try {
    password = decodeURIComponent(atob(rawPassword));
  } catch {
    return unauthorized();
  }

  const thread = await threadRepository.findById(threadId);
  if (!thread) return unauthorized();

  try {
    const valid = await passwordGate.verify(password, thread.password);
    return valid ? null : unauthorized();
  } catch (error) {
    if (isPasswordGateBusy(error)) return passwordGateBusyResponse();
    throw error;
  }
}
