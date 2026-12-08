import type { PrismaClient } from "@prisma/client";
import { createHashedEmailAdapter } from "@/lib/auth/adapter";

jest.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));

const prisma = {
  user: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
  account: { create: jest.fn(), findUnique: jest.fn() },
};
const adapter = createHashedEmailAdapter(prisma as unknown as PrismaClient);

describe("createHashedEmailAdapter", () => {
  beforeEach(() => jest.clearAllMocks());

  it("createUser stores only emailHash", async () => {
    prisma.user.create.mockResolvedValue({ id: "u1", emailHash: "h".repeat(64) });
    const user = await adapter.createUser!({ email: "h".repeat(64), emailVerified: null, name: "x", image: "y" } as never);
    expect(prisma.user.create).toHaveBeenCalledWith({ data: { emailHash: "h".repeat(64) } });
    expect(user).toEqual({ id: "u1", email: "h".repeat(64), emailVerified: null });
  });
  it("getUserByEmail looks up emailHash", async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    expect(await adapter.getUserByEmail!("abc")).toBeNull();
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { emailHash: "abc" } });
  });
  it("linkAccount drops tokens", async () => {
    await adapter.linkAccount!({
      userId: "u1", type: "oauth", provider: "google", providerAccountId: "sub-1",
      access_token: "a", refresh_token: "r", id_token: "i", expires_at: 1, token_type: "Bearer", scope: "openid", session_state: "s",
    } as never);
    expect(prisma.account.create).toHaveBeenCalledWith({
      data: { userId: "u1", type: "oauth", provider: "google", providerAccountId: "sub-1" },
    });
  });
  it("getUserByAccount returns a user that has no hash yet", async () => {
    prisma.account.findUnique.mockResolvedValue({ user: { id: "u1", emailHash: null, email: "old@example.com", name: "old@example.com" } });
    expect(await adapter.getUserByAccount!({ provider: "google", providerAccountId: "sub-1" }))
      .toEqual({ id: "u1", email: "", emailVerified: null });
  });
  it("getUser never returns the legacy email or name", async () => {
    prisma.user.findUnique.mockResolvedValue({ id: "u1", emailHash: "abc", email: "old@example.com", name: "old@example.com" });
    expect(await adapter.getUser!("u1")).toEqual({ id: "u1", email: "abc", emailVerified: null });
  });
  it("updateUser writes nothing", async () => {
    prisma.user.findUnique.mockResolvedValue({ id: "u1", emailHash: "abc" });
    await adapter.updateUser!({ id: "u1", email: "new@example.com", name: "n" } as never);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
