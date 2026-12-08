import {
  updateSettingsSchema,
  updateBoardSchema,
  configBoardSchema,
  createBoardSchema,
} from "@/lib/schemas";

describe("blockedIpRanges setting", () => {
  it("accepts valid ranges with comments", () => {
    const r = updateSettingsSchema.safeParse({
      blockedIpRanges: "39.7.0.0/16 # SKT\n2001:2d8::/32",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.blockedIpRanges).toBe("39.7.0.0/16 # SKT\n2001:2d8::/32");
  });

  it("accepts an empty string", () => {
    expect(updateSettingsSchema.safeParse({ blockedIpRanges: "" }).success).toBe(true);
  });

  it("rejects invalid lines and names them", () => {
    const r = updateSettingsSchema.safeParse({
      blockedIpRanges: "39.7.0.0/16\nnope\n1.2.3.4/40",
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.flatten().fieldErrors.blockedIpRanges).toEqual(["INVALID_IP_RANGES:2,3"]);
    }
  });

  it("rejects text over 20000 characters", () => {
    expect(
      updateSettingsSchema.safeParse({ blockedIpRanges: "1.2.3.4\n".repeat(2501) }).success
    ).toBe(false);
  });
});

describe("board restriction flags", () => {
  it.each([
    ["create", createBoardSchema, { id: "free", name: "Free" }],
    ["update", updateBoardSchema, {}],
    ["config", configBoardSchema, {}],
  ])("%s schema keeps the new flags", (_name, schema, base) => {
    const r = schema.safeParse({ ...base, blockIpRanges: true, verifiedOnly: true });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toMatchObject({ blockIpRanges: true, verifiedOnly: true });
  });
});
