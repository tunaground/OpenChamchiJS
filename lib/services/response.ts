import { passwordGate, isPasswordGateBusy } from "@/lib/auth/password-gate";
import { hashEmail } from "@/lib/auth/email-hash";
import {
  roleService as defaultRoleService,
  RoleService,
} from "@/lib/services/role";
import { responseRepository as defaultResponseRepository } from "@/lib/repositories/prisma/response";
import { threadRepository as defaultThreadRepository } from "@/lib/repositories/prisma/thread";
import { boardRepository as defaultBoardRepository } from "@/lib/repositories/prisma/board";
import {
  ResponseRepository,
  ResponseData,
  ResponseWithUser,
  CreateResponseInput,
  UpdateResponseInput,
  ResponseFilter,
  AdminResponseCursor,
  AdminResponseFilter,
  ContentSearchCursor,
} from "@/lib/repositories/interfaces/response";
import { ThreadRepository } from "@/lib/repositories/interfaces/thread";
import { BoardRepository } from "@/lib/repositories/interfaces/board";
import { ServiceError, ServiceErrorCode } from "@/lib/services/errors";
import { cached, invalidateCache, CACHE_TAGS } from "@/lib/cache";

export class ResponseServiceError extends ServiceError {
  constructor(
    message: string,
    code: ServiceErrorCode
  ) {
    super(message, code);
    this.name = "ResponseServiceError";
  }
}

export type ResponseRangeType =
  | { type: "all" }
  | { type: "recent"; limit: number }
  | { type: "single"; seq: number }
  | { type: "range"; startSeq: number; endSeq: number; limit?: number };

export type SearchType = "username" | "authorId" | "email" | "userId" | "content" | "ip";

export interface FindByBoardIdResult {
  data: ResponseWithUser[];
  hasMore: boolean;
  nextCursor: AdminResponseCursor | null;
  scanned?: number;  // Only for content search
}

export interface ResponseService {
  findByThreadId(
    threadId: number,
    options?: { limit?: number; offset?: number; includeDeleted?: boolean; includeHidden?: boolean; filter?: ResponseFilter },
    boardId?: string
  ): Promise<ResponseData[]>;
  findByRange(
    threadId: number,
    range: ResponseRangeType,
    boardId?: string,
    filter?: ResponseFilter
  ): Promise<ResponseData[]>;
  countByThreadId(threadId: number): Promise<number>;
  findById(id: string, boardId?: string): Promise<ResponseData>;
  findByBoardId(
    boardId: string,
    options?: {
      limit?: number;
      searchType?: SearchType;
      search?: string;
      cursor?: AdminResponseCursor | null;
      includeDeleted?: boolean;
    }
  ): Promise<FindByBoardIdResult>;
  create(data: CreateResponseInput): Promise<ResponseData>;
  update(
    userId: string,
    id: string,
    data: UpdateResponseInput
  ): Promise<ResponseData>;
  updateWithPassword(
    id: string,
    password: string,
    data: { visible?: boolean }
  ): Promise<ResponseData>;
  /**
   * Show or hide many responses of one thread at once. The caller is checked
   * once (board permission or the thread password), however many ids there are.
   */
  setVisibleMany(
    auth: { userId: string } | { password: string },
    threadId: number,
    ids: string[],
    visible: boolean
  ): Promise<{ count: number }>;
  delete(
    userId: string | null,
    id: string,
    password?: string
  ): Promise<ResponseData>;
}

interface ResponseServiceDeps {
  responseRepository: ResponseRepository;
  threadRepository: ThreadRepository;
  boardRepository: BoardRepository;
  roleService: RoleService;
}

export function createResponseService(deps: ResponseServiceDeps): ResponseService {
  const { responseRepository, threadRepository, boardRepository, roleService } = deps;

  async function comparePassword(password: string, hash: string): Promise<boolean> {
    try {
      return await passwordGate.verify(password, hash);
    } catch (error) {
      if (isPasswordGateBusy(error)) {
        throw new ResponseServiceError("Too many requests", "TOO_MANY_REQUESTS");
      }
      throw error;
    }
  }

  async function verifyThreadPassword(
    threadId: number,
    password?: string
  ): Promise<boolean> {
    if (!password) return false;
    const thread = await threadRepository.findById(threadId);
    if (!thread) return false;
    return comparePassword(password, thread.password);
  }

  return {
    async findByThreadId(
      threadId: number,
      options?: { limit?: number; offset?: number; includeDeleted?: boolean; includeHidden?: boolean; filter?: ResponseFilter },
      boardId?: string
    ): Promise<ResponseData[]> {
      const thread = await threadRepository.findById(threadId);
      if (!thread || thread.deleted) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }
      if (boardId && thread.boardId !== boardId) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }

      return responseRepository.findByThreadId(threadId, options);
    },

    async findByRange(
      threadId: number,
      range: ResponseRangeType,
      boardId?: string,
      filter?: ResponseFilter
    ): Promise<ResponseData[]> {
      const thread = await threadRepository.findById(threadId);
      if (!thread || thread.deleted || !thread.published) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }
      if (boardId && thread.boardId !== boardId) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }

      // Policy: the thread body (seq 0) is always shown, even when a user
      // filter would exclude it. Fetch it separately and prepend if missing.
      const withThreadBody = async (
        fetchFiltered: () => Promise<ResponseData[]>
      ): Promise<ResponseData[]> => {
        if (!filter) {
          return fetchFiltered();
        }
        const [firstResponse, responses] = await Promise.all([
          responseRepository.findByThreadIdAndSeq(threadId, 0),
          fetchFiltered(),
        ]);
        if (
          firstResponse &&
          !firstResponse.deleted &&
          firstResponse.visible &&
          !responses.some((r) => r.seq === 0)
        ) {
          return [firstResponse, ...responses];
        }
        return responses;
      };

      const fetchResponses = async () => {
        switch (range.type) {
          case "all":
            return withThreadBody(() =>
              responseRepository.findByThreadId(threadId, { limit: 10000, filter })
            );
          case "recent":
            return withThreadBody(() =>
              responseRepository.findRecentByThreadId(threadId, {
                limit: range.limit,
                filter,
              })
            );
          case "single": {
            // Always include seq 0 (thread body) plus the requested seq
            const responses: ResponseData[] = [];
            const [firstResponse, singleResponse] = await Promise.all([
              responseRepository.findByThreadIdAndSeq(threadId, 0),
              range.seq === 0
                ? Promise.resolve(null)
                : responseRepository.findByThreadIdAndSeq(threadId, range.seq),
            ]);
            if (firstResponse && !firstResponse.deleted && firstResponse.visible) {
              responses.push(firstResponse);
            }
            if (singleResponse && !singleResponse.deleted && singleResponse.visible) {
              responses.push(singleResponse);
            }
            return responses;
          }
          case "range": {
            // If range doesn't include 0, we need to fetch it separately
            if (range.startSeq > 0) {
              const [firstResponse, rangeResponses] = await Promise.all([
                responseRepository.findByThreadIdAndSeq(threadId, 0),
                responseRepository.findByThreadIdAndSeqRange(threadId, {
                  startSeq: range.startSeq,
                  endSeq: range.endSeq,
                  limit: range.limit,
                  filter,
                }),
              ]);
              const responses: ResponseData[] = [];
              if (firstResponse && !firstResponse.deleted && firstResponse.visible) {
                responses.push(firstResponse);
              }
              responses.push(...rangeResponses);
              return responses;
            }
            return responseRepository.findByThreadIdAndSeqRange(threadId, {
              startSeq: range.startSeq,
              endSeq: range.endSeq,
              limit: range.limit,
              filter,
            });
          }
        }
      };

      return fetchResponses();
    },

    async countByThreadId(threadId: number): Promise<number> {
      return responseRepository.countByThreadId(threadId);
    },

    async findById(id: string, boardId?: string): Promise<ResponseData> {
      const response = await responseRepository.findById(id);
      if (!response || response.deleted) {
        throw new ResponseServiceError("Response not found", "NOT_FOUND");
      }
      if (boardId && response.boardId !== boardId) {
        throw new ResponseServiceError("Response not found", "NOT_FOUND");
      }
      return response;
    },

    async findByBoardId(
      boardId: string,
      options?: {
        limit?: number;
        searchType?: SearchType;
        search?: string;
        cursor?: AdminResponseCursor | null;
        includeDeleted?: boolean;
      }
    ): Promise<FindByBoardIdResult> {
      const { limit = 100, searchType, search: rawSearch, cursor, includeDeleted = false } = options ?? {};
      // A whitespace-only search is no search at all
      const trimmed = rawSearch?.trim();
      const search = trimmed ? rawSearch : undefined;

      // Content search uses chunked cursor-based search (with scanned count)
      if (searchType === "content" && search) {
        // Convert AdminResponseCursor to ContentSearchCursor if present
        const contentCursor: ContentSearchCursor | null = cursor
          ? { createdAt: cursor.createdAt, id: cursor.id, scanned: 0 }
          : null;
        const result = await responseRepository.findByBoardIdChunked(
          boardId,
          search,
          { limit, cursor: contentCursor, includeDeleted }
        );
        return {
          data: result.data,
          hasMore: result.hasMore,
          nextCursor: result.nextCursor
            ? { createdAt: result.nextCursor.createdAt, id: result.nextCursor.id }
            : null,
          scanned: result.scanned,
        };
      }

      // Other searches use cursor-based pagination
      let filter: AdminResponseFilter | undefined;
      if (searchType && search) {
        if (searchType === "email") filter = { emailHash: hashEmail(trimmed!) };
        else if (searchType === "userId") filter = { userId: trimmed! };
        else filter = { [searchType]: search };
      }

      const result = await responseRepository.findByBoardIdCursor(boardId, {
        limit,
        cursor,
        includeDeleted,
        filter,
      });

      return {
        data: result.data,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
      };
    },

    async create(data: CreateResponseInput): Promise<ResponseData> {
      const thread = await threadRepository.findById(data.threadId);
      if (!thread || thread.deleted) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }

      if (thread.ended) {
        throw new ResponseServiceError("Thread is ended", "BAD_REQUEST");
      }

      // Check maxResponsesPerThread limit
      const board = await boardRepository.findById(thread.boardId);
      if (!board) {
        throw new ResponseServiceError("Board not found", "NOT_FOUND");
      }

      // maxResponsesPerThread means max seq value (0-indexed)
      // So if maxResponsesPerThread is 1000, we allow seq 0~1000 (1001 total responses)
      const currentCount = await responseRepository.countByThreadId(data.threadId);
      if (currentCount > board.maxResponsesPerThread) {
        throw new ResponseServiceError("Thread has reached maximum responses", "BAD_REQUEST");
      }

      // Extract noup flag before passing to repository (repository doesn't need it)
      const { noup, ...repoData } = data;
      const response = await responseRepository.create({
        ...repoData,
        boardId: thread.boardId,
      });

      // If this response reaches the max limit, end the thread
      // seq starts from 0, so seq == maxResponsesPerThread means we have maxResponsesPerThread + 1 responses
      if (response.seq >= board.maxResponsesPerThread) {
        await threadRepository.update(data.threadId, { ended: true });
      } else if (!noup) {
        // 새 응답 추가 시 스레드 범프 (noup이 아닌 경우에만)
        await threadRepository.updateBumpTime(data.threadId);
      }

      // Invalidate cache
      invalidateCache(CACHE_TAGS.responses(data.threadId));
      invalidateCache(CACHE_TAGS.thread(data.threadId));
      invalidateCache(CACHE_TAGS.threadsByBoard(thread.boardId));

      return response;
    },

    async update(
      userId: string,
      id: string,
      data: UpdateResponseInput
    ): Promise<ResponseData> {
      const response = await responseRepository.findById(id);
      if (!response) {
        throw new ResponseServiceError("Response not found", "NOT_FOUND");
      }

      // If response is deleted, only allow restoring (setting deleted to false)
      if (response.deleted && data.deleted !== false) {
        throw new ResponseServiceError("Response not found", "NOT_FOUND");
      }

      // seq 0 (thread body) cannot be modified via response API
      if (response.seq === 0 && (data.visible !== undefined || data.deleted !== undefined)) {
        throw new ResponseServiceError("Cannot modify thread body response", "BAD_REQUEST");
      }

      const thread = await threadRepository.findById(response.threadId);
      if (!thread) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }

      const hasPermission = await roleService.canManageBoard(userId, thread.boardId);
      if (!hasPermission) {
        throw new ResponseServiceError("Permission denied", "FORBIDDEN");
      }

      const result = await responseRepository.update(id, data);

      // Invalidate cache
      invalidateCache(CACHE_TAGS.responses(response.threadId));
      invalidateCache(CACHE_TAGS.thread(response.threadId));

      return result;
    },

    async updateWithPassword(
      id: string,
      password: string,
      data: { visible?: boolean }
    ): Promise<ResponseData> {
      const response = await responseRepository.findById(id);
      if (!response) {
        throw new ResponseServiceError("Response not found", "NOT_FOUND");
      }

      // seq 0 (thread body) cannot be modified via response API
      if (response.seq === 0) {
        throw new ResponseServiceError("Cannot modify thread body response", "BAD_REQUEST");
      }

      // Password holders can restore hidden responses, so we don't check response.deleted here
      // But they cannot restore deleted responses (deleted can only be managed by admins)
      if (response.deleted) {
        throw new ResponseServiceError("Response not found", "NOT_FOUND");
      }

      const passwordValid = await verifyThreadPassword(response.threadId, password);
      if (!passwordValid) {
        throw new ResponseServiceError("Invalid password", "FORBIDDEN");
      }

      const result = await responseRepository.update(id, { visible: data.visible });

      // Invalidate cache
      invalidateCache(CACHE_TAGS.responses(response.threadId));

      return result;
    },

    async setVisibleMany(
      auth: { userId: string } | { password: string },
      threadId: number,
      ids: string[],
      visible: boolean
    ): Promise<{ count: number }> {
      const thread = await threadRepository.findById(threadId);
      if (!thread || thread.deleted) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }

      if ("userId" in auth) {
        const hasPermission = await roleService.canManageBoard(auth.userId, thread.boardId);
        if (!hasPermission) {
          throw new ResponseServiceError("Permission denied", "FORBIDDEN");
        }
      } else {
        // One password check for the whole batch
        const passwordValid = await comparePassword(auth.password, thread.password);
        if (!passwordValid) {
          throw new ResponseServiceError("Invalid password", "FORBIDDEN");
        }
      }

      const count = await responseRepository.setVisibleMany(threadId, ids, visible);

      invalidateCache(CACHE_TAGS.responses(threadId));
      invalidateCache(CACHE_TAGS.thread(threadId));

      return { count };
    },

    async delete(
      userId: string | null,
      id: string,
      password?: string
    ): Promise<ResponseData> {
      const response = await responseRepository.findById(id);
      if (!response || response.deleted) {
        throw new ResponseServiceError("Response not found", "NOT_FOUND");
      }

      // seq 0 (thread body) cannot be deleted via response API
      if (response.seq === 0) {
        throw new ResponseServiceError("Cannot delete thread body response", "BAD_REQUEST");
      }

      const thread = await threadRepository.findById(response.threadId);
      if (!thread) {
        throw new ResponseServiceError("Thread not found", "NOT_FOUND");
      }

      const hasPermission = await roleService.canManageBoard(userId ?? "", thread.boardId);
      const passwordValid = await verifyThreadPassword(response.threadId, password);

      if (!hasPermission && !passwordValid) {
        throw new ResponseServiceError("Permission denied", "FORBIDDEN");
      }

      const result = await responseRepository.delete(id);

      // Invalidate cache
      invalidateCache(CACHE_TAGS.responses(response.threadId));
      invalidateCache(CACHE_TAGS.thread(response.threadId));

      return result;
    },
  };
}

export const responseService = createResponseService({
  responseRepository: defaultResponseRepository,
  threadRepository: defaultThreadRepository,
  boardRepository: defaultBoardRepository,
  roleService: defaultRoleService,
});
