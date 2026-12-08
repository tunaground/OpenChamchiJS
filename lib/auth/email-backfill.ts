import type { PrismaClient } from "@prisma/client";
import { hashEmail, normalizeEmail } from "@/lib/auth/email-hash";

export function findDuplicateEmails(
  rows: { id: string; email: string }[]
): string[][] {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const key = normalizeEmail(row.email);
    if (key === "") continue;
    const ids = groups.get(key);
    if (ids) {
      ids.push(row.id);
    } else {
      groups.set(key, [row.id]);
    }
  }
  return [...groups.values()].filter((ids) => ids.length > 1);
}

export async function countPlaintext(db: PrismaClient): Promise<number> {
  return db.user.count({ where: { email: { not: null } } });
}

export const HASH_CHUNK_SIZE = 500;

export type HashConflict = { pendingId: string; existingId: string };

export type HashPendingResult = {
  hashed: number;
  duplicates: string[][];
  emptyEmails: string[];
  conflicts: HashConflict[];
};

/**
 * Host, port and database of a connection string, for showing the operator
 * which database a run will touch. Never includes the user, password or query.
 */
export function describeDatabaseTarget(url: string): string {
  try {
    const parsed = new URL(url);
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
    if (
      (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") ||
      !parsed.hostname ||
      /[/@]/.test(database)
    ) {
      return "(unparseable connection string)";
    }
    const port = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.hostname}${port}/${database}`;
  } catch {
    return "(unparseable connection string)";
  }
}

export async function hashPending(
  db: PrismaClient,
  opts: { force: boolean; dryRun: boolean }
): Promise<HashPendingResult> {
  const found = await db.user.findMany({
    where: { email: { not: null } },
    select: { id: true, email: true, emailHash: true },
  });
  const rows = found.flatMap((row) =>
    row.email === null
      ? []
      : [{ id: row.id, email: row.email, emailHash: row.emailHash }]
  );

  // A blank email cannot be hashed; report it by id before anything else.
  const emptyEmails = rows
    .filter((row) => normalizeEmail(row.email) === "")
    .map((row) => row.id);
  if (emptyEmails.length > 0) {
    return { hashed: 0, duplicates: [], emptyEmails, conflicts: [] };
  }

  // Duplicates are checked over every row with an email, not only pending ones,
  // and before any write, including under --force.
  const duplicates = findDuplicateEmails(rows);
  if (duplicates.length > 0) {
    return { hashed: 0, duplicates, emptyEmails: [], conflicts: [] };
  }

  const pending = rows.filter((row) => opts.force || row.emailHash === null);
  // Compute every hash before writing so a bad row fails before any write.
  const updates = pending.map((row) => ({
    id: row.id,
    emailHash: hashEmail(row.email),
  }));

  // A row created by the new app (email null, hash set) can already hold the
  // hash of a still-unconverted row. Report such pairs instead of letting the
  // unique constraint fail mid-write. A row's own existing hash is not one.
  const pendingByHash = new Map(updates.map((u) => [u.emailHash, u.id]));
  const conflicts: HashConflict[] = [];
  const hashes = [...pendingByHash.keys()];
  for (let i = 0; i < hashes.length; i += HASH_CHUNK_SIZE) {
    const existing = await db.user.findMany({
      where: { emailHash: { in: hashes.slice(i, i + HASH_CHUNK_SIZE) } },
      select: { id: true, emailHash: true },
    });
    for (const row of existing) {
      const pendingId = row.emailHash ? pendingByHash.get(row.emailHash) : undefined;
      if (pendingId !== undefined && pendingId !== row.id) {
        conflicts.push({ pendingId, existingId: row.id });
      }
    }
  }
  if (conflicts.length > 0) {
    return { hashed: 0, duplicates: [], emptyEmails: [], conflicts };
  }

  if (opts.dryRun || updates.length === 0) {
    return { hashed: updates.length, duplicates: [], emptyEmails: [], conflicts: [] };
  }

  // One transaction per chunk keeps each under Prisma's transaction timeout.
  // A failure between chunks is safe: a re-run skips rows that already have a
  // hash, and --wipe refuses while any row with an email is unhashed.
  for (let i = 0; i < updates.length; i += HASH_CHUNK_SIZE) {
    await db.$transaction(
      updates
        .slice(i, i + HASH_CHUNK_SIZE)
        .map(({ id, emailHash }) =>
          db.user.update({ where: { id }, data: { emailHash } })
        )
    );
  }
  return { hashed: updates.length, duplicates: [], emptyEmails: [], conflicts: [] };
}

export async function wipePlaintext(
  db: PrismaClient,
  opts: { dryRun: boolean }
): Promise<{ wiped: number; unhashed: number }> {
  // The check and both writes share one transaction, and the user update only
  // touches rows that already have a hash, so a row without a hash keeps its
  // email even if it appears after the check.
  return db.$transaction(async (tx) => {
    const unhashed = await tx.user.count({
      where: { email: { not: null }, emailHash: null },
    });
    if (unhashed > 0) {
      return { wiped: 0, unhashed };
    }
    const wiped = await tx.user.count({ where: { email: { not: null } } });
    if (opts.dryRun) {
      return { wiped, unhashed: 0 };
    }
    await tx.user.updateMany({
      where: { emailHash: { not: null } },
      data: { email: null, name: null, image: null, emailVerified: null },
    });
    await tx.account.updateMany({
      data: {
        refresh_token: null,
        access_token: null,
        expires_at: null,
        token_type: null,
        scope: null,
        id_token: null,
        session_state: null,
      },
    });
    return { wiped, unhashed: 0 };
  });
}

export type BackfillEnv =
  | { ok: true; databaseUrl: string; secret: string; source: "file" | "environment" }
  | { ok: false; error: string };

/**
 * With an explicit --env file, the key and database URL come only from that
 * file; the shell's variables are never mixed in.
 */
export function resolveBackfillEnv(opts: {
  envExplicit: boolean;
  fileVars: Record<string, string> | undefined;
  processEnv: Record<string, string | undefined>;
}): BackfillEnv {
  const vars: Record<string, string | undefined> = opts.envExplicit
    ? (opts.fileVars ?? {})
    : opts.processEnv;
  const where = opts.envExplicit ? " in the env file" : "";
  const secret = vars.EMAIL_HASH_SECRET;
  if (!secret) {
    return { ok: false, error: `EMAIL_HASH_SECRET is not set${where}` };
  }
  const databaseUrl = vars.DIRECT_URL || vars.DATABASE_URL;
  if (!databaseUrl) {
    return { ok: false, error: `Neither DIRECT_URL nor DATABASE_URL is set${where}` };
  }
  return { ok: true, databaseUrl, secret, source: opts.envExplicit ? "file" : "environment" };
}

export type BackfillArgs =
  | { ok: true; envFile: string; envExplicit: boolean; yes: boolean; wipe: boolean; force: boolean; dryRun: boolean }
  | { ok: false; error: string };

export function parseBackfillArgs(argv: string[]): BackfillArgs {
  let envFile = ".env";
  let envExplicit = false;
  let wipe = false;
  let force = false;
  let dryRun = false;
  let yes = false;
  const seen = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token !== "--env" && token !== "--wipe" && token !== "--force" && token !== "--dry-run" && token !== "--yes") {
      return { ok: false, error: `Unknown argument: ${token}` };
    }
    if (seen.has(token)) {
      return { ok: false, error: `Duplicate argument: ${token}` };
    }
    seen.add(token);
    if (token === "--env") {
      const value = argv[i + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { ok: false, error: "--env needs a file path" };
      }
      envFile = value;
      envExplicit = true;
      i++;
    } else if (token === "--wipe") {
      wipe = true;
    } else if (token === "--force") {
      force = true;
    } else if (token === "--yes") {
      yes = true;
    } else {
      dryRun = true;
    }
  }

  if (wipe && force) {
    return { ok: false, error: "--wipe and --force cannot be used together" };
  }
  if (yes && !wipe) {
    return { ok: false, error: "--yes is only used with --wipe" };
  }
  return { ok: true, envFile, envExplicit, yes, wipe, force, dryRun };
}
