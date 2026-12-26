import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import {
  threadBanService,
  ThreadBanServiceError,
} from "@/lib/services/thread-ban";
import { threadRepository } from "@/lib/repositories/prisma/thread";
import { handleServiceError } from "@/lib/api/error-handler";
import { requireThreadPassword } from "@/lib/api/thread-password";
import { validateOrigin } from "@/lib/api/csrf";
import { bulkDeleteBansSchema } from "@/lib/schemas";

// GET /api/boards/[boardId]/threads/[threadId]/bans - 밴 목록 조회
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ boardId: string; threadId: string }> }
) {
  const { threadId } = await params;
  const id = parseInt(threadId, 10);

  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid thread ID" }, { status: 400 });
  }

  // Auth: session (with permission) or thread password
  const session = await getServerSession(authOptions);
  let authorized = false;

  if (session?.user?.id) {
    try {
      await threadBanService.findByThreadId(session.user.id, id);
      authorized = true;
    } catch {
      // Permission denied, fall through to password check
    }
  }

  if (!authorized) {
    const denied = await requireThreadPassword(id, request);
    if (denied) return denied;
  }

  try {
    const bans = await threadBanService.findByThreadIdDirect(id);
    return NextResponse.json(bans);
  } catch (error) {
    if (error instanceof ThreadBanServiceError) {
      return handleServiceError(error);
    }
    throw error;
  }
}

// POST /api/boards/[boardId]/threads/[threadId]/bans - 밴 생성 (벌크)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ boardId: string; threadId: string }> }
) {
  const { threadId } = await params;
  const id = parseInt(threadId, 10);

  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid thread ID" }, { status: 400 });
  }

  // Auth: session (with permission) or thread password
  const session = await getServerSession(authOptions);
  let authorized = false;

  if (session?.user?.id) {
    try {
      // Check permission via service (will throw if no permission)
      const thread = await threadRepository.findById(id);
      if (thread) {
        const { roleService } = await import("@/lib/services/role");
        authorized = await roleService.canManageBoard(
          session.user.id,
          thread.boardId
        );
      }
    } catch {
      // Permission denied, fall through to password check
    }
  }

  if (!authorized) {
    const denied = await requireThreadPassword(id, request);
    if (denied) return denied;
  }

  const body = await request.json();
  const { authorIds } = body;

  if (!Array.isArray(authorIds) || authorIds.length === 0) {
    return NextResponse.json(
      { error: "authorIds must be a non-empty array" },
      { status: 400 }
    );
  }

  try {
    const bans = await threadBanService.createBansDirect(id, authorIds);
    return NextResponse.json(bans, { status: 201 });
  } catch (error) {
    if (error instanceof ThreadBanServiceError) {
      return handleServiceError(error);
    }
    throw error;
  }
}

// DELETE /api/boards/[boardId]/threads/[threadId]/bans - 밴 일괄 해제
// One request and one credential check for a whole selection.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ boardId: string; threadId: string }> }
) {
  const csrfError = validateOrigin(request);
  if (csrfError) return csrfError;

  const { threadId } = await params;
  const id = parseInt(threadId, 10);
  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid thread ID" }, { status: 400 });
  }

  const parsed = bulkDeleteBansSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { banIds } = parsed.data;

  try {
    // Auth: session (with permission) or thread password
    const session = await getServerSession(authOptions);
    if (session?.user?.id) {
      try {
        return NextResponse.json(
          await threadBanService.deleteBans(session.user.id, id, banIds)
        );
      } catch (error) {
        if (!(error instanceof ThreadBanServiceError && error.code === "FORBIDDEN")) {
          throw error;
        }
        // Permission denied, fall through to password check
      }
    }

    const denied = await requireThreadPassword(id, request);
    if (denied) return denied;

    return NextResponse.json(await threadBanService.deleteBansDirect(id, banIds));
  } catch (error) {
    if (error instanceof ThreadBanServiceError) {
      return handleServiceError(error);
    }
    throw error;
  }
}
