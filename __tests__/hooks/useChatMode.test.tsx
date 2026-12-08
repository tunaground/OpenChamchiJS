/**
 * @jest-environment jsdom
 */
import { renderHook, act } from "@testing-library/react";
import { useChatMode } from "@/lib/hooks/useChatMode";

type Listener = (connected: boolean) => void;

const fake = {
  listeners: new Set<Listener>(),
  live: null as ((data: unknown) => void) | null,
  calls: [] as string[],
  connect: jest.fn(async () => {}),
  disconnect: jest.fn(),
  subscribe: jest.fn((_channel: string, _event: string, callback: (data: unknown) => void) => {
    fake.live = callback;
    fake.calls.push("subscribe");
  }),
  unsubscribe: jest.fn(() => {
    fake.live = null;
  }),
  onConnectionChange: jest.fn((listener: Listener) => {
    fake.listeners.add(listener);
    return () => fake.listeners.delete(listener);
  }),
};

jest.mock("@/lib/realtime", () => ({
  getSubscriber: () => fake,
  CHANNELS: { thread: (id: number) => `thread:${id}` },
  EVENTS: { NEW_RESPONSE: "new-response" },
}));

const response = (seq: number) => ({ id: `r${seq}`, seq });

describe("useChatMode", () => {
  // Responses the server holds, by seq
  let stored: number[];
  let fetchMock: jest.Mock;
  let received: number[];

  const onResponses = (responses: Array<{ seq: number }>) => {
    received.push(...responses.map((r) => r.seq));
  };

  const fetchedFrom = () =>
    fetchMock.mock.calls.map(([url]) => Number(new URL(url, "http://x").searchParams.get("startSeq")));

  const settle = async () => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
  };

  const mount = async (initialSyncedSeq = 792, enabled = true) => {
    const view = renderHook(
      (props: { enabled: boolean; resetKey: unknown }) =>
        useChatMode(props.enabled, "board", 1, initialSyncedSeq, props.resetKey, onResponses as never),
      { initialProps: { enabled, resetKey: "a" as unknown } }
    );
    await settle();
    return view;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    stored = [];
    received = [];
    fake.listeners.clear();
    fake.live = null;
    fake.calls = [];
    jest.clearAllMocks();
    fetchMock = jest.fn(async (url: string) => {
      fake.calls.push("fetch");
      const startSeq = Number(new URL(url, "http://x").searchParams.get("startSeq"));
      // Like the API, range results start with the thread body
      const body = [response(0), ...stored.filter((seq) => seq >= startSeq).map(response)];
      return { ok: true, json: async () => body };
    });
    (global as unknown as { fetch: unknown }).fetch = fetchMock;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("subscribes before fetching what was written while the page loaded", async () => {
    stored = [793];
    await mount();
    expect(fake.calls.indexOf("subscribe")).toBeLessThan(fake.calls.lastIndexOf("fetch"));
    expect(received).toEqual([793]);
  });

  it("does nothing while disabled", async () => {
    stored = [793];
    await mount(792, false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fake.subscribe).not.toHaveBeenCalled();
  });

  it("fetches a response the channel skipped", async () => {
    await mount();
    fetchMock.mockClear();

    stored = [793, 794];
    act(() => fake.live!(response(794)));
    expect(received).toEqual([794]);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(fetchedFrom()).toEqual([793]);
    expect(received).toEqual([794, 793, 794]);
  });

  it("accepts a response that arrives late, without fetching", async () => {
    await mount();
    fetchMock.mockClear();

    act(() => fake.live!(response(794)));
    act(() => fake.live!(response(793)));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(received).toEqual([794, 793]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches from the covered seq after a reconnection, even if newer ones arrived", async () => {
    await mount();
    fetchMock.mockClear();

    // 793 was published while disconnected; 794 arrives after reconnecting
    stored = [793, 794];
    act(() => fake.listeners.forEach((listener) => listener(false)));
    act(() => fake.live!(response(794)));
    act(() => fake.listeners.forEach((listener) => listener(true)));
    await settle();

    expect(fetchedFrom()).toEqual([793]);
    expect(received).toContain(793);
  });

  it("moves past a hidden seq after one fetch", async () => {
    await mount();
    fetchMock.mockClear();

    // 793 is hidden: the server never returns it
    stored = [794];
    act(() => fake.live!(response(794)));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(fetchedFrom()).toEqual([793]);

    stored = [794, 795];
    act(() => fake.live!(response(795)));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(fetchedFrom()).toEqual([793]);
  });

  it("syncs once a minute as a safety net", async () => {
    await mount();
    fetchMock.mockClear();

    stored = [793];
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60000);
    });
    expect(received).toEqual([793]);
  });

  it("syncs on demand (after posting)", async () => {
    const view = await mount();
    stored = [793];
    await act(async () => {
      await view.result.current.sync();
    });
    expect(received).toEqual([793]);
  });

  it("starts over when the response list is replaced", async () => {
    stored = [793];
    const view = await mount();
    expect(received).toEqual([793]);

    received = [];
    view.rerender({ enabled: true, resetKey: "b" });
    await settle();
    expect(received).toEqual([793]);
  });

  it("unsubscribes without closing the shared connection", async () => {
    const view = await mount();
    view.unmount();
    expect(fake.unsubscribe).toHaveBeenCalledWith("thread:1");
    expect(fake.disconnect).not.toHaveBeenCalled();
    expect(fake.listeners.size).toBe(0);
  });
});
