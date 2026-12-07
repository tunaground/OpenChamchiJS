import {
  createPasswordGate,
  isPasswordGateBusy,
  PasswordGateBusyError,
} from "@/lib/auth/password-gate";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets the gate's queue advance (it yields with setImmediate between comparisons). */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick();
};

describe("password gate", () => {
  const matches = (password: string, hash: string) =>
    Promise.resolve(hash === `hashed_${password}`);

  it("answers what the comparison answers", async () => {
    const gate = createPasswordGate({ compare: jest.fn(matches) });

    await expect(gate.verify("pw", "hashed_pw")).resolves.toBe(true);
    await expect(gate.verify("nope", "hashed_pw")).resolves.toBe(false);
  });

  it("runs one comparison at a time", async () => {
    const first = deferred<boolean>();
    const second = deferred<boolean>();
    const compare = jest
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    // No rest: this test counts turns of the loop, and a rest depends on the clock
    const gate = createPasswordGate({ compare, restRatio: 0 });

    const a = gate.verify("a", "h");
    const b = gate.verify("b", "h");
    await settle();
    expect(compare).toHaveBeenCalledTimes(1);

    first.resolve(false);
    await settle();
    expect(compare).toHaveBeenCalledTimes(2);

    second.resolve(true);
    await expect(a).resolves.toBe(false);
    await expect(b).resolves.toBe(true);
  });

  it("lets other work run before each comparison", async () => {
    const order: string[] = [];
    const compare = jest.fn(async () => {
      order.push("compare");
      return true;
    });
    // No rest: this test counts turns of the loop, and a rest depends on the clock
    const gate = createPasswordGate({ compare, restRatio: 0 });

    const pending = gate.verify("pw", "h");
    setImmediate(() => order.push("other request"));
    Promise.resolve().then(() => order.push("microtask"));
    await pending;

    expect(order[0]).toBe("microtask");
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it("rests after a comparison for as long as it took", async () => {
    const starts: number[] = [];
    const ends: number[] = [];
    const compare = jest.fn(async () => {
      starts.push(performance.now());
      await new Promise((resolve) => setTimeout(resolve, 40));
      ends.push(performance.now());
      return false;
    });
    const gate = createPasswordGate({ compare });

    await Promise.all([gate.verify("a", "h"), gate.verify("b", "h")]);

    // The second starts no sooner than one more comparison's worth after the first ended
    expect(starts[1] - ends[0]).toBeGreaterThanOrEqual(35);
  });

  it("turns callers away once too many are waiting", async () => {
    const blocker = deferred<boolean>();
    const compare = jest.fn().mockReturnValue(blocker.promise);
    const gate = createPasswordGate({ compare, maxWaiting: 3 });

    const waiting = [1, 2, 3].map((i) => gate.verify(`pw-${i}`, "h"));
    await expect(gate.verify("pw-4", "h")).rejects.toBeInstanceOf(PasswordGateBusyError);

    blocker.resolve(false);
    await expect(Promise.all(waiting)).resolves.toEqual([false, false, false]);
    // Room again once the queue has drained
    await expect(gate.verify("pw-5", "h")).resolves.toBe(false);
  });

  it("shares one comparison between identical requests in flight", async () => {
    const compare = jest.fn(matches);
    const gate = createPasswordGate({ compare, maxWaiting: 3 });

    const results = await Promise.all(
      Array.from({ length: 1000 }, () => gate.verify("pw", "hashed_pw"))
    );

    expect(results.every(Boolean)).toBe(true);
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it("remembers a correct password for a while", async () => {
    let now = 0;
    const compare = jest.fn(matches);
    const gate = createPasswordGate({ compare, cacheTtlMs: 1000, now: () => now });

    await gate.verify("pw", "hashed_pw");
    now = 999;
    await expect(gate.verify("pw", "hashed_pw")).resolves.toBe(true);
    expect(compare).toHaveBeenCalledTimes(1);

    now = 1001;
    await expect(gate.verify("pw", "hashed_pw")).resolves.toBe(true);
    expect(compare).toHaveBeenCalledTimes(2);
  });

  it("does not remember a wrong password", async () => {
    const compare = jest.fn(matches);
    const gate = createPasswordGate({ compare });

    await gate.verify("nope", "hashed_pw");
    await gate.verify("nope", "hashed_pw");

    expect(compare).toHaveBeenCalledTimes(2);
  });

  it("forgets the password once the thread's hash changes", async () => {
    const compare = jest.fn(matches);
    const gate = createPasswordGate({ compare });

    await gate.verify("pw", "hashed_pw");
    await expect(gate.verify("pw", "hashed_other")).resolves.toBe(false);
    expect(compare).toHaveBeenCalledTimes(2);
  });

  it("answers a remembered password even while the queue is full", async () => {
    const blocker = deferred<boolean>();
    const compare = jest.fn(matches);
    const gate = createPasswordGate({ compare, maxWaiting: 1 });
    await gate.verify("pw", "hashed_pw");

    compare.mockReturnValueOnce(blocker.promise);
    const stuck = gate.verify("other", "hashed_pw");

    await expect(gate.verify("pw", "hashed_pw")).resolves.toBe(true);
    blocker.resolve(false);
    await stuck;
  });

  it("keeps at most cacheMax remembered passwords, dropping the oldest", async () => {
    const compare = jest.fn(matches);
    const gate = createPasswordGate({ compare, cacheMax: 2 });

    await gate.verify("a", "hashed_a");
    await gate.verify("b", "hashed_b");
    await gate.verify("c", "hashed_c");
    compare.mockClear();

    await gate.verify("b", "hashed_b");
    await gate.verify("c", "hashed_c");
    expect(compare).not.toHaveBeenCalled();
    await gate.verify("a", "hashed_a");
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it("keeps going after a comparison throws", async () => {
    const compare = jest
      .fn()
      .mockRejectedValueOnce(new Error("bad hash"))
      .mockResolvedValueOnce(true);
    const gate = createPasswordGate({ compare });

    await expect(gate.verify("a", "h")).rejects.toThrow("bad hash");
    await expect(gate.verify("b", "h")).resolves.toBe(true);
  });
});

describe("isPasswordGateBusy", () => {
  it("recognises the error by name, across copies of the module", () => {
    const fromAnotherCopy = new Error("Too many password checks in progress");
    fromAnotherCopy.name = "PasswordGateBusyError";

    expect(isPasswordGateBusy(new PasswordGateBusyError())).toBe(true);
    expect(isPasswordGateBusy(fromAnotherCopy)).toBe(true);
    expect(isPasswordGateBusy(new Error("other"))).toBe(false);
    expect(isPasswordGateBusy("PasswordGateBusyError")).toBe(false);
  });
});
