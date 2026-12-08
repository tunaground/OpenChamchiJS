import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";

jest.mock("next-auth", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("bcryptjs", () => ({
  __esModule: true,
  default: { compare: jest.fn((password: string, hash: string) => Promise.resolve(hash === `hashed_${password}`)) },
}));

const setVisibleManyMock = jest.fn();
jest.mock("@/lib/services/response", () => {
  const { ServiceError } = jest.requireActual("@/lib/services/errors");
  class ResponseServiceError extends ServiceError {}
  return {
    ResponseServiceError,
    responseService: {
      setVisibleMany: (...args: unknown[]) => setVisibleManyMock(...args),
    },
  };
});

const deleteBansMock = jest.fn();
const deleteBansDirectMock = jest.fn();
jest.mock("@/lib/services/thread-ban", () => {
  const { ServiceError } = jest.requireActual("@/lib/services/errors");
  class ThreadBanServiceError extends ServiceError {}
  return {
    ThreadBanServiceError,
    threadBanService: {
      deleteBans: (...args: unknown[]) => deleteBansMock(...args),
      deleteBansDirect: (...args: unknown[]) => deleteBansDirectMock(...args),
    },
  };
});

const threadFindByIdMock = jest.fn();
jest.mock("@/lib/repositories/prisma/thread", () => ({
  threadRepository: { findById: (...args: unknown[]) => threadFindByIdMock(...args) },
}));

// The responses route pulls in the whole write path; none of it is under test here
jest.mock("@/lib/services/board", () => ({ boardService: {}, BoardServiceError: class {} }));
jest.mock("@/lib/services/role", () => ({ roleService: {} }));
jest.mock("@/lib/services/global-settings", () => ({ globalSettingsService: {} }));
jest.mock("@/lib/api/foreign-ip-check", () => ({}));
jest.mock("@/lib/api/write-lock-check", () => ({}));
jest.mock("@/lib/tom", () => ({}));
jest.mock("@/lib/repositories/prisma/user", () => ({ userRepository: {} }));
jest.mock("@/lib/realtime/publisher", () => ({}));
jest.mock("@/lib/realtime", () => ({}));
jest.mock("@/lib/storage", () => ({ StorageError: class {} }));
jest.mock("@/lib/utils/tripcode", () => ({}));
jest.mock("@/lib/push/notifier", () => ({ pushNotifier: {} }));

import { PATCH } from "@/app/api/boards/[boardId]/threads/[threadId]/responses/route";
import { DELETE } from "@/app/api/boards/[boardId]/threads/[threadId]/bans/route";
import { ThreadBanServiceError } from "@/lib/services/thread-ban";

const mockSession = getServerSession as jest.Mock;
const params = () => Promise.resolve({ boardId: "tuna", threadId: "1" });

function makeRequest(
  path: string,
  method: string,
  body: unknown,
  headers: Record<string, string> = {}
) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      host: "localhost",
      origin: "http://localhost",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSession.mockResolvedValue(null);
});

describe("PATCH /api/boards/[boardId]/threads/[threadId]/responses", () => {
  const path = "/api/boards/tuna/threads/1/responses";

  it("hands the whole selection to the service in one call with the password", async () => {
    setVisibleManyMock.mockResolvedValue({ count: 2 });

    const res = await PATCH(
      makeRequest(path, "PATCH", { ids: ["a", "b"], visible: false, password: "pw" }),
      { params: params() }
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 2 });
    expect(setVisibleManyMock).toHaveBeenCalledTimes(1);
    expect(setVisibleManyMock).toHaveBeenCalledWith({ password: "pw" }, 1, ["a", "b"], false);
  });

  it("uses the session when no password is sent", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1" } });
    setVisibleManyMock.mockResolvedValue({ count: 1 });

    const res = await PATCH(
      makeRequest(path, "PATCH", { ids: ["a"], visible: true }),
      { params: params() }
    );

    expect(res.status).toBe(200);
    expect(setVisibleManyMock).toHaveBeenCalledWith({ userId: "u1" }, 1, ["a"], true);
  });

  it("answers 401 with neither a password nor a session", async () => {
    const res = await PATCH(
      makeRequest(path, "PATCH", { ids: ["a"], visible: true }),
      { params: params() }
    );

    expect(res.status).toBe(401);
    expect(setVisibleManyMock).not.toHaveBeenCalled();
  });

  it("answers 400 for an empty selection", async () => {
    const res = await PATCH(
      makeRequest(path, "PATCH", { ids: [], visible: true, password: "pw" }),
      { params: params() }
    );

    expect(res.status).toBe(400);
  });

  it("answers 403 for a request from another origin", async () => {
    const res = await PATCH(
      makeRequest(path, "PATCH", { ids: ["a"], visible: true, password: "pw" }, {
        origin: "http://evil.example",
      }),
      { params: params() }
    );

    expect(res.status).toBe(403);
    expect(setVisibleManyMock).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/boards/[boardId]/threads/[threadId]/bans", () => {
  const path = "/api/boards/tuna/threads/1/bans";
  const passwordHeader = (pw: string) => ({
    "X-Thread-Password": btoa(encodeURIComponent(pw)),
  });

  it("lifts the bans in one call for the thread password", async () => {
    threadFindByIdMock.mockResolvedValue({ id: 1, password: "hashed_pw" });
    deleteBansDirectMock.mockResolvedValue({ count: 2 });

    const res = await DELETE(
      makeRequest(path, "DELETE", { banIds: ["b1", "b2"] }, passwordHeader("pw")),
      { params: params() }
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 2 });
    expect(deleteBansDirectMock).toHaveBeenCalledWith(1, ["b1", "b2"]);
  });

  it("answers 401 for a wrong password", async () => {
    threadFindByIdMock.mockResolvedValue({ id: 1, password: "hashed_pw" });

    const res = await DELETE(
      makeRequest(path, "DELETE", { banIds: ["b1"] }, passwordHeader("nope")),
      { params: params() }
    );

    expect(res.status).toBe(401);
    expect(deleteBansDirectMock).not.toHaveBeenCalled();
  });

  it("lets a board admin through without a password", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1" } });
    deleteBansMock.mockResolvedValue({ count: 1 });

    const res = await DELETE(
      makeRequest(path, "DELETE", { banIds: ["b1"] }),
      { params: params() }
    );

    expect(res.status).toBe(200);
    expect(deleteBansMock).toHaveBeenCalledWith("u1", 1, ["b1"]);
    expect(deleteBansDirectMock).not.toHaveBeenCalled();
  });

  it("falls back to the password for a signed-in user without permission", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1" } });
    deleteBansMock.mockRejectedValue(new ThreadBanServiceError("Permission denied", "FORBIDDEN"));
    threadFindByIdMock.mockResolvedValue({ id: 1, password: "hashed_pw" });
    deleteBansDirectMock.mockResolvedValue({ count: 1 });

    const res = await DELETE(
      makeRequest(path, "DELETE", { banIds: ["b1"] }, passwordHeader("pw")),
      { params: params() }
    );

    expect(res.status).toBe(200);
    expect(deleteBansDirectMock).toHaveBeenCalledWith(1, ["b1"]);
  });
});
