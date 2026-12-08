import { prisma } from "@/lib/prisma";
import {
  UserRepository,
  UserWithRoles,
  FindAllWithCountResult,
  UserSearch,
} from "@/lib/repositories/interfaces/user";
import { DEFAULT_USER_LIMIT } from "@/lib/types/pagination";

export const userRepository: UserRepository = {
  async findAll(options?: {
    limit?: number;
    offset?: number;
    search?: UserSearch;
  }): Promise<UserWithRoles[]> {
    const { limit = DEFAULT_USER_LIMIT, offset = 0, search } = options || {};

    const users = await prisma.user.findMany({
      where: search,
      select: { id: true, roles: true },
      orderBy: { id: "asc" },
      take: limit,
      skip: offset,
    });

    return users.map((user) => ({
      id: user.id,
      roles: user.roles,
    }));
  },

  async findById(id: string): Promise<UserWithRoles | null> {
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, roles: true },
    });

    if (!user) return null;

    return {
      id: user.id,
      roles: user.roles,
    };
  },

  async findAllWithCount(options?: {
    limit?: number;
    offset?: number;
    search?: UserSearch;
  }): Promise<FindAllWithCountResult> {
    const { limit = DEFAULT_USER_LIMIT, offset = 0, search } = options || {};

    const whereClause = search;

    // Single transaction for both queries (reduces round trips)
    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({
        where: whereClause,
        select: { id: true, roles: true },
        orderBy: { id: "asc" },
        take: limit,
        skip: offset,
      }),
      prisma.user.count({ where: whereClause }),
    ]);

    const data = users.map((user) => ({
      id: user.id,
      roles: user.roles,
    }));

    return { data, total };
  },

  async count(search?: UserSearch): Promise<number> {
    return prisma.user.count({
      where: search,
    });
  },

  async setRoles(userId: string, roles: string[]): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: { roles },
    });
  },

  async delete(id: string): Promise<void> {
    await prisma.user.delete({
      where: { id },
    });
  },
};
