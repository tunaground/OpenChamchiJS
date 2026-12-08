import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isForeignIp } from "@/lib/ip";
import { isIpInRanges } from "@/lib/ip-ranges";
import { getClientIp } from "@/lib/api/foreign-ip-check";
import { globalSettingsService } from "@/lib/services/global-settings";
import { roleService } from "@/lib/services/role";
import { BoardData } from "@/lib/repositories/interfaces/board";

function blocked(error: string): NextResponse {
  return NextResponse.json({ error }, { status: 403 });
}

/**
 * Board write restrictions other than the write lock: foreign IP block,
 * IP range block and verified-only posting. A logged-in VERIFIED (or ADMIN)
 * account passes all of them; anyone else is refused by the first one that
 * applies.
 */
export async function checkWriteRestrictions(
  request: NextRequest,
  board: BoardData
): Promise<NextResponse | null> {
  if (!board.blockForeignIp && !board.blockIpRanges && !board.verifiedOnly) {
    return null;
  }

  const session = await getServerSession(authOptions);
  if (session && (await roleService.isVerified(session.user.id))) {
    return null;
  }

  if (board.blockForeignIp || board.blockIpRanges) {
    const ip = getClientIp(request);
    // Settings are cached; a copy cached before blockedIpRanges existed lacks it
    const settings = await globalSettingsService.get();

    if (board.blockForeignIp && isForeignIp(ip, settings.countryCode)) {
      return blocked("FOREIGN_IP_BLOCKED");
    }
    if (board.blockIpRanges && isIpInRanges(ip, settings.blockedIpRanges ?? "")) {
      return blocked("IP_RANGE_BLOCKED");
    }
  }

  if (board.verifiedOnly) {
    return blocked("VERIFIED_ONLY");
  }

  return null;
}
