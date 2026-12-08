-- Stop if any account still has an email that was never hashed.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" WHERE "email" IS NOT NULL AND "emailHash" IS NULL) THEN
    RAISE EXCEPTION 'Some accounts have an email but no emailHash. Deploy commit c1884e7 and run its scripts/hash-emails.ts before applying this migration (see CHANGELOG).';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "User" DROP COLUMN "email",
DROP COLUMN "name",
DROP COLUMN "image",
DROP COLUMN "emailVerified";

-- AlterTable
ALTER TABLE "Account" DROP COLUMN "refresh_token",
DROP COLUMN "access_token",
DROP COLUMN "expires_at",
DROP COLUMN "token_type",
DROP COLUMN "scope",
DROP COLUMN "id_token",
DROP COLUMN "session_state";
