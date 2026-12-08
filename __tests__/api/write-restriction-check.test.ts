import { NextRequest, NextResponse } from "next/server";
import { checkWriteRestrictions } from "@/lib/api/write-restriction-check";
import { getServerSession } from "next-auth";
import { roleService } from "@/lib/services/role";
import { globalSettingsService } from "@/lib/services/global-settings";
import { isForeignIp } from "@/lib/ip";

jest.mock("next-auth", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("@/lib/ip", () => ({ isForeignIp: jest.fn() }));
jest.mock("@/lib/services/global-settings", () => ({
  globalSettingsService: { get: jest.fn() },
}));
jest.mock("@/lib/services/role", () => ({
  roleService: { isVerified: jest.fn() },
}));

const mockSession = getServerSession as jest.Mock;
const mockIsVerified = roleService.isVerified as jest.Mock;
const mockIsForeignIp = isForeignIp as jest.Mock;
const mockSettings = globalSettingsService.get as jest.Mock;

const IN_RANGE = "39.7.28.1";
const OUT_OF_RANGE = "39.8.0.1";

const useSettings = (blockedIpRanges = "39.7.0.0/16 # SKT") =>
  mockSettings.mockResolvedValue({ countryCode: "KR", blockedIpRanges });
const req = (ip = IN_RANGE) =>
  new NextRequest("http://localhost/api/test", { headers: { "x-forwarded-for": ip } });
const board = (
  flags: Partial<{ blockForeignIp: boolean; blockIpRanges: boolean; verifiedOnly: boolean }>
) =>
  ({
    id: "free",
    blockForeignIp: false,
    blockIpRanges: false,
    verifiedOnly: false,
    ...flags,
  }) as never;
const ALL = { blockForeignIp: true, blockIpRanges: true, verifiedOnly: true };

const anonymous = () => mockSession.mockResolvedValue(null);
const loggedIn = (verified: boolean) => {
  mockSession.mockResolvedValue({ user: { id: "u1" } });
  mockIsVerified.mockResolvedValue(verified);
};
const expectBlocked = async (result: NextResponse | null, code: string) => {
  expect(result?.status).toBe(403);
  await expect(result?.json()).resolves.toEqual({ error: code });
};

describe("checkWriteRestrictions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSettings();
    mockIsForeignIp.mockReturnValue(false);
    anonymous();
  });

  it("allows when nothing is enabled, without reading the session", async () => {
    await expect(checkWriteRestrictions(req(), board({}))).resolves.toBeNull();
    expect(mockSession).not.toHaveBeenCalled();
  });

  describe("foreign ip block", () => {
    it("blocks an anonymous foreign ip", async () => {
      mockIsForeignIp.mockReturnValue(true);
      await expectBlocked(
        await checkWriteRestrictions(req("8.8.8.8"), board({ blockForeignIp: true })),
        "FOREIGN_IP_BLOCKED"
      );
      expect(mockIsForeignIp).toHaveBeenCalledWith("8.8.8.8", "KR");
    });

    it("blocks a logged-in unverified user from a foreign ip", async () => {
      loggedIn(false);
      mockIsForeignIp.mockReturnValue(true);
      await expectBlocked(
        await checkWriteRestrictions(req("8.8.8.8"), board({ blockForeignIp: true })),
        "FOREIGN_IP_BLOCKED"
      );
    });

    it("allows a domestic ip", async () => {
      await expect(
        checkWriteRestrictions(req(), board({ blockForeignIp: true }))
      ).resolves.toBeNull();
    });

    it("does not apply the range list when only the foreign block is on", async () => {
      await expect(
        checkWriteRestrictions(req(IN_RANGE), board({ blockForeignIp: true }))
      ).resolves.toBeNull();
    });
  });

  describe("ip range block", () => {
    it("blocks an anonymous ip in a blocked range", async () => {
      await expectBlocked(
        await checkWriteRestrictions(req(IN_RANGE), board({ blockIpRanges: true })),
        "IP_RANGE_BLOCKED"
      );
    });

    it("allows an ip outside the ranges", async () => {
      await expect(
        checkWriteRestrictions(req(OUT_OF_RANGE), board({ blockIpRanges: true }))
      ).resolves.toBeNull();
    });

    it("allows everyone when the range list is empty", async () => {
      useSettings("");
      await expect(
        checkWriteRestrictions(req(IN_RANGE), board({ blockIpRanges: true }))
      ).resolves.toBeNull();
    });

    it("blocks nobody when cached settings predate the range list", async () => {
      mockSettings.mockResolvedValue({ countryCode: "KR" });
      await expect(
        checkWriteRestrictions(req(IN_RANGE), board({ blockIpRanges: true }))
      ).resolves.toBeNull();
    });

    it("blocks a logged-in unverified user in a blocked range", async () => {
      loggedIn(false);
      await expectBlocked(
        await checkWriteRestrictions(req(IN_RANGE), board({ blockIpRanges: true })),
        "IP_RANGE_BLOCKED"
      );
    });
  });

  describe("verified-only", () => {
    it("blocks anonymous users", async () => {
      await expectBlocked(
        await checkWriteRestrictions(req(OUT_OF_RANGE), board({ verifiedOnly: true })),
        "VERIFIED_ONLY"
      );
    });

    it("blocks logged-in unverified users", async () => {
      loggedIn(false);
      await expectBlocked(
        await checkWriteRestrictions(req(OUT_OF_RANGE), board({ verifiedOnly: true })),
        "VERIFIED_ONLY"
      );
    });
  });

  it("lets a verified user through every restriction", async () => {
    loggedIn(true);
    mockIsForeignIp.mockReturnValue(true);

    await expect(checkWriteRestrictions(req(IN_RANGE), board(ALL))).resolves.toBeNull();
    expect(mockIsVerified).toHaveBeenCalledWith("u1");
  });

  describe("order when several restrictions apply", () => {
    it("reports the foreign ip first", async () => {
      mockIsForeignIp.mockReturnValue(true);
      await expectBlocked(
        await checkWriteRestrictions(req(IN_RANGE), board(ALL)),
        "FOREIGN_IP_BLOCKED"
      );
    });

    it("reports the ip range before verified-only", async () => {
      await expectBlocked(
        await checkWriteRestrictions(req(IN_RANGE), board(ALL)),
        "IP_RANGE_BLOCKED"
      );
    });

    it("reports verified-only last", async () => {
      await expectBlocked(
        await checkWriteRestrictions(req(OUT_OF_RANGE), board(ALL)),
        "VERIFIED_ONLY"
      );
    });
  });
});
