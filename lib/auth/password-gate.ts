import bcrypt from "bcryptjs";
import crypto from "crypto";

/**
 * Thread password checks go through here instead of calling bcrypt directly.
 *
 * bcryptjs is plain JavaScript on the main thread: comparisons started
 * together run back to back without letting anything else in, so a few
 * hundred requests carrying a password froze the site for everyone. The gate
 * - remembers a correct password for a few minutes (no comparison at all),
 * - shares one comparison between identical requests already in flight,
 * - runs one comparison at a time and then rests for as long as it took, so
 *   the event loop is free at least half the time even with a full queue
 *   (yielding once between comparisons is not enough: a request needs many
 *   turns of the loop, and each turn would wait behind a comparison),
 * - turns callers away (PasswordGateBusyError → 429) when too many wait.
 *
 * State lives in this process (one gate for all routes), so each web
 * instance has its own.
 */

export class PasswordGateBusyError extends Error {
  constructor() {
    super("Too many password checks in progress");
    this.name = "PasswordGateBusyError";
  }
}

/**
 * Use this instead of `instanceof`: the gate is shared through globalThis, so
 * the error may come from another copy of this module with its own class.
 */
export function isPasswordGateBusy(error: unknown): boolean {
  return error instanceof Error && error.name === "PasswordGateBusyError";
}

export interface PasswordGateOptions {
  compare?: (password: string, hash: string) => Promise<boolean>;
  /** Comparisons allowed to be queued or running; more are turned away. */
  maxWaiting?: number;
  /** How long a correct password is remembered. */
  cacheTtlMs?: number;
  /** How many correct passwords are remembered; the oldest go first. */
  cacheMax?: number;
  /** Rest after a comparison, as a multiple of the time it took. */
  restRatio?: number;
  now?: () => number;
}

export interface PasswordGate {
  /** @throws PasswordGateBusyError when too many checks are waiting */
  verify(password: string, hash: string): Promise<boolean>;
  /** Forgets everything, including what is queued. For tests. */
  reset(): void;
}

// One comparison takes about 0.1s on the production host and is followed by
// an equal rest, so the last caller in a full queue waits about two seconds.
const DEFAULT_MAX_WAITING = 10;
const DEFAULT_REST_RATIO = 1;
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_CACHE_MAX = 1000;

export function createPasswordGate(options: PasswordGateOptions = {}): PasswordGate {
  const {
    compare = (password, hash) => bcrypt.compare(password, hash),
    maxWaiting = DEFAULT_MAX_WAITING,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    cacheMax = DEFAULT_CACHE_MAX,
    restRatio = DEFAULT_REST_RATIO,
    now = Date.now,
  } = options;

  // key → expiry. A Map iterates in insertion order, so the first key is the oldest.
  const verified = new Map<string, number>();
  const inFlight = new Map<string, Promise<boolean>>();
  let tail: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  // Monotonic time before which the next comparison must not start
  let restUntil = 0;

  function rested(): Promise<void> {
    const wait = restUntil - performance.now();
    return new Promise((resolve) => {
      // setImmediate, not a microtask: requests that arrived meanwhile get their turn
      if (wait < 1) setImmediate(resolve);
      else setTimeout(resolve, wait);
    });
  }

  async function timedCompare(password: string, hash: string): Promise<boolean> {
    const startedAt = performance.now();
    try {
      return await compare(password, hash);
    } finally {
      const endedAt = performance.now();
      restUntil = endedAt + (endedAt - startedAt) * restRatio;
    }
  }

  // The hash carries the thread's own salt, so the key is per thread and
  // stops matching when the thread's password changes. The password itself
  // is never kept.
  function keyOf(password: string, hash: string): string {
    return crypto.createHash("sha256").update(hash).update("\0").update(password).digest("hex");
  }

  function remember(key: string) {
    verified.delete(key);
    verified.set(key, now() + cacheTtlMs);
    while (verified.size > cacheMax) {
      verified.delete(verified.keys().next().value as string);
    }
  }

  return {
    verify(password: string, hash: string): Promise<boolean> {
      const key = keyOf(password, hash);

      const expiresAt = verified.get(key);
      if (expiresAt !== undefined) {
        if (expiresAt > now()) return Promise.resolve(true);
        verified.delete(key);
      }

      const shared = inFlight.get(key);
      if (shared) return shared;

      if (waiting >= maxWaiting) {
        return Promise.reject(new PasswordGateBusyError());
      }
      waiting++;

      const run = tail
        .then(rested)
        .then(() => timedCompare(password, hash))
        .then((ok) => {
          if (ok) remember(key);
          return ok;
        })
        .finally(() => {
          // Skip the bookkeeping if reset() dropped this run meanwhile
          if (inFlight.get(key) !== run) return;
          waiting--;
          inFlight.delete(key);
        });

      inFlight.set(key, run);
      // A failed comparison must not jam the queue
      tail = run.catch(() => undefined);
      return run;
    },

    reset() {
      verified.clear();
      inFlight.clear();
      tail = Promise.resolve();
      waiting = 0;
      restUntil = 0;
    },
  };
}

// One gate per process, kept on globalThis: Next.js can load this module once
// per route, and a gate per route would mean as many comparisons at once as
// there are routes checking passwords.
const globalForGate = globalThis as unknown as { __passwordGate?: PasswordGate };

export const passwordGate: PasswordGate =
  globalForGate.__passwordGate ?? (globalForGate.__passwordGate = createPasswordGate());
