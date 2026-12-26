import bcrypt from "bcryptjs";
import { hashEmail } from "@/lib/auth/email-hash";
import { createResponseService } from "@/lib/services/response";
import { passwordGate } from "@/lib/auth/password-gate";
import { RoleService } from "@/lib/services/role";
import { ResponseRepository, ResponseData } from "@/lib/repositories/interfaces/response";
import { ThreadRepository, ThreadData } from "@/lib/repositories/interfaces/thread";
import { BoardRepository, BoardData } from "@/lib/repositories/interfaces/board";

jest.mock("bcryptjs");

const mockedBcrypt = bcrypt as jest.Mocked<typeof bcrypt>;

describe("ResponseService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // A password verified in one test must not be remembered in the next
    passwordGate.reset();
    mockedBcrypt.compare.mockImplementation((password: string, hash: string) =>
      Promise.resolve(hash === `hashed_${password}`)
    );
  });

  const mockBoard: BoardData = {
    id: "test-board",
    name: "Test Board",
    threadsPerPage: 20,
    responsesPerPage: 50,
    maxResponsesPerThread: 1000,
    blockForeignIp: false,
    blockIpRanges: false,
    verifiedOnly: false,
    writeLocked: false,
    deleted: false,
    defaultUsername: "anonymous",
    showUserCount: false,
    uploadMaxSize: 5242880,
    uploadMimeTypes: "image/png,image/jpeg,image/gif,image/webp",
    threadCount: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockThread: ThreadData = {
    id: 1,
    boardId: "test-board",
    title: "Test Thread",
    password: "hashed_thread-password",
    username: "testuser",
    userId: null,
    ended: false,
    deleted: false,
    published: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    top: false,
    responseCount: 1,
  };

  const mockResponse: ResponseData = {
    id: "response-1",
    threadId: 1,
    boardId: "test-board",
    seq: 0,
    username: "testuser",
    authorId: "author-123",
    userId: null,
    ip: "127.0.0.1",
    content: "Test content",
    attachment: null,
    visible: true,
    deleted: false,
    createdAt: new Date(),
  };

  const createMockResponseRepo = (): jest.Mocked<ResponseRepository> => ({
    findByThreadId: jest.fn(),
    findById: jest.fn(),
    findByThreadIdAndSeq: jest.fn(),
    findByThreadIdAndSeqRange: jest.fn(),
    findRecentByThreadId: jest.fn(),
    findByBoardIdCursor: jest.fn(),
    findByBoardIdChunked: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    setVisibleMany: jest.fn(),
    delete: jest.fn(),
    countByThreadId: jest.fn(),
  });

  const createMockThreadRepo = (): jest.Mocked<ThreadRepository> => ({
    findByBoardId: jest.fn(),
    findByBoardIdWithResponseCount: jest.fn(),
    findByBoardIdWithCount: jest.fn(),
    countByBoardId: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    updateBumpTime: jest.fn(),
  });

  const createMockRoleService = (
    overrides: Partial<jest.Mocked<RoleService>> = {}
  ): jest.Mocked<RoleService> => ({
    getUserRoles: jest.fn().mockResolvedValue([]),
    isAdmin: jest.fn().mockResolvedValue(false),
    isVerified: jest.fn().mockResolvedValue(false),
    canManageBoard: jest.fn().mockResolvedValue(false),
    listManagedBoardIds: jest.fn().mockResolvedValue([]),
    ...overrides,
  });

  const createMockBoardRepo = (): jest.Mocked<BoardRepository> => ({
    findAll: jest.fn(),
    findAllWithThreadCount: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateConfig: jest.fn(),
  });

  describe("findByThreadId", () => {
    it("should return responses for a valid thread", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockResponseRepo.findByThreadId.mockResolvedValue([mockResponse]);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.findByThreadId(1);

      expect(result).toEqual([mockResponse]);
      expect(mockThreadRepo.findById).toHaveBeenCalledWith(1);
      expect(mockResponseRepo.findByThreadId).toHaveBeenCalledWith(1, undefined);
    });

    it("should throw NOT_FOUND when thread does not exist", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(null);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.findByThreadId(999)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("should throw NOT_FOUND when thread is deleted", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue({ ...mockThread, deleted: true });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.findByThreadId(1)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("should throw NOT_FOUND when boardId does not match the thread's board", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(mockThread); // boardId: "test-board"

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(
        service.findByThreadId(1, undefined, "wrong-board")
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect(mockResponseRepo.findByThreadId).not.toHaveBeenCalled();
    });

    it("should return responses when boardId matches the thread's board", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(mockThread); // boardId: "test-board"
      mockResponseRepo.findByThreadId.mockResolvedValue([mockResponse]);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.findByThreadId(1, undefined, "test-board");

      expect(result).toEqual([mockResponse]);
    });
  });

  describe("findByRange", () => {
    it("should return responses for a valid published thread", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockResponseRepo.findByThreadIdAndSeqRange.mockResolvedValue([mockResponse]);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.findByRange(1, { type: "range", startSeq: 1, endSeq: 5 });

      expect(result).toEqual([mockResponse]);
    });

    it("should throw NOT_FOUND when thread is not published", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue({ ...mockThread, published: false });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.findByRange(1, { type: "range", startSeq: 1, endSeq: 5 })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("should throw NOT_FOUND when boardId does not match", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(mockThread); // boardId: "test-board"

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      // Pass a different boardId
      await expect(service.findByRange(1, { type: "range", startSeq: 1, endSeq: 5 }, "wrong-board")).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("should pass when boardId matches", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(mockThread); // boardId: "test-board"
      mockResponseRepo.findByThreadIdAndSeqRange.mockResolvedValue([mockResponse]);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      // Pass matching boardId
      const result = await service.findByRange(1, { type: "range", startSeq: 1, endSeq: 5 }, "test-board");

      expect(result).toEqual([mockResponse]);
    });

    describe("thread body (seq 0) is always included when a filter is active", () => {
      const filter = { usernames: ["other"] };
      const body = { ...mockResponse, id: "body", seq: 0, username: "testuser" };
      const reply = { ...mockResponse, id: "reply-3", seq: 3, username: "other" };

      function setup() {
        const mockResponseRepo = createMockResponseRepo();
        const mockThreadRepo = createMockThreadRepo();
        mockThreadRepo.findById.mockResolvedValue(mockThread);
        mockResponseRepo.findByThreadIdAndSeq.mockResolvedValue(body);
        const service = createResponseService({
          responseRepository: mockResponseRepo,
          threadRepository: mockThreadRepo,
          boardRepository: createMockBoardRepo(),
          roleService: createMockRoleService(),
        });
        return { service, mockResponseRepo };
      }

      it("prepends seq 0 for 'all' when the filter excludes it", async () => {
        const { service, mockResponseRepo } = setup();
        mockResponseRepo.findByThreadId.mockResolvedValue([reply]);

        const result = await service.findByRange(1, { type: "all" }, undefined, filter);

        expect(mockResponseRepo.findByThreadIdAndSeq).toHaveBeenCalledWith(1, 0);
        expect(result.map((r) => r.seq)).toEqual([0, 3]);
      });

      it("prepends seq 0 for 'recent' when the filter excludes it", async () => {
        const { service, mockResponseRepo } = setup();
        mockResponseRepo.findRecentByThreadId.mockResolvedValue([reply]);

        const result = await service.findByRange(1, { type: "recent", limit: 10 }, undefined, filter);

        expect(mockResponseRepo.findRecentByThreadId).toHaveBeenCalledWith(1, { limit: 10, filter });
        expect(result.map((r) => r.seq)).toEqual([0, 3]);
      });

      it("does not duplicate seq 0 when the filtered query already returned it", async () => {
        const { service, mockResponseRepo } = setup();
        mockResponseRepo.findByThreadId.mockResolvedValue([body, reply]);

        const result = await service.findByRange(1, { type: "all" }, undefined, filter);

        expect(result.map((r) => r.id)).toEqual(["body", "reply-3"]);
      });

      it("omits seq 0 when it is hidden or deleted", async () => {
        const { service, mockResponseRepo } = setup();
        mockResponseRepo.findByThreadIdAndSeq.mockResolvedValue({ ...body, visible: false });
        mockResponseRepo.findByThreadId.mockResolvedValue([reply]);

        const result = await service.findByRange(1, { type: "all" }, undefined, filter);

        expect(result.map((r) => r.seq)).toEqual([3]);
      });

      it("does not query seq 0 separately when there is no filter", async () => {
        const { service, mockResponseRepo } = setup();
        mockResponseRepo.findByThreadId.mockResolvedValue([body, reply]);

        await service.findByRange(1, { type: "all" });

        expect(mockResponseRepo.findByThreadIdAndSeq).not.toHaveBeenCalled();
      });
    });

    it("passes an optional limit through for 'range'", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockResponseRepo.findByThreadIdAndSeq.mockResolvedValue(mockResponse);
      mockResponseRepo.findByThreadIdAndSeqRange.mockResolvedValue([]);
      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: createMockRoleService(),
      });
      const filter = { authorIds: ["a"] };

      await service.findByRange(1, { type: "range", startSeq: 1, endSeq: 20, limit: 5 }, undefined, filter);

      expect(mockResponseRepo.findByThreadIdAndSeqRange).toHaveBeenCalledWith(1, {
        startSeq: 1,
        endSeq: 20,
        limit: 5,
        filter,
      });
    });
  });

  describe("findByBoardId search", () => {
    const originalSecret = process.env.EMAIL_HASH_SECRET;

    afterEach(() => {
      if (originalSecret === undefined) {
        delete process.env.EMAIL_HASH_SECRET;
      } else {
        process.env.EMAIL_HASH_SECRET = originalSecret;
      }
    });

    const setup = () => {
      const mockResponseRepo = createMockResponseRepo();
      mockResponseRepo.findByBoardIdCursor.mockResolvedValue({
        data: [],
        hasMore: false,
        nextCursor: null,
      });
      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: createMockThreadRepo(),
        boardRepository: createMockBoardRepo(),
        roleService: createMockRoleService(),
      });
      return { service, mockResponseRepo };
    };

    it("hashes an email search", async () => {
      process.env.EMAIL_HASH_SECRET = "test-secret";
      const { service, mockResponseRepo } = setup();

      await service.findByBoardId("free", { searchType: "email", search: " User@Example.com " });

      expect(mockResponseRepo.findByBoardIdCursor).toHaveBeenCalledWith(
        "free",
        expect.objectContaining({ filter: { emailHash: hashEmail("user@example.com") } })
      );
    });

    it("passes a user id search through trimmed", async () => {
      const { service, mockResponseRepo } = setup();

      await service.findByBoardId("free", { searchType: "userId", search: " cm123 " });

      expect(mockResponseRepo.findByBoardIdCursor).toHaveBeenCalledWith(
        "free",
        expect.objectContaining({ filter: { userId: "cm123" } })
      );
    });

    it("treats a whitespace-only email search as no search", async () => {
      const { service, mockResponseRepo } = setup();

      await service.findByBoardId("free", { searchType: "email", search: "   " });

      expect(mockResponseRepo.findByBoardIdCursor).toHaveBeenCalledWith(
        "free",
        expect.objectContaining({ filter: undefined })
      );
    });

    it("treats a whitespace-only user id search as no search", async () => {
      const { service, mockResponseRepo } = setup();

      await service.findByBoardId("free", { searchType: "userId", search: "   " });

      expect(mockResponseRepo.findByBoardIdCursor).toHaveBeenCalledWith(
        "free",
        expect.objectContaining({ filter: undefined })
      );
    });

    it("treats a whitespace-only content search as no search", async () => {
      const { service, mockResponseRepo } = setup();

      await service.findByBoardId("free", { searchType: "content", search: "   " });

      expect(mockResponseRepo.findByBoardIdChunked).not.toHaveBeenCalled();
      expect(mockResponseRepo.findByBoardIdCursor).toHaveBeenCalledWith(
        "free",
        expect.objectContaining({ filter: undefined })
      );
    });

    it("rejects an email search when EMAIL_HASH_SECRET is not set", async () => {
      delete process.env.EMAIL_HASH_SECRET;
      const { service } = setup();

      await expect(
        service.findByBoardId("free", { searchType: "email", search: "user@example.com" })
      ).rejects.toThrow("EMAIL_HASH_SECRET is not set");
    });

    it("keeps username searches as they were", async () => {
      const { service, mockResponseRepo } = setup();

      await service.findByBoardId("free", { searchType: "username", search: "abc" });

      expect(mockResponseRepo.findByBoardIdCursor).toHaveBeenCalledWith(
        "free",
        expect.objectContaining({ filter: { username: "abc" } })
      );
    });
  });

  describe("findById", () => {
    it("should return response when found", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(mockResponse);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.findById("response-1");

      expect(result).toEqual(mockResponse);
    });

    it("should throw NOT_FOUND when response does not exist", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(null);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.findById("non-existent")).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("should throw NOT_FOUND when response is deleted", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue({ ...mockResponse, deleted: true });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.findById("response-1")).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("should throw NOT_FOUND when boardId does not match the response's board", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(mockResponse); // boardId: "test-board"

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(
        service.findById("response-1", "wrong-board")
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("should return response when boardId matches the response's board", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(mockResponse); // boardId: "test-board"

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.findById("response-1", "test-board");

      expect(result).toEqual(mockResponse);
    });
  });

  describe("create", () => {
    const createInput = {
      threadId: 1,
      username: "newuser",
      authorId: "author-456",
      ip: "192.168.1.1",
      content: "New response",
    };

    it("should create response when thread exists", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();
      const mockBoardRepo = createMockBoardRepo();

      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockBoardRepo.findById.mockResolvedValue(mockBoard);
      mockResponseRepo.countByThreadId.mockResolvedValue(0);
      mockResponseRepo.create.mockResolvedValue({ ...mockResponse, ...createInput, seq: 1 });
      mockThreadRepo.updateBumpTime.mockResolvedValue(mockThread);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: mockBoardRepo,
        roleService: mockRoleService,
      });

      const result = await service.create(createInput);

      expect(result.content).toBe("New response");
      expect(mockResponseRepo.create).toHaveBeenCalledWith({
        ...createInput,
        boardId: mockThread.boardId,
      });
      expect(mockThreadRepo.updateBumpTime).toHaveBeenCalledWith(1);
    });

    it("should throw NOT_FOUND when thread does not exist", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue(null);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.create(createInput)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect(mockResponseRepo.create).not.toHaveBeenCalled();
    });

    it("should throw BAD_REQUEST when thread is ended", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockThreadRepo.findById.mockResolvedValue({ ...mockThread, ended: true });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.create(createInput)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(mockResponseRepo.create).not.toHaveBeenCalled();
    });
  });

  describe("update", () => {
    const updateInput = { content: "Updated content" };

    it("should update response when user can manage the board", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(mockResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockRoleService.canManageBoard.mockResolvedValue(true);
      mockResponseRepo.update.mockResolvedValue({ ...mockResponse, ...updateInput });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.update("user-1", "response-1", updateInput);

      expect(result.content).toBe("Updated content");
      expect(mockRoleService.canManageBoard).toHaveBeenCalledWith("user-1", mockThread.boardId);
    });

    it("should update response when user has a board admin role", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(mockResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockRoleService.canManageBoard.mockResolvedValue(true);
      mockResponseRepo.update.mockResolvedValue({ ...mockResponse, ...updateInput });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.update("user-1", "response-1", updateInput);

      expect(result.content).toBe("Updated content");
      expect(mockRoleService.canManageBoard).toHaveBeenCalledWith("user-1", mockThread.boardId);
    });

    it("should throw FORBIDDEN when user has no permission", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(mockResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockRoleService.canManageBoard.mockResolvedValue(false);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.update("user-1", "response-1", updateInput)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect(mockResponseRepo.update).not.toHaveBeenCalled();
    });

    it("should throw NOT_FOUND when response does not exist", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(null);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.update("user-1", "non-existent", updateInput)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });
  });

  describe("delete", () => {
    // Response with seq > 0 for delete tests (seq 0 cannot be deleted)
    const deletableResponse = { ...mockResponse, seq: 1 };

    it("should delete response when user has a board admin role", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(deletableResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockRoleService.canManageBoard.mockResolvedValue(true);
      mockResponseRepo.delete.mockResolvedValue({ ...deletableResponse, deleted: true });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.delete("user-1", "response-1");

      expect(result.deleted).toBe(true);
      expect(mockRoleService.canManageBoard).toHaveBeenCalledWith("user-1", mockThread.boardId);
    });

    it("should delete response with correct thread password", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(deletableResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockRoleService.canManageBoard.mockResolvedValue(false);
      mockResponseRepo.delete.mockResolvedValue({ ...deletableResponse, deleted: true });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      const result = await service.delete(null, "response-1", "thread-password");

      expect(result.deleted).toBe(true);
    });

    it("should throw FORBIDDEN when user has no permission and wrong password", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(deletableResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockRoleService.canManageBoard.mockResolvedValue(false);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(
        service.delete(null, "response-1", "wrong-password")
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect(mockResponseRepo.delete).not.toHaveBeenCalled();
    });

    it("should throw BAD_REQUEST when trying to delete seq 0 response", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(mockResponse); // seq: 0
      mockRoleService.canManageBoard.mockResolvedValue(true);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.delete("user-1", "response-1")).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    });

    it("should throw NOT_FOUND when response does not exist", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      const mockRoleService = createMockRoleService();

      mockResponseRepo.findById.mockResolvedValue(null);

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: mockRoleService,
      });

      await expect(service.delete("user-1", "non-existent")).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("still allows password-based deletion without any role", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();

      mockResponseRepo.findById.mockResolvedValue(deletableResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockResponseRepo.delete.mockResolvedValue({ ...deletableResponse, deleted: true });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: createMockRoleService({
          canManageBoard: jest.fn().mockResolvedValue(false),
        }),
      });

      await expect(
        service.delete("", "response-1", "thread-password")
      ).resolves.not.toThrow();
    });

    it("allows a board admin to delete without a password", async () => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();

      mockResponseRepo.findById.mockResolvedValue(deletableResponse);
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockResponseRepo.delete.mockResolvedValue({ ...deletableResponse, deleted: true });

      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: createMockRoleService({
          canManageBoard: jest.fn().mockResolvedValue(true),
        }),
      });

      await expect(
        service.delete("u1", "response-1", undefined)
      ).resolves.not.toThrow();
    });
  });

  describe("setVisibleMany", () => {
    const setup = (roleOverrides: Partial<jest.Mocked<RoleService>> = {}) => {
      const mockResponseRepo = createMockResponseRepo();
      const mockThreadRepo = createMockThreadRepo();
      mockThreadRepo.findById.mockResolvedValue(mockThread);
      mockResponseRepo.setVisibleMany.mockResolvedValue(3);
      const service = createResponseService({
        responseRepository: mockResponseRepo,
        threadRepository: mockThreadRepo,
        boardRepository: createMockBoardRepo(),
        roleService: createMockRoleService(roleOverrides),
      });
      return { service, mockResponseRepo, mockThreadRepo };
    };

    it("checks the thread password once for any number of responses", async () => {
      const { service, mockResponseRepo } = setup();
      const ids = Array.from({ length: 1000 }, (_, i) => `r-${i}`);

      const result = await service.setVisibleMany(
        { password: "thread-password" },
        1,
        ids,
        false
      );

      expect(result).toEqual({ count: 3 });
      expect(mockedBcrypt.compare).toHaveBeenCalledTimes(1);
      expect(mockResponseRepo.setVisibleMany).toHaveBeenCalledTimes(1);
      expect(mockResponseRepo.setVisibleMany).toHaveBeenCalledWith(1, ids, false);
    });

    it("rejects a wrong password without touching responses", async () => {
      const { service, mockResponseRepo } = setup();

      await expect(
        service.setVisibleMany({ password: "wrong" }, 1, ["r-1"], false)
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mockResponseRepo.setVisibleMany).not.toHaveBeenCalled();
    });

    it("lets a board admin through without a password check", async () => {
      const { service, mockResponseRepo } = setup({
        canManageBoard: jest.fn().mockResolvedValue(true),
      });

      await service.setVisibleMany({ userId: "u1" }, 1, ["r-1"], true);

      expect(mockedBcrypt.compare).not.toHaveBeenCalled();
      expect(mockResponseRepo.setVisibleMany).toHaveBeenCalledWith(1, ["r-1"], true);
    });

    it("rejects a user who cannot manage the board", async () => {
      const { service, mockResponseRepo } = setup();

      await expect(
        service.setVisibleMany({ userId: "u1" }, 1, ["r-1"], false)
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mockResponseRepo.setVisibleMany).not.toHaveBeenCalled();
    });

    it("throws NOT_FOUND for a missing or deleted thread", async () => {
      const { service, mockThreadRepo } = setup();
      mockThreadRepo.findById.mockResolvedValue({ ...mockThread, deleted: true });

      await expect(
        service.setVisibleMany({ password: "thread-password" }, 1, ["r-1"], false)
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("answers TOO_MANY_REQUESTS when the password gate is full", async () => {
      const { service, mockResponseRepo } = setup();
      // Never-settling comparisons fill the queue
      mockedBcrypt.compare.mockImplementation(() => new Promise<boolean>(() => {}));
      for (let i = 0; i < 10; i++) {
        void service.setVisibleMany({ password: `guess-${i}` }, 1, ["r-1"], false).catch(() => {});
      }
      await new Promise((resolve) => setImmediate(resolve));

      await expect(
        service.setVisibleMany({ password: "one-more" }, 1, ["r-1"], false)
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      expect(mockResponseRepo.setVisibleMany).not.toHaveBeenCalled();
    });
  });
});
