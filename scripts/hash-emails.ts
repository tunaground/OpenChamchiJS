import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  countPlaintext,
  describeDatabaseTarget,
  hashPending,
  parseBackfillArgs,
  resolveBackfillEnv,
  wipePlaintext,
} from "../lib/auth/email-backfill";

const USAGE =
  "Usage: tsx scripts/hash-emails.ts [--env <file>] [--dry-run] [--force | --wipe [--yes]]";

// Usage: npx tsx scripts/hash-emails.ts [--env <file>] [--dry-run] [--force | --wipe [--yes]]
//   (default)  write emailHash next to each existing email
//   --force    rewrite hashes that already exist
//   --yes      required for a real --wipe, after checking the printed database
//   --wipe     clear plaintext email/name/image/emailVerified and account tokens
//              (irreversible; refuses while any row has an email but no hash)

async function main(): Promise<number> {
  const args = parseBackfillArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(args.error);
    console.error(USAGE);
    return 1;
  }
  const { envFile, envExplicit, yes, wipe, force, dryRun } = args;

  // With --env the key and database URL come only from that file, never from
  // the shell. Without it, the default .env fills in what the shell lacks.
  let fileVars: Record<string, string> | undefined;
  if (envExplicit) {
    try {
      fileVars = dotenv.parse(readFileSync(envFile));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 1;
    }
  } else {
    dotenv.config({ path: envFile });
  }
  const resolved = resolveBackfillEnv({ envExplicit, fileVars, processEnv: process.env });
  if (!resolved.ok) {
    console.error(resolved.error);
    return 1;
  }
  // hashEmail reads process.env at call time; make it use exactly this key.
  process.env.EMAIL_HASH_SECRET = resolved.secret;
  const databaseUrl = resolved.databaseUrl;

  // Show what an irreversible run will touch before touching it.
  const mode = wipe ? "wipe" : force ? "hash --force" : "hash";
  console.log(`Mode:     ${mode}${dryRun ? " (dry run)" : ""}`);
  console.log(`Database: ${describeDatabaseTarget(databaseUrl)}`);
  console.log(
    `Values from: ${resolved.source === "file" ? envFile : "process environment / default .env"}`
  );
  if (wipe && !dryRun && !yes) {
    console.error(
      "Nothing was changed. Check the database above; when it is the intended one, run again with --yes."
    );
    return 1;
  }

  // The default 5 s transaction timeout is too short for a full table.
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({
    adapter,
    transactionOptions: { maxWait: 10_000, timeout: 600_000 },
  });

  try {
    if (wipe) {
      const { wiped, unhashed } = await wipePlaintext(prisma, { dryRun });
      if (unhashed > 0) {
        console.error(
          `Refusing to wipe: ${unhashed} row(s) have an email but no hash. Nothing was changed.`
        );
        return 1;
      }
      const remaining = await countPlaintext(prisma);
      console.log(
        `${dryRun ? "[dry run] Would wipe" : "Wiped"} ${wiped} row(s). Rows still holding plaintext email: ${remaining}.`
      );
      return 0;
    }

    const { hashed, duplicates, emptyEmails, conflicts } = await hashPending(prisma, { force, dryRun });
    if (emptyEmails.length > 0) {
      console.error(
        "These rows have a blank email that cannot be hashed; fix or delete them by hand. Nothing was written. User IDs:"
      );
      console.error(`  ${emptyEmails.join(", ")}`);
      return 1;
    }
    if (duplicates.length > 0) {
      console.error(
        "Duplicate emails after normalization; nothing was written. User ID groups:"
      );
      for (const ids of duplicates) {
        console.error(`  ${ids.join(", ")}`);
      }
      return 1;
    }
    if (conflicts.length > 0) {
      console.error(
        "These rows would get a hash that another account already holds. Each pair is the same email address under two accounts; remove one by hand. Nothing was written."
      );
      for (const { pendingId, existingId } of conflicts) {
        console.error(`  ${pendingId} (has email) <-> ${existingId} (hash only)`);
      }
      return 1;
    }
    const plaintext = await countPlaintext(prisma);
    console.log(
      `${dryRun ? "[dry run] Would hash" : "Hashed"} ${hashed} row(s). Rows holding plaintext email: ${plaintext}.`
    );
    console.log(
      "Next: search existing accounts by email in the admin page to verify, then run again with --wipe."
    );
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
