import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import {
  threadBanService,
  ThreadBanServiceError,
} from "@/lib/services/thread-ban";
import { handleServiceError } from "@/lib/api/error-handler";
import { requireThreadPassword } from "@/lib/api/thread-password";

// DELETE /api/boards/[boardId]/threads/[threadId]/bans/[banId] - 밴 삭제
export async function DELETE(
  request: NextRequest,
  {
    params,
  }: { params: Promise<{ boardId: string; threadId: string; banId: string }> }
) {
  const { threadId, banId } = await params;
  const id = parseInt(threadId, 10);

  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid thread ID" }, { status: 400 });
  }

  // Auth: session (with permission) or thread password
  const session = await getServerSession(authOptions);

  if (session?.user?.id) {
    try {
      const ban = await threadBanService.deleteBan(session.user.id, banId);
      return NextResponse.json(ban);
    } catch (error) {
      if (error instanceof ThreadBanServiceError && error.code === "FORBIDDEN") {
        // Permission denied, fall through to password check
      } else {
        if (error instanceof ThreadBanServiceError) {
          return handleServiceError(error);
        }
        throw error;
      }
    }
  }

  const denied = await requireThreadPassword(id, request);
  if (denied) return denied;

  try {
    const ban = await threadBanService.deleteBanDirect(banId);
    return NextResponse.json(ban);
  } catch (error) {
    if (error instanceof ThreadBanServiceError) {
      return handleServiceError(error);
    }
    throw error;
  }
}
