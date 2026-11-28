import { WsPublisher } from "@/lib/realtime/adapters/ws/publisher";

jest.mock("@/lib/realtime/config.server", () => ({
  getWsApiUrl: jest.fn(async () => "http://ws:4000"),
  getWsApiKey: jest.fn(async () => "key"),
}));

describe("WsPublisher", () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    (global as unknown as { fetch: unknown }).fetch = fetchMock;
  });

  it("publishes once when the server accepts", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    await new WsPublisher().publish("thread:1", "new-response", { seq: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("retries once after a network error", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({ ok: true });
    await new WsPublisher().publish("thread:1", "new-response", {});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries once after a server error, then throws", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502, text: async () => "bad gateway" });
    await expect(new WsPublisher().publish("thread:1", "new-response", {})).rejects.toThrow(
      "WS publish failed (502)"
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a rejected request", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401, text: async () => "Unauthorized" });
    await expect(new WsPublisher().publish("thread:1", "new-response", {})).rejects.toThrow(
      "WS publish failed (401)"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
