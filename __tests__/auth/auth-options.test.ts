import { authOptions } from "@/lib/auth";
import { authLogger } from "@/lib/auth/logger";
import { hashEmail } from "@/lib/auth/email-hash";

jest.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const originalSecret = process.env.EMAIL_HASH_SECRET;

const google = authOptions.providers[0] as {
  options: { profile: (p: unknown) => unknown };
};

describe("authOptions", () => {
  beforeEach(() => {
    process.env.EMAIL_HASH_SECRET = "test-secret";
  });
  afterAll(() => {
    if (originalSecret === undefined) delete process.env.EMAIL_HASH_SECRET;
    else process.env.EMAIL_HASH_SECRET = originalSecret;
  });

  it("profile returns only the id and the hashed email", () => {
    const result = google.options.profile({
      sub: "sub-1",
      email: "User@Example.com",
      email_verified: true,
      name: "N",
      picture: "P",
    });
    expect(result).toEqual({ id: "sub-1", email: hashEmail("user@example.com") });
  });

  it("profile throws when the secret is missing", () => {
    delete process.env.EMAIL_HASH_SECRET;
    expect(() =>
      google.options.profile({ sub: "sub-1", email: "user@example.com" })
    ).toThrow("EMAIL_HASH_SECRET is not set");
  });

  it("jwt removes email, name and picture from the same token object", async () => {
    const token = { sub: "u1", id: "u1", email: "old@example.com", name: "old@example.com", picture: "p" };
    const result = await authOptions.callbacks!.jwt!({ token, user: undefined } as never);
    expect(result).toBe(token);
    expect(token).toEqual({ sub: "u1", id: "u1" });
  });

  it("jwt sets id on first sign-in", async () => {
    const token = { sub: "u1", email: "h" };
    await authOptions.callbacks!.jwt!({ token, user: { id: "u1", email: "h" } } as never);
    expect(token).toEqual({ sub: "u1", id: "u1" });
  });

  it("session exposes only the id", async () => {
    const session = { user: { name: "n", email: "e", image: "i" }, expires: "x" };
    const result = await authOptions.callbacks!.session!({ session, token: { id: "u1" } } as never);
    expect(result.user).toEqual({ id: "u1" });
  });

  it("uses the redacting logger", () => {
    expect(authOptions.logger).toBe(authLogger);
  });
});
