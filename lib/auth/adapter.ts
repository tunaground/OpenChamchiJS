import type { PrismaClient } from "@prisma/client";
import type { Adapter, AdapterAccount, AdapterUser } from "next-auth/adapters";
import { PrismaAdapter } from "@auth/prisma-adapter";

type UserRow = { id: string; emailHash: string | null };

function toAdapterUser(row: UserRow): AdapterUser {
  return { id: row.id, email: row.emailHash ?? "", emailVerified: null };
}

/**
 * NextAuth adapter that stores only a keyed email hash (`User.emailHash`).
 * Every email value it receives is already hashed; the plain address, name,
 * image and OAuth tokens are never written.
 */
export function createHashedEmailAdapter(prisma: PrismaClient): Adapter {
  const base = PrismaAdapter(prisma) as Adapter;

  const getUser = async (id: string) => {
    const row = await prisma.user.findUnique({ where: { id } });
    return row ? toAdapterUser(row) : null;
  };

  return {
    ...base,
    async createUser(data: Omit<AdapterUser, "id">) {
      const row = await prisma.user.create({ data: { emailHash: data.email } });
      return toAdapterUser(row);
    },
    getUser,
    async getUserByEmail(value) {
      const row = await prisma.user.findUnique({ where: { emailHash: value } });
      return row ? toAdapterUser(row) : null;
    },
    async getUserByAccount({ provider, providerAccountId }) {
      const account = await prisma.account.findUnique({
        where: { provider_providerAccountId: { provider, providerAccountId } },
        include: { user: true },
      });
      return account?.user ? toAdapterUser(account.user) : null;
    },
    async updateUser({ id }) {
      const user = await getUser(id);
      return user as AdapterUser;
    },
    async linkAccount(account: AdapterAccount) {
      await prisma.account.create({
        data: {
          userId: account.userId,
          type: account.type,
          provider: account.provider,
          providerAccountId: account.providerAccountId,
        },
      });
    },
  };
}
