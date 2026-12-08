import { createHmac } from "node:crypto";
import { hashEmail, normalizeEmail } from "@/lib/auth/email-hash";

describe("hashEmail", () => {
  const original = process.env.EMAIL_HASH_SECRET;
  beforeEach(() => { process.env.EMAIL_HASH_SECRET = "test-secret"; });
  afterAll(() => {
    if (original === undefined) {
      delete process.env.EMAIL_HASH_SECRET;
    } else {
      process.env.EMAIL_HASH_SECRET = original;
    }
  });

  it("returns 64 lowercase hex characters", () => {
    expect(hashEmail("user@example.com")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("matches a known HMAC-SHA256 value", () => {
    const expected = createHmac("sha256", "test-secret")
      .update("user@example.com").digest("hex");
    expect(hashEmail("user@example.com")).toBe(expected);
  });
  it("matches a fixed vector computed outside the code", () => {
    // printf '%s' 'user@example.com' | openssl dgst -sha256 -hmac 'test-secret'
    expect(hashEmail("user@example.com")).toBe(
      "01d54a297ba437dea0ea85db3e939dff2f8947abd7925d12d1c46ae3ac4308a4"
    );
  });
  it("is stable across calls", () => {
    expect(hashEmail("user@example.com")).toBe(hashEmail("user@example.com"));
  });
  it("ignores case and surrounding whitespace", () => {
    expect(hashEmail("  User@Example.COM \n")).toBe(hashEmail("user@example.com"));
  });
  it("keeps dots and plus tags distinct", () => {
    expect(hashEmail("a.b@example.com")).not.toBe(hashEmail("ab@example.com"));
    expect(hashEmail("a+x@example.com")).not.toBe(hashEmail("a@example.com"));
  });
  it("changes with the secret", () => {
    const first = hashEmail("user@example.com");
    process.env.EMAIL_HASH_SECRET = "other-secret";
    expect(hashEmail("user@example.com")).not.toBe(first);
  });
  it("throws when the secret is missing or empty", () => {
    delete process.env.EMAIL_HASH_SECRET;
    expect(() => hashEmail("user@example.com")).toThrow("EMAIL_HASH_SECRET is not set");
    process.env.EMAIL_HASH_SECRET = "";
    expect(() => hashEmail("user@example.com")).toThrow("EMAIL_HASH_SECRET is not set");
  });
  it("throws on an empty email", () => {
    expect(() => hashEmail("   ")).toThrow("Email is empty");
  });
});

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail(" A@B.Com ")).toBe("a@b.com");
  });
});
