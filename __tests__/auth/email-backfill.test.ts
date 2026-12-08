import type { PrismaClient } from "@prisma/client";
import {
  HASH_CHUNK_SIZE,
  countPlaintext,
  describeDatabaseTarget,
  findDuplicateEmails,
  hashPending,
  parseBackfillArgs,
  resolveBackfillEnv,
  wipePlaintext,
} from "@/lib/auth/email-backfill";
import { hashEmail } from "@/lib/auth/email-hash";

const ACCOUNT_WIPE = {
  refresh_token: null,
  access_token: null,
  expires_at: null,
  token_type: null,
  scope: null,
  id_token: null,
  session_state: null,
};

function makeDb() {
  const tx = {
    user: {
      count: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    account: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  const db = {
    user: {
      findMany: jest.fn(),
      count: jest.fn(),
      update: jest.fn((args: unknown) => Promise.resolve(args)),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    account: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn(),
    tx,
  };
  db.$transaction.mockImplementation((arg: unknown) =>
    Array.isArray(arg) ? Promise.all(arg) : (arg as (t: unknown) => unknown)(tx)
  );
  return db;
}

// count mock on tx: `unhashed` answers the email-not-null AND emailHash-null
// query, `plaintext` answers the email-not-null query.
function mockCounts(db: ReturnType<typeof makeDb>, unhashed: number, plaintext: number) {
  db.tx.user.count.mockImplementation(
    ({ where }: { where: { emailHash?: unknown } }) =>
      Promise.resolve(where.emailHash === null ? unhashed : plaintext)
  );
}

describe("email backfill", () => {
  const originalSecret = process.env.EMAIL_HASH_SECRET;
  let db: ReturnType<typeof makeDb>;
  const asPrisma = () => db as unknown as PrismaClient;

  beforeEach(() => {
    process.env.EMAIL_HASH_SECRET = "test-secret";
    db = makeDb();
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.EMAIL_HASH_SECRET;
    } else {
      process.env.EMAIL_HASH_SECRET = originalSecret;
    }
  });

  it("findDuplicateEmails groups ids whose emails normalize to the same value", () => {
    expect(
      findDuplicateEmails([
        { id: "a", email: "X@example.com" },
        { id: "b", email: " x@example.com" },
        { id: "c", email: "y@example.com" },
      ])
    ).toEqual([["a", "b"]]);
  });

  it("hashPending writes a hash for each pending row and leaves the email alone", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "a", email: "A@example.com", emailHash: null },
    ]);
    const result = await hashPending(asPrisma(), { force: false, dryRun: false });
    expect(db.user.update).toHaveBeenCalledTimes(1);
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { emailHash: hashEmail("a@example.com") },
    });
    expect(result).toEqual({ hashed: 1, duplicates: [], emptyEmails: [], conflicts: [] });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("hashPending skips rows that already have a hash unless forced", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "a", email: "a@example.com", emailHash: null },
      { id: "b", email: "b@example.com", emailHash: "old" },
    ]);
    const normal = await hashPending(asPrisma(), { force: false, dryRun: false });
    expect(normal.hashed).toBe(1);
    expect(db.user.update).toHaveBeenCalledTimes(1);
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { emailHash: hashEmail("a@example.com") },
    });

    db.user.update.mockClear();
    const forced = await hashPending(asPrisma(), { force: true, dryRun: false });
    expect(forced.hashed).toBe(2);
    expect(db.user.update).toHaveBeenCalledTimes(2);
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: "b" },
      data: { emailHash: hashEmail("b@example.com") },
    });
  });

  it("hashPending writes nothing when duplicates exist", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "a", email: "x@example.com", emailHash: null },
      { id: "b", email: "X@example.com", emailHash: null },
    ]);
    const result = await hashPending(asPrisma(), { force: false, dryRun: false });
    expect(result).toEqual({ hashed: 0, duplicates: [["a", "b"]], emptyEmails: [], conflicts: [] });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("hashPending finds duplicates against already-hashed rows, even when forced", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "a", email: "x@example.com", emailHash: "old" },
      { id: "b", email: "X@example.com", emailHash: null },
    ]);
    for (const force of [false, true]) {
      const result = await hashPending(asPrisma(), { force, dryRun: false });
      expect(result).toEqual({ hashed: 0, duplicates: [["a", "b"]], emptyEmails: [], conflicts: [] });
    }
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("hashPending writes in chunks of 500, one transaction each", async () => {
    expect(HASH_CHUNK_SIZE).toBe(500);
    db.user.findMany.mockImplementation((args: { where?: { emailHash?: unknown } }) =>
      Promise.resolve(
        args.where && "emailHash" in args.where
          ? []
          : Array.from({ length: 1201 }, (_, i) => ({
              id: `u${i}`,
              email: `user${i}@example.com`,
              emailHash: null,
            }))
      )
    );
    const result = await hashPending(asPrisma(), { force: false, dryRun: false });
    expect(result.hashed).toBe(1201);
    expect(db.$transaction).toHaveBeenCalledTimes(3);
    expect(db.$transaction.mock.calls.map((c: unknown[]) => (c[0] as unknown[]).length)).toEqual([
      500, 500, 201,
    ]);
    expect(db.user.update).toHaveBeenCalledTimes(1201);
  });

  it("hashPending returns a conflict with an already-converted account and writes nothing", async () => {
    db.user.findMany.mockImplementation((args: { where?: { emailHash?: unknown } }) =>
      Promise.resolve(
        args.where && "emailHash" in args.where
          ? [{ id: "new", emailHash: hashEmail("a@example.com") }]
          : [{ id: "old", email: "a@example.com", emailHash: null }]
      )
    );
    const result = await hashPending(asPrisma(), { force: false, dryRun: false });
    expect(result).toEqual({
      hashed: 0,
      duplicates: [],
      emptyEmails: [],
      conflicts: [{ pendingId: "old", existingId: "new" }],
    });
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.user.findMany).toHaveBeenLastCalledWith({
      where: { emailHash: { in: [hashEmail("a@example.com")] } },
      select: { id: true, emailHash: true },
    });
  });

  it("hashPending under --force does not treat a row's own hash as a conflict", async () => {
    const own = hashEmail("a@example.com");
    db.user.findMany.mockImplementation((args: { where?: { emailHash?: unknown } }) =>
      Promise.resolve(
        args.where && "emailHash" in args.where
          ? [{ id: "old", emailHash: own }]
          : [{ id: "old", email: "a@example.com", emailHash: own }]
      )
    );
    const result = await hashPending(asPrisma(), { force: true, dryRun: false });
    expect(result).toEqual({ hashed: 1, duplicates: [], emptyEmails: [], conflicts: [] });
    expect(db.user.update).toHaveBeenCalledTimes(1);
  });

  describe("describeDatabaseTarget", () => {
    it("returns host:port/database without user, password or query", () => {
      const out = describeDatabaseTarget(
        "postgresql://alice:p%40ss%3Aword@db.example.com:6543/chamchi?sslmode=require&secret=zzz"
      );
      expect(out).toBe("db.example.com:6543/chamchi");
      for (const secret of ["alice", "p%40ss", "p@ss", "word", "sslmode", "zzz"]) {
        expect(out).not.toContain(secret);
      }
    });
    it("omits the port when absent", () => {
      expect(describeDatabaseTarget("postgresql://u:p@db.example.com/chamchi")).toBe(
        "db.example.com/chamchi"
      );
    });
    it.each([
      ["alice:secret@host/db"],
      ["postgresql://alice:1234/xy@host/db"],
      ["mysql://u:p@host/db"],
    ])("returns the constant for malformed input %s", (input) => {
      expect(describeDatabaseTarget(input)).toBe("(unparseable connection string)");
    });
    it("does not throw or echo a string it cannot parse", () => {
      expect(describeDatabaseTarget("not a url, hunter2")).toBe(
        "(unparseable connection string)"
      );
    });
  });

  it("hashPending writes nothing on a dry run", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "a", email: "a@example.com", emailHash: null },
    ]);
    const result = await hashPending(asPrisma(), { force: false, dryRun: true });
    expect(result).toEqual({ hashed: 1, duplicates: [], emptyEmails: [], conflicts: [] });
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("wipePlaintext refuses while any row has an email but no hash", async () => {
    mockCounts(db, 2, 5);
    expect(await wipePlaintext(asPrisma(), { dryRun: false })).toEqual({
      wiped: 0,
      unhashed: 2,
    });
    expect(db.tx.user.updateMany).not.toHaveBeenCalled();
    expect(db.tx.account.updateMany).not.toHaveBeenCalled();
  });

  it("wipePlaintext refuses on a dry run too while rows are unhashed", async () => {
    mockCounts(db, 1, 5);
    expect(await wipePlaintext(asPrisma(), { dryRun: true })).toEqual({
      wiped: 0,
      unhashed: 1,
    });
    expect(db.tx.user.updateMany).not.toHaveBeenCalled();
  });

  it("wipePlaintext clears user fields and every account token", async () => {
    mockCounts(db, 0, 3);
    expect(await wipePlaintext(asPrisma(), { dryRun: false })).toEqual({
      wiped: 3,
      unhashed: 0,
    });
    expect(db.tx.user.updateMany).toHaveBeenCalledWith({
      where: { emailHash: { not: null } },
      data: { email: null, name: null, image: null, emailVerified: null },
    });
    expect(db.tx.account.updateMany).toHaveBeenCalledWith({ data: ACCOUNT_WIPE });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.user.count).not.toHaveBeenCalled();
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.account.updateMany).not.toHaveBeenCalled();
    expect(db.tx.user.count).toHaveBeenNthCalledWith(1, {
      where: { email: { not: null }, emailHash: null },
    });
    expect(db.tx.user.count).toHaveBeenNthCalledWith(2, {
      where: { email: { not: null } },
    });
    const unhashedOrder = db.tx.user.count.mock.invocationCallOrder[0];
    expect(unhashedOrder).toBeLessThan(db.tx.user.updateMany.mock.invocationCallOrder[0]);
    expect(unhashedOrder).toBeLessThan(db.tx.account.updateMany.mock.invocationCallOrder[0]);
  });

  it("wipePlaintext writes nothing on a dry run", async () => {
    mockCounts(db, 0, 3);
    expect(await wipePlaintext(asPrisma(), { dryRun: true })).toEqual({
      wiped: 3,
      unhashed: 0,
    });
    expect(db.tx.user.updateMany).not.toHaveBeenCalled();
    expect(db.tx.account.updateMany).not.toHaveBeenCalled();
  });

  it("hashPending reports a blank email by id and writes nothing", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "a", email: "  ", emailHash: null },
      { id: "b", email: "b@example.com", emailHash: null },
    ]);
    const result = await hashPending(asPrisma(), { force: false, dryRun: false });
    expect(result).toEqual({ hashed: 0, duplicates: [], emptyEmails: ["a"], conflicts: [] });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("hashPending reports several blank emails as blank, not as duplicates", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "a", email: "", emailHash: null },
      { id: "b", email: " ", emailHash: null },
    ]);
    const result = await hashPending(asPrisma(), { force: true, dryRun: true });
    expect(result).toEqual({ hashed: 0, duplicates: [], emptyEmails: ["a", "b"], conflicts: [] });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("findDuplicateEmails ignores rows whose normalized email is empty", () => {
    expect(
      findDuplicateEmails([
        { id: "a", email: "" },
        { id: "b", email: "  " },
      ])
    ).toEqual([]);
  });

  describe("parseBackfillArgs", () => {
    it("uses defaults with no arguments", () => {
      expect(parseBackfillArgs([])).toEqual({
        ok: true, envFile: ".env", envExplicit: false, yes: false, wipe: false, force: false, dryRun: false,
      });
    });
    it("parses every accepted flag", () => {
      expect(parseBackfillArgs(["--env", "prod.env", "--wipe", "--dry-run"])).toEqual({
        ok: true, envFile: "prod.env", envExplicit: true, yes: false, wipe: true, force: false, dryRun: true,
      });
      expect(parseBackfillArgs(["--force"])).toEqual({
        ok: true, envFile: ".env", envExplicit: false, yes: false, wipe: false, force: true, dryRun: false,
      });
    });
    it.each([["--dryrun"], ["--dry_run"], ["prod.env"]])("rejects unknown token %s", (token) => {
      expect(parseBackfillArgs(["--wipe", token])).toEqual({
        ok: false, error: `Unknown argument: ${token}`,
      });
    });
    it("rejects --env without a file path", () => {
      expect(parseBackfillArgs(["--env"])).toEqual({ ok: false, error: "--env needs a file path" });
      expect(parseBackfillArgs(["--env", "--wipe"])).toEqual({ ok: false, error: "--env needs a file path" });
    });
    it("rejects an empty --env value", () => {
      expect(parseBackfillArgs(["--env", ""])).toEqual({ ok: false, error: "--env needs a file path" });
    });
    it("accepts --yes with --wipe, and --wipe --dry-run without --yes", () => {
      expect(parseBackfillArgs(["--wipe", "--yes"])).toEqual({
        ok: true, envFile: ".env", envExplicit: false, yes: true, wipe: true, force: false, dryRun: false,
      });
      expect(parseBackfillArgs(["--wipe", "--dry-run"])).toEqual({
        ok: true, envFile: ".env", envExplicit: false, yes: false, wipe: true, force: false, dryRun: true,
      });
    });
    it("rejects --yes without --wipe and a repeated --yes", () => {
      expect(parseBackfillArgs(["--yes"])).toEqual({ ok: false, error: "--yes is only used with --wipe" });
      expect(parseBackfillArgs(["--wipe", "--yes", "--yes"])).toEqual({
        ok: false, error: "Duplicate argument: --yes",
      });
    });
    it("rejects --wipe together with --force", () => {
      expect(parseBackfillArgs(["--wipe", "--force"])).toEqual({
        ok: false, error: "--wipe and --force cannot be used together",
      });
    });
    it("rejects a repeated flag", () => {
      expect(parseBackfillArgs(["--wipe", "--wipe"])).toEqual({
        ok: false, error: "Duplicate argument: --wipe",
      });
      expect(parseBackfillArgs(["--env", "a", "--env", "b"])).toEqual({
        ok: false, error: "Duplicate argument: --env",
      });
    });
  });

  describe("resolveBackfillEnv", () => {
    const processEnv = { DIRECT_URL: "postgres://shell/prod", EMAIL_HASH_SECRET: "shell-secret" };
    it("takes only DATABASE_URL from an explicit file even if the shell has a DIRECT_URL", () => {
      expect(
        resolveBackfillEnv({
          envExplicit: true,
          fileVars: { DATABASE_URL: "postgres://file/db", EMAIL_HASH_SECRET: "file-secret" },
          processEnv,
        })
      ).toEqual({ ok: true, databaseUrl: "postgres://file/db", secret: "file-secret", source: "file" });
    });
    it("errors when an explicit file lacks the secret although the shell has one", () => {
      expect(
        resolveBackfillEnv({ envExplicit: true, fileVars: { DATABASE_URL: "postgres://f/d" }, processEnv })
      ).toEqual({ ok: false, error: "EMAIL_HASH_SECRET is not set in the env file" });
    });
    it("prefers DIRECT_URL in an explicit file", () => {
      const r = resolveBackfillEnv({
        envExplicit: true,
        fileVars: { DIRECT_URL: "postgres://direct/d", DATABASE_URL: "postgres://pool/d", EMAIL_HASH_SECRET: "k" },
        processEnv: {},
      });
      expect(r).toMatchObject({ ok: true, databaseUrl: "postgres://direct/d" });
    });
    it("errors when an explicit file has neither URL", () => {
      expect(
        resolveBackfillEnv({ envExplicit: true, fileVars: { EMAIL_HASH_SECRET: "k" }, processEnv })
      ).toEqual({ ok: false, error: "Neither DIRECT_URL nor DATABASE_URL is set in the env file" });
    });
    it("errors when the explicit file is missing entirely", () => {
      expect(resolveBackfillEnv({ envExplicit: true, fileVars: undefined, processEnv })).toEqual({
        ok: false, error: "EMAIL_HASH_SECRET is not set in the env file",
      });
    });
    it("reads the process environment when not explicit", () => {
      expect(resolveBackfillEnv({ envExplicit: false, fileVars: undefined, processEnv })).toEqual({
        ok: true, databaseUrl: "postgres://shell/prod", secret: "shell-secret", source: "environment",
      });
      expect(resolveBackfillEnv({ envExplicit: false, fileVars: undefined, processEnv: { DIRECT_URL: "x" } })).toEqual({
        ok: false, error: "EMAIL_HASH_SECRET is not set",
      });
      expect(
        resolveBackfillEnv({ envExplicit: false, fileVars: undefined, processEnv: { EMAIL_HASH_SECRET: "k" } })
      ).toEqual({ ok: false, error: "Neither DIRECT_URL nor DATABASE_URL is set" });
    });
    it("counts empty strings as missing", () => {
      expect(
        resolveBackfillEnv({
          envExplicit: false,
          fileVars: undefined,
          processEnv: { DIRECT_URL: "", DATABASE_URL: "postgres://p/d", EMAIL_HASH_SECRET: "" },
        })
      ).toEqual({ ok: false, error: "EMAIL_HASH_SECRET is not set" });
      expect(
        resolveBackfillEnv({
          envExplicit: false,
          fileVars: undefined,
          processEnv: { DIRECT_URL: "", DATABASE_URL: "postgres://p/d", EMAIL_HASH_SECRET: "k" },
        })
      ).toMatchObject({ ok: true, databaseUrl: "postgres://p/d" });
    });
  });

  it("countPlaintext counts rows whose email is not null", async () => {
    db.user.count.mockResolvedValue(4);
    expect(await countPlaintext(asPrisma())).toBe(4);
    expect(db.user.count).toHaveBeenCalledWith({ where: { email: { not: null } } });
  });
});
