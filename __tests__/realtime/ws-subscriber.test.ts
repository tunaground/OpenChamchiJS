import { WsSubscriber } from "@/lib/realtime/adapters/ws/subscriber";

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("WsSubscriber", () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    FakeWebSocket.instances = [];
    fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ token: "t" }) }));
    (global as unknown as { fetch: unknown }).fetch = fetchMock;
    (global as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  async function connected(subscriber: WsSubscriber) {
    const promise = subscriber.connect();
    await flush();
    FakeWebSocket.instances[FakeWebSocket.instances.length - 1].open();
    await promise;
  }

  it("opens one socket for concurrent connect() calls", async () => {
    const subscriber = new WsSubscriber("ws://x/ws");
    const all = Promise.all([subscriber.connect(), subscriber.connect(), subscriber.connect()]);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    FakeWebSocket.instances[0].open();
    await all;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("notifies every connection listener and stops after removal", async () => {
    const subscriber = new WsSubscriber("ws://x/ws");
    const first = jest.fn();
    const second = jest.fn();
    const offFirst = subscriber.onConnectionChange(first);
    subscriber.onConnectionChange(second);

    await connected(subscriber);
    expect(first).toHaveBeenCalledWith(true);
    expect(second).toHaveBeenCalledWith(true);

    offFirst();
    FakeWebSocket.instances[0].close();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenLastCalledWith(false);
  });

  it("restores subscriptions before reporting a reconnection", async () => {
    const subscriber = new WsSubscriber("ws://x/ws");
    await connected(subscriber);
    subscriber.subscribe("thread:1", "new-response", jest.fn());

    let sentWhenNotified: unknown[] | null = null;
    subscriber.onConnectionChange((isConnected) => {
      if (isConnected) sentWhenNotified = [...FakeWebSocket.instances[1].sent];
    });

    FakeWebSocket.instances[0].close();
    jest.advanceTimersByTime(3000);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
    FakeWebSocket.instances[1].open();

    expect(sentWhenNotified).toEqual([{ type: "subscribe", channel: "thread:1" }]);
  });

  it("keeps retrying when the token request fails", async () => {
    const subscriber = new WsSubscriber("ws://x/ws");
    await connected(subscriber);

    fetchMock.mockRejectedValue(new TypeError("offline"));
    FakeWebSocket.instances[0].close();

    // 3s, then 6s: both attempts fail without ever opening a socket
    jest.advanceTimersByTime(3000);
    await flush();
    jest.advanceTimersByTime(6000);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(FakeWebSocket.instances).toHaveLength(1);

    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ token: "t" }) });
    jest.advanceTimersByTime(12000);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("rejects a failed first attempt and retries it", async () => {
    const subscriber = new WsSubscriber("ws://x/ws");
    const promise = subscriber.connect();
    await flush();
    FakeWebSocket.instances[0].close();
    await expect(promise).rejects.toThrow("WebSocket connection failed");

    jest.advanceTimersByTime(3000);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("does not reconnect after disconnect()", async () => {
    const subscriber = new WsSubscriber("ws://x/ws");
    await connected(subscriber);
    subscriber.disconnect();
    jest.advanceTimersByTime(60000);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("delivers messages to the channel's subscriber", async () => {
    const subscriber = new WsSubscriber("ws://x/ws");
    await connected(subscriber);
    const callback = jest.fn();
    subscriber.subscribe("thread:1", "new-response", callback);
    FakeWebSocket.instances[0].onmessage?.({
      data: JSON.stringify({ type: "message", channel: "thread:1", event: "new-response", data: { seq: 5 } }),
    });
    expect(callback).toHaveBeenCalledWith({ seq: 5 });
  });
});
