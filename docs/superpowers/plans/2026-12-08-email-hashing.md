# 이메일 해시화 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DB에 이메일 원문과 Google 토큰을 담지 않고, 이메일은 키가 있는 해시(`User.emailHash`)로만 구분한다.

**Architecture:** `profile()`에서 이메일을 HMAC-SHA256으로 해시하고, `PrismaAdapter`를 대체하는 얇은 어댑터가 `emailHash`와 최소한의 `Account` 필드만 저장한다. 스키마 변경은 추가(릴리스 1)와 삭제(릴리스 2)로 나누고, 그 사이에 운영자가 변환 스크립트로 기존 행을 해시한 뒤 원문을 지운다.

**Tech Stack:** Next.js 16, NextAuth 4.24 + `@auth/prisma-adapter` 2.11, Prisma 7 (PostgreSQL), Jest (ts-jest), `node:crypto`, `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-08-email-hashing-design.md`

## Global Constraints

- 해시: `HMAC-SHA256(EMAIL_HASH_SECRET, normalize(email))`, 소문자 hex 64자. `normalize` = 앞뒤 공백 제거 후 소문자화.
- `EMAIL_HASH_SECRET`이 비었으면 예외. `NEXTAUTH_SECRET` 등 다른 키로 대체하지 않는다.
- 해시 계산은 서버에서만 한다. 클라이언트 컴포넌트에서 `lib/auth/email-hash.ts`를 import하지 않는다 (`node:crypto`).
- `npx prisma migrate dev`, `npx prisma db push`를 실행하지 않는다 (로컬이 운영 DB를 가리킬 수 있다). 마이그레이션 SQL은 직접 쓰고 `npx prisma generate`만 실행한다.
- 변환 스크립트(`scripts/hash-emails.ts`)를 실제 DB에 실행하지 않는다. 테스트는 mock으로만 한다.
- 개발 서버를 띄우거나 사용자의 로컬 브라우저를 건드리지 않는다. 실제 Google 로그인 확인은 사용자에게 맡긴다.
- 커밋은 태스크마다 하지 않는다. 각 Part의 마지막 태스크에서 한 번만 하고, 그 전에 `CHANGELOG.md`의 Unreleased를 갱신한다.
- Part 2는 별도 PR이다. Part 1이 버전 태그로 릴리스되고 운영 DB 변환이 끝난 뒤에만 머지한다. 이 계획을 실행할 때는 Part 1까지만 구현하고 멈춘다.
- 번역은 ko/en/ja 세 파일을 함께 고친다.

## Review Focus

1. 어드민이 이메일을 대문자나 앞뒤 공백과 함께 입력해도 같은 계정이 찾아져야 한다 → Task 1, Task 4 테스트.
2. 아직 변환되지 않은 기존 계정(`emailHash`가 `null`)이 로그인해도 실패하지 않아야 한다 → Task 2 테스트.
3. 이메일이 들어 있는 옛 쿠키로 접속해도 세션 응답과 새 쿠키에 이메일이 없어야 한다 → Task 3 테스트.
4. 해시 쓰기와 원문 지우기 사이에 옛 컨테이너가 원문 계정을 만들었으면 `--wipe`가 아무것도 지우지 않아야 한다 → Task 6 테스트.
5. 검색창을 비우거나 공백만 넣으면 필터 없이 전체 목록이 나와야 한다 → Task 4 테스트.

## File Structure

Part 1

- Create `lib/auth/email-hash.ts`: 정규화와 해시.
- Create `lib/auth/adapter.ts`: NextAuth 어댑터 (emailHash만 저장, 토큰 버림).
- Create `lib/auth/logger.ts`: 프로필을 기록하지 않는 NextAuth 로거.
- Modify `lib/auth.ts`, `types/next-auth.d.ts`(위치는 `find . -name next-auth.d.ts -not -path "./node_modules/*"`로 확인), `lib/api/auth.ts`.
- Modify `prisma/schema.prisma`, Create `prisma/migrations/20261208130000_add_user_email_hash/migration.sql`.
- Modify `lib/repositories/interfaces/user.ts`, `lib/repositories/prisma/user.ts`, `lib/services/user.ts`.
- Modify `lib/repositories/interfaces/response.ts`, `lib/repositories/prisma/response.ts`, `lib/services/response.ts`.
- Modify `app/admin/users/page.tsx`, `app/admin/users/admin-users-content.tsx`, `app/admin/boards/[boardId]/responses/page.tsx`, `app/admin/boards/[boardId]/responses/admin-responses-content.tsx`, `app/api/admin/boards/[boardId]/responses/route.ts`, `app/login/page.tsx`, `lib/i18n/messages/{ko,en,ja}.json`.
- Create `lib/auth/email-backfill.ts`, `scripts/hash-emails.ts` (둘 다 Part 2에서 삭제).
- Modify `.env.example`, `README.md`, `deploy/docker-compose.swarm.yml`, `CHANGELOG.md`, `CLAUDE.md`.
- Tests: `__tests__/auth/email-hash.test.ts`, `adapter.test.ts`, `logger.test.ts`, `auth-options.test.ts`, `email-backfill.test.ts`, 기존 `__tests__/services/user.test.ts`, `response.test.ts`.

---

# Part 1 — 릴리스 1 (PR 1)

### Task 1: 이메일 해시 함수

**Files:**
- Create: `lib/auth/email-hash.ts`
- Test: `__tests__/auth/email-hash.test.ts`

**Interfaces:**
- Produces:
  - `normalizeEmail(email: string): string`
  - `hashEmail(email: string): string` — 64자 소문자 hex. `process.env.EMAIL_HASH_SECRET`을 호출 시점에 읽는다. 키가 비었으면 `Error("EMAIL_HASH_SECRET is not set")`, 정규화한 이메일이 비었으면 `Error("Email is empty")`.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { hashEmail, normalizeEmail } from "@/lib/auth/email-hash";

describe("hashEmail", () => {
  const original = process.env.EMAIL_HASH_SECRET;
  beforeEach(() => { process.env.EMAIL_HASH_SECRET = "test-secret"; });
  afterAll(() => { process.env.EMAIL_HASH_SECRET = original; });

  it("returns 64 lowercase hex characters", () => {
    expect(hashEmail("user@example.com")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("matches a known HMAC-SHA256 value", () => {
    const expected = require("node:crypto")
      .createHmac("sha256", "test-secret").update("user@example.com").digest("hex");
    expect(hashEmail("user@example.com")).toBe(expected);
  });
  it("is stable across calls", () => {
    expect(hashEmail("user@example.com")).toBe(hashEmail("user@example.com"));
  });
  it("ignores case and surrounding whitespace", () => {
    expect(hashEmail("  User@Example.COM \n")).toBe(hashEmail("user@example.com"));
  });
  it("keeps dots and plus tags distinct", () => {
    expect(hashEmail("a.b@example.com")).not.toBe(hashEmail("ab@example.com"));
    expect(hashEmail("a+x@example.com")).not.toBe(hashEmail("a@example.com"));
  });
  it("changes with the secret", () => {
    const first = hashEmail("user@example.com");
    process.env.EMAIL_HASH_SECRET = "other-secret";
    expect(hashEmail("user@example.com")).not.toBe(first);
  });
  it("throws when the secret is missing or empty", () => {
    delete process.env.EMAIL_HASH_SECRET;
    expect(() => hashEmail("user@example.com")).toThrow("EMAIL_HASH_SECRET is not set");
    process.env.EMAIL_HASH_SECRET = "";
    expect(() => hashEmail("user@example.com")).toThrow("EMAIL_HASH_SECRET is not set");
  });
  it("throws on an empty email", () => {
    expect(() => hashEmail("   ")).toThrow("Email is empty");
  });
});

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail(" A@B.Com ")).toBe("a@b.com");
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test -- --testPathPattern=auth/email-hash` / Expected: FAIL (모듈 없음)
- [ ] **Step 3: `lib/auth/email-hash.ts` 구현** — `node:crypto`의 `createHmac("sha256", secret)`.
- [ ] **Step 4: 통과 확인** — 같은 명령, Expected: PASS

### Task 2: 스키마 추가와 어댑터

**Files:**
- Modify: `prisma/schema.prisma` (`model User`)
- Create: `prisma/migrations/20261208130000_add_user_email_hash/migration.sql`
- Create: `lib/auth/adapter.ts`
- Test: `__tests__/auth/adapter.test.ts`

**Interfaces:**
- Consumes: 없음 (어댑터는 이미 해시된 값을 받는다).
- Produces: `createHashedEmailAdapter(prisma: PrismaClient): Adapter` (`Adapter`는 `next-auth/adapters`).

어댑터 동작 (모든 사용자 반환값은 `{ id, email: row.emailHash ?? "", emailVerified: null }` 형태):

| 메서드 | 동작 |
|---|---|
| `createUser(data)` | `prisma.user.create({ data: { emailHash: data.email } })` |
| `getUser(id)` | `prisma.user.findUnique({ where: { id } })`, 없으면 `null` |
| `getUserByEmail(value)` | `prisma.user.findUnique({ where: { emailHash: value } })`, 없으면 `null` |
| `getUserByAccount({ provider, providerAccountId })` | `prisma.account.findUnique({ where: { provider_providerAccountId: {...} }, include: { user: true } })`의 `user`, 없으면 `null` |
| `updateUser({ id })` | 아무것도 쓰지 않고 `getUser(id)` 결과를 반환 |
| `linkAccount(account)` | `prisma.account.create({ data: { userId, type, provider, providerAccountId } })` — 다른 필드는 버린다 |
| 그 외 | `PrismaAdapter(prisma)`에 위임 |

- [ ] **Step 1: 스키마와 마이그레이션**

`model User`에 `emailHash String? @unique`를 추가한다. 다른 칼럼은 그대로 둔다. 마이그레이션 SQL:

```sql
-- AlterTable
ALTER TABLE "User" ADD COLUMN "emailHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_emailHash_key" ON "User"("emailHash");
```

Run: `npx prisma generate` / Expected: 오류 없이 끝남.

- [ ] **Step 2: 실패하는 테스트 작성**

`prisma`는 `{ user: { create, findUnique, update }, account: { create, findUnique } }` 형태의 `jest.fn()` mock을 `as unknown as PrismaClient`로 넘긴다. 테스트 이름과 단언:

```ts
it("createUser stores only emailHash", async () => {
  prisma.user.create.mockResolvedValue({ id: "u1", emailHash: "h".repeat(64) });
  const user = await adapter.createUser!({ email: "h".repeat(64), emailVerified: null, name: "x", image: "y" } as never);
  expect(prisma.user.create).toHaveBeenCalledWith({ data: { emailHash: "h".repeat(64) } });
  expect(user).toEqual({ id: "u1", email: "h".repeat(64), emailVerified: null });
});
it("getUserByEmail looks up emailHash", async () => {
  prisma.user.findUnique.mockResolvedValue(null);
  expect(await adapter.getUserByEmail!("abc")).toBeNull();
  expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { emailHash: "abc" } });
});
it("linkAccount drops tokens", async () => {
  await adapter.linkAccount!({
    userId: "u1", type: "oauth", provider: "google", providerAccountId: "sub-1",
    access_token: "a", refresh_token: "r", id_token: "i", expires_at: 1, token_type: "Bearer", scope: "openid", session_state: "s",
  } as never);
  expect(prisma.account.create).toHaveBeenCalledWith({
    data: { userId: "u1", type: "oauth", provider: "google", providerAccountId: "sub-1" },
  });
});
it("getUserByAccount returns a user that has no hash yet", async () => {
  prisma.account.findUnique.mockResolvedValue({ user: { id: "u1", emailHash: null, email: "old@example.com", name: "old@example.com" } });
  expect(await adapter.getUserByAccount!({ provider: "google", providerAccountId: "sub-1" }))
    .toEqual({ id: "u1", email: "", emailVerified: null });
});
it("getUser never returns the legacy email or name", async () => {
  prisma.user.findUnique.mockResolvedValue({ id: "u1", emailHash: "abc", email: "old@example.com", name: "old@example.com" });
  expect(await adapter.getUser!("u1")).toEqual({ id: "u1", email: "abc", emailVerified: null });
});
it("updateUser writes nothing", async () => {
  prisma.user.findUnique.mockResolvedValue({ id: "u1", emailHash: "abc" });
  await adapter.updateUser!({ id: "u1", email: "new@example.com", name: "n" } as never);
  expect(prisma.user.update).not.toHaveBeenCalled();
});
```

- [ ] **Step 3: 실패 확인** — Run: `npm test -- --testPathPattern=auth/adapter` / Expected: FAIL
- [ ] **Step 4: `lib/auth/adapter.ts` 구현** — 위 표대로. 타입이 맞지 않는 곳은 캐스팅한다. `@auth/prisma-adapter`가 ESM이라 Jest에서 import에 실패하면, 테스트에서 `jest.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }))`로 막는다 (Task 3의 `auth-options.test.ts`도 같다).
- [ ] **Step 5: 통과 확인** — 같은 명령, Expected: PASS

### Task 3: 인증 설정 전환

**Files:**
- Create: `lib/auth/logger.ts`
- Modify: `lib/auth.ts`, `types/next-auth.d.ts`, `lib/api/auth.ts`, `app/login/page.tsx`, `lib/i18n/messages/{ko,en,ja}.json`
- Test: `__tests__/auth/logger.test.ts`, `__tests__/auth/auth-options.test.ts`

**Interfaces:**
- Consumes: `hashEmail` (Task 1), `createHashedEmailAdapter` (Task 2).
- Produces:
  - `authLogger: Partial<LoggerInstance>` (`lib/auth/logger.ts`)
  - `Session["user"]`는 `{ id: string }`뿐이다.
  - `AuthenticatedUser`는 `{ id: string }`뿐이다.

- [ ] **Step 1: 실패하는 로거 테스트**

```ts
it("logs the code and the error message but never the profile", () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  authLogger.error!("OAUTH_PARSE_PROFILE_ERROR", {
    error: new Error("EMAIL_HASH_SECRET is not set"),
    OAuthProfile: { email: "leak@example.com", name: "Leak" },
  } as never);
  const printed = JSON.stringify(spy.mock.calls);
  expect(printed).toContain("OAUTH_PARSE_PROFILE_ERROR");
  expect(printed).toContain("EMAIL_HASH_SECRET is not set");
  expect(printed).not.toContain("leak@example.com");
  expect(printed).not.toContain("Leak");
});
it("handles an Error passed directly as metadata", () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  authLogger.error!("SOME_CODE", new Error("boom"));
  expect(JSON.stringify(spy.mock.calls)).toContain("boom");
});
```

- [ ] **Step 2: `lib/auth/logger.ts` 구현** — `error(code, metadata)`는 `console.error("[next-auth][error]", code, message)`만 한다. `message`는 `metadata`가 `Error`면 그 `message`, 아니면 `metadata.error?.message`, 없으면 빈 문자열. `warn(code)`는 `console.warn("[next-auth][warn]", code)`, `debug`는 아무것도 하지 않는다.

- [ ] **Step 3: 실패하는 authOptions 테스트**

`@/lib/prisma`를 `jest.mock("@/lib/prisma", () => ({ prisma: {} }))`로 막고 `process.env.EMAIL_HASH_SECRET = "test-secret"`을 둔다.

```ts
const google = authOptions.providers[0] as { options: { profile: (p: unknown) => unknown } };

it("profile returns only the id and the hashed email", () => {
  const result = google.options.profile({ sub: "sub-1", email: "User@Example.com", email_verified: true, name: "N", picture: "P" });
  expect(result).toEqual({ id: "sub-1", email: hashEmail("user@example.com") });
});
it("profile throws when the secret is missing", () => {
  delete process.env.EMAIL_HASH_SECRET;
  expect(() => google.options.profile({ sub: "sub-1", email: "user@example.com" })).toThrow("EMAIL_HASH_SECRET is not set");
});
it("jwt removes email, name and picture from the same token object", async () => {
  const token = { sub: "u1", id: "u1", email: "old@example.com", name: "old@example.com", picture: "p" };
  const result = await authOptions.callbacks!.jwt!({ token, user: undefined } as never);
  expect(result).toBe(token);
  expect(token).toEqual({ sub: "u1", id: "u1" });
});
it("jwt sets id on first sign-in", async () => {
  const token = { sub: "u1", email: "h" };
  await authOptions.callbacks!.jwt!({ token, user: { id: "u1", email: "h" } } as never);
  expect(token).toEqual({ sub: "u1", id: "u1" });
});
it("session exposes only the id", async () => {
  const session = { user: { name: "n", email: "e", image: "i" }, expires: "x" };
  const result = await authOptions.callbacks!.session!({ session, token: { id: "u1" } } as never);
  expect(result.user).toEqual({ id: "u1" });
});
it("uses the redacting logger", () => {
  expect(authOptions.logger).toBe(authLogger);
});
```

(`providers[0].options.profile` 접근이 실제 구조와 다르면 `profile`을 `lib/auth.ts`에서 `googleProfile`로 export해 그것을 테스트한다.)

- [ ] **Step 4: 실패 확인** — Run: `npm test -- --testPathPattern="auth/(logger|auth-options)"` / Expected: FAIL
- [ ] **Step 5: `lib/auth.ts` 수정** — `adapter: createHashedEmailAdapter(prisma)`, `profile`은 `{ id: profile.sub, email: hashEmail(profile.email) }`, `jwt`는 받은 `token`에서 `email`/`name`/`picture`를 `delete`하고 같은 객체를 반환, `session`은 `session.user = { id: token.id as string }`, `logger: authLogger`.
- [ ] **Step 6: 타입과 읽는 곳 정리**
  - `types/next-auth.d.ts`: `Session.user`를 `{ id: string }`로 (`DefaultSession["user"]` 교차 제거).
  - `lib/api/auth.ts`: `AuthenticatedUser`를 `{ id: string }`로, 두 함수의 반환도 `id`만.
  - `app/login/page.tsx:77`: `<Title>{t("loggedIn")}</Title>`.
  - `login.loggedIn` 추가 — ko `"로그인되어 있습니다"`, en `"You are signed in"`, ja `"ログイン中です"`.
- [ ] **Step 7: 통과 확인** — Step 4의 명령, Expected: PASS. 타입 오류는 Task 4, 5가 끝난 뒤 Task 7에서 한꺼번에 확인한다.

### Task 4: 사용자 저장소와 어드민 사용자 목록

**Files:**
- Modify: `lib/repositories/interfaces/user.ts`, `lib/repositories/prisma/user.ts`, `lib/services/user.ts`
- Modify: `app/admin/users/page.tsx`, `app/admin/users/admin-users-content.tsx`, `lib/i18n/messages/{ko,en,ja}.json`
- Test: `__tests__/services/user.test.ts`

**Interfaces:**
- Consumes: `hashEmail` (Task 1).
- Produces:
  - `UserData = { id: string }`, `UserWithRoles = { id: string; roles: string[] }`
  - `type UserSearch = { id: string } | { emailHash: string }` (`lib/repositories/interfaces/user.ts`)
  - `UserRepository`의 `findAll`, `findAllWithCount`, `count`가 `search?: string` 대신 `search?: UserSearch`를 받는다. `{ id }`는 `where: { id }`, `{ emailHash }`는 `where: { emailHash }` (둘 다 완전 일치).
  - `parseUserSearch(search?: string): UserSearch | undefined` (`lib/services/user.ts`에서 export) — 공백 제거 후 비었으면 `undefined`, `@`가 있으면 `{ emailHash: hashEmail(search) }`, 아니면 `{ id: trimmed }`.
  - `UserService.findAll`의 `options.search`는 여전히 `string`이고 내부에서 `parseUserSearch`를 거친다.

- [ ] **Step 1: 실패하는 테스트 추가** (`__tests__/services/user.test.ts`; `createMockUser`에서 `name`/`email`/`image`/`emailVerified`를 지운다)

```ts
describe("parseUserSearch", () => {
  beforeEach(() => { process.env.EMAIL_HASH_SECRET = "test-secret"; });
  it("returns undefined for empty or blank input", () => {
    expect(parseUserSearch(undefined)).toBeUndefined();
    expect(parseUserSearch("   ")).toBeUndefined();
  });
  it("hashes input that contains @", () => {
    expect(parseUserSearch(" User@Example.com ")).toEqual({ emailHash: hashEmail("user@example.com") });
  });
  it("treats anything else as a user id", () => {
    expect(parseUserSearch(" cm123abc ")).toEqual({ id: "cm123abc" });
  });
});

it("findAll passes the parsed search to the repository", async () => {
  // isAdmin true, findAllWithCount resolves { data: [], total: 0 }
  await service.findAll("admin", { search: "User@Example.com" });
  expect(userRepository.findAllWithCount).toHaveBeenCalledWith(
    expect.objectContaining({ search: { emailHash: hashEmail("user@example.com") } })
  );
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test -- --testPathPattern=services/user` / Expected: FAIL
- [ ] **Step 3: 인터페이스, 저장소, 서비스 구현** — 저장소의 네 군데 `OR: [name contains, email contains]`를 위 완전 일치 조건으로 바꾸고, 반환 객체는 `{ id, roles }`만 만든다.
- [ ] **Step 4: 통과 확인** — 같은 명령, Expected: PASS
- [ ] **Step 5: 어드민 사용자 화면**
  - `page.tsx`: `users`를 `{ id, roles }`로만 넘기고 `labels.name`, `labels.email`을 뺀다.
  - `admin-users-content.tsx`: 사용자 타입과 labels 타입에서 `name`/`email`/`image`를 빼고, `Avatar`와 `Image` 블록을 지우고 `<UserName>{user.id}</UserName>`을 보여 준다. 쓰이지 않게 된 styled 컴포넌트와 import를 지운다. 롤 편집 모달 등 `user.name`을 쓰던 다른 자리도 `user.id`로 바꾼다.
  - `adminUsers.searchPlaceholder` — ko `"전체 이메일 주소 또는 사용자 ID"`, en `"Full email address or user ID"`, ja `"メールアドレス全体またはユーザーID"`. `adminUsers.name`, `adminUsers.email` 키는 세 파일에서 지운다.

### Task 5: 응답 검색과 어드민 응답 관리

**Files:**
- Modify: `lib/repositories/interfaces/response.ts`, `lib/repositories/prisma/response.ts`, `lib/services/response.ts`
- Modify: `app/admin/boards/[boardId]/responses/page.tsx`, `app/admin/boards/[boardId]/responses/admin-responses-content.tsx`, `app/api/admin/boards/[boardId]/responses/route.ts`, `lib/i18n/messages/{ko,en,ja}.json`
- Test: `__tests__/services/response.test.ts`

**Interfaces:**
- Consumes: `hashEmail` (Task 1).
- Produces:
  - `AdminResponseFilter = { username?: string; authorId?: string; emailHash?: string; userId?: string; ip?: string }`
  - `ResponseWithUser.user`는 `{ id: string } | null`.
  - `SearchType = "username" | "authorId" | "email" | "userId" | "content" | "ip"`
  - `responseService.findByBoardId`가 필터를 이렇게 만든다: `email` → `{ emailHash: hashEmail(search) }`, `userId` → `{ userId: search.trim() }`, 나머지는 지금처럼 `{ [searchType]: search }`.

- [ ] **Step 1: 실패하는 테스트 추가** (`__tests__/services/response.test.ts`의 기존 mock 구성을 따른다)

```ts
it("findByBoardId hashes an email search", async () => {
  process.env.EMAIL_HASH_SECRET = "test-secret";
  await service.findByBoardId("free", { searchType: "email", search: " User@Example.com " });
  expect(responseRepository.findByBoardIdCursor).toHaveBeenCalledWith(
    "free", expect.objectContaining({ filter: { emailHash: hashEmail("user@example.com") } })
  );
});
it("findByBoardId passes a user id search through trimmed", async () => {
  await service.findByBoardId("free", { searchType: "userId", search: " cm123 " });
  expect(responseRepository.findByBoardIdCursor).toHaveBeenCalledWith(
    "free", expect.objectContaining({ filter: { userId: "cm123" } })
  );
});
it("findByBoardId keeps username searches as they were", async () => {
  await service.findByBoardId("free", { searchType: "username", search: "abc" });
  expect(responseRepository.findByBoardIdCursor).toHaveBeenCalledWith(
    "free", expect.objectContaining({ filter: { username: "abc" } })
  );
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test -- --testPathPattern=services/response` / Expected: FAIL
- [ ] **Step 3: 서비스와 인터페이스 구현**
- [ ] **Step 4: 저장소 수정** (`lib/repositories/prisma/response.ts`)
  - `buildAdminFilter`: `filter.emailHash` → `conditions.user = { emailHash: filter.emailHash }`, `filter.userId` → `conditions.userId = filter.userId`.
  - `findByBoardIdCursor`의 원시 SQL: `filter.emailHash` → `AND u."emailHash" = ${filter.emailHash}` (이때만 `JOIN "User" u`), `filter.userId` → `AND r."userId" = ${filter.userId}`. `u.id`, `u.name`, `u.email` 선택과 그 외 경우의 `LEFT JOIN "User"`를 지운다.
  - `findByBoardIdChunked`의 원시 SQL: `u.id`/`u.name`/`u.email` 선택, `LEFT JOIN "User" u`, 바깥 `r.user_id`/`r.user_name`/`r.user_email`을 지운다.
  - 두 곳의 `RawRow`에서 `user_id`/`user_name`/`user_email`을 지우고 매핑을 `user: row.userId ? { id: row.userId } : null`로 바꾼다.
  - 이 파일에서 `user`를 `include`/`select`하며 `name`이나 `email`을 읽는 다른 자리가 있으면 `id`만 읽게 바꾼다 (`grep -n "email\|user_name\|name: true" lib/repositories/prisma/response.ts`가 `username` 외에는 아무것도 내지 않아야 한다).
- [ ] **Step 5: 통과 확인** — Step 2의 명령, Expected: PASS
- [ ] **Step 6: 어드민 응답 화면**
  - `page.tsx`, `route.ts`: `userName`, `userEmail`을 응답 객체에서 뺀다. `page.tsx`의 labels에 `searchByUserId: t("searchByUserId")` 추가.
  - `admin-responses-content.tsx`: 응답 타입에서 `userName`/`userEmail` 제거, labels 타입에 `searchByUserId` 추가, `<option value="userId">{labels.searchByUserId}</option>`를 `email` 옵션 다음에 추가. 444~451행의 두 갈래 배지를 하나로 합친다: `response.userId`가 있으면 `<ClickableUserBadge $tone="accent" onClick={() => handleSearchBy("userId", response.userId!)}>{labels.user}: {response.userId}</ClickableUserBadge>`.
  - `adminResponses.searchByUserId` — ko `"사용자 ID"`, en `"User ID"`, ja `"ユーザーID"`.

### Task 6: 기존 데이터 변환

**Files:**
- Create: `lib/auth/email-backfill.ts`, `scripts/hash-emails.ts`
- Test: `__tests__/auth/email-backfill.test.ts`

**Interfaces:**
- Consumes: `hashEmail`, `normalizeEmail` (Task 1).
- Produces (`lib/auth/email-backfill.ts`, `db`는 `PrismaClient`):
  - `findDuplicateEmails(rows: { id: string; email: string }[]): string[][]` — 정규화 후 같은 이메일을 가진 사용자 ID 묶음.
  - `hashPending(db, opts: { force: boolean; dryRun: boolean }): Promise<{ hashed: number; duplicates: string[][] }>`
    - 대상: `email IS NOT NULL`이고 (`force`면 전부, 아니면 `emailHash IS NULL`인) 행.
    - `email IS NOT NULL`인 전체 행에서 중복이 하나라도 있으면 아무것도 쓰지 않고 `{ hashed: 0, duplicates }`.
    - `dryRun`이면 쓰지 않고 대상 수를 `hashed`로 반환.
    - 쓰기는 하나의 `db.$transaction` 안에서 행마다 `user.update({ where: { id }, data: { emailHash } })`.
  - `wipePlaintext(db, opts: { dryRun: boolean }): Promise<{ wiped: number; unhashed: number }>`
    - `unhashed` = `email IS NOT NULL AND emailHash IS NULL`인 행 수. 0보다 크면 아무것도 지우지 않고 `{ wiped: 0, unhashed }`.
    - 아니면 하나의 트랜잭션에서 `user.updateMany({ where: { emailHash: { not: null } }, data: { email: null, name: null, image: null, emailVerified: null } })`와 `account.updateMany({ data: { refresh_token: null, access_token: null, expires_at: null, token_type: null, scope: null, id_token: null, session_state: null } })`. `wiped`는 지우기 전 `email IS NOT NULL`이던 행 수.
    - `dryRun`이면 쓰지 않고 같은 수를 반환.
  - `countPlaintext(db): Promise<number>` — `email IS NOT NULL`인 행 수.

- [ ] **Step 1: 실패하는 테스트 작성** — `db`는 `{ user: { findMany, count, update, updateMany }, account: { updateMany }, $transaction }` mock이고 `$transaction`은 배열이면 `Promise.all`, 함수면 `db`를 넘겨 실행하게 한다.

```ts
it("findDuplicateEmails groups ids whose emails normalize to the same value", () => {
  expect(findDuplicateEmails([
    { id: "a", email: "X@example.com" }, { id: "b", email: " x@example.com" }, { id: "c", email: "y@example.com" },
  ])).toEqual([["a", "b"]]);
});
it("hashPending writes a hash for each pending row and leaves the email alone", async () => {
  // findMany → [{ id: "a", email: "A@example.com", emailHash: null }]
  const result = await hashPending(db, { force: false, dryRun: false });
  expect(db.user.update).toHaveBeenCalledWith({ where: { id: "a" }, data: { emailHash: hashEmail("a@example.com") } });
  expect(result).toEqual({ hashed: 1, duplicates: [] });
});
it("hashPending skips rows that already have a hash unless forced", async () => {
  // rows: a (emailHash null), b (emailHash "old")
  // force false → update called once (a); force true → twice (a, b)
});
it("hashPending writes nothing when duplicates exist", async () => {
  // rows: a "x@example.com", b "X@example.com"
  expect(result).toEqual({ hashed: 0, duplicates: [["a", "b"]] });
  expect(db.user.update).not.toHaveBeenCalled();
});
it("hashPending writes nothing on a dry run", async () => { /* hashed: 1, update not called */ });
it("wipePlaintext refuses while any row has an email but no hash", async () => {
  // count(email not null, emailHash null) → 2
  expect(await wipePlaintext(db, { dryRun: false })).toEqual({ wiped: 0, unhashed: 2 });
  expect(db.user.updateMany).not.toHaveBeenCalled();
  expect(db.account.updateMany).not.toHaveBeenCalled();
});
it("wipePlaintext clears user fields and every account token", async () => {
  // unhashed 0, count(email not null) → 3
  expect(await wipePlaintext(db, { dryRun: false })).toEqual({ wiped: 3, unhashed: 0 });
  expect(db.user.updateMany).toHaveBeenCalledWith({
    where: { emailHash: { not: null } },
    data: { email: null, name: null, image: null, emailVerified: null },
  });
  expect(db.account.updateMany).toHaveBeenCalledWith({
    data: { refresh_token: null, access_token: null, expires_at: null, token_type: null, scope: null, id_token: null, session_state: null },
  });
});
it("wipePlaintext writes nothing on a dry run", async () => { /* wiped: 3, updateMany not called */ });
```

- [ ] **Step 2: 실패 확인** — Run: `npm test -- --testPathPattern=auth/email-backfill` / Expected: FAIL
- [ ] **Step 3: `lib/auth/email-backfill.ts` 구현**
- [ ] **Step 4: 통과 확인** — 같은 명령, Expected: PASS
- [ ] **Step 5: `scripts/hash-emails.ts` 작성** — `scripts/import.ts`의 앞부분과 같은 방식으로 `--env <file>`(기본 `.env`)을 `dotenv`로 읽고 `PrismaPg` 어댑터로 `PrismaClient`를 만든다. 인자: `--wipe`, `--force`, `--dry-run`. `--wipe`와 `--force`를 함께 주면 오류로 끝낸다.
  - 시작할 때 `EMAIL_HASH_SECRET`이 없으면 메시지를 내고 종료 코드 1.
  - 기본: `hashPending` 실행. 중복이 있으면 ID 묶음을 출력하고 종료 코드 1. 아니면 해시한 행 수와 `countPlaintext` 결과를 출력하고, 다음 할 일(어드민에서 기존 계정 이메일로 검색해 확인한 뒤 `--wipe`)을 한 줄로 안내한다.
  - `--wipe`: `wipePlaintext` 실행. `unhashed > 0`이면 그 수를 출력하고 종료 코드 1. 아니면 지운 행 수와 남은 원문 수(`countPlaintext`, 0이어야 함)를 출력한다.
  - 실행하지 않는다. `npx tsc --noEmit`으로 타입만 확인한다 (Task 7).

### Task 7: 문서, 전체 검증, 커밋

**Files:**
- Modify: `.env.example`, `README.md`, `deploy/docker-compose.swarm.yml`, `CHANGELOG.md`, `CLAUDE.md`

- [ ] **Step 1: 환경변수 문서**
  - `.env.example`: `NEXTAUTH_SECRET` 아래에 `EMAIL_HASH_SECRET=generate-with-openssl-rand-base64-32`와, 잃거나 바꾸면 이메일 검색이 기존 계정과 맞지 않게 된다는 한 줄 주석.
  - `README.md`: 환경변수 표(72행 근처)에 `EMAIL_HASH_SECRET` 행 (`이메일 해시 키. 설정 후 바꾸지 말 것`, `openssl rand -base64 32`로 생성), 200행 근처 예시에 `EMAIL_HASH_SECRET="your-email-hash-secret"`.
  - `deploy/docker-compose.swarm.yml`: web 서비스 `environment`의 `NEXTAUTH_SECRET` 다음 줄에 `- EMAIL_HASH_SECRET=${EMAIL_HASH_SECRET}`. (`deploy/docker-compose.yml`과 `openchamchijs.container`는 `.env` 파일을 읽으므로 고칠 것이 없다.)
- [ ] **Step 2: `CHANGELOG.md` Unreleased**
  - `### Changed`: 이메일을 저장하지 않고 키가 있는 해시만 저장한다는 것, Google 토큰을 저장하지 않는다는 것, 어드민 사용자 목록과 응답 관리가 이름·이메일 대신 사용자 ID를 보여 주고 이메일 검색이 전체 주소 완전 일치로 바뀐다는 것, 응답 관리에 사용자 ID 검색이 생겼다는 것.
  - 업그레이드 절차를 번호 목록으로: 마이그레이션 적용 → `EMAIL_HASH_SECRET` 설정(Swarm은 `docker service update --env-add`) → 앱 배포 → 옛 컨테이너가 모두 내려간 뒤 소스 체크아웃에서 `npx tsx scripts/hash-emails.ts --env <file>` → 어드민에서 기존 계정을 이메일로 검색해 확인(안 되면 키를 맞추고 `--force`) → `npx tsx scripts/hash-emails.ts --env <file> --wipe`.
  - 경고: 다음 릴리스가 옛 칼럼을 삭제하며 이 절차를 마치지 않은 DB에서는 그 마이그레이션이 중단된다는 것, 키를 잃으면 기존 계정이 이메일 검색에 잡히지 않는다는 것, 기존 DB 백업에는 원문이 남는다는 것.
- [ ] **Step 3: `CLAUDE.md`**
  - Authentication & Authorization: 이메일은 `User.emailHash`(HMAC-SHA256, `EMAIL_HASH_SECRET`)로만 저장, 어댑터는 `lib/auth/adapter.ts`, 세션과 JWT에는 `id`만, `Account`에는 토큰을 저장하지 않음.
  - Key Directories: `lib/auth/` 항목에 `email-hash.ts`, `adapter.ts`, `logger.ts` 추가.
- [ ] **Step 4: 남은 참조 확인**

Run: `grep -rnI --include='*.ts' --include='*.tsx' -E "session\??\.user\??\.(name|email|image)|user\.(name|email|image)\b|userEmail|userName|emailVerified" app lib components`
Expected: `lib/auth/email-backfill.ts`와 `lib/auth/adapter.ts`의 주석 외에는 결과 없음. 남은 것이 있으면 사용자 ID 표시나 삭제로 바꾼다.

- [ ] **Step 5: 전체 검증**

Run: `npx tsc --noEmit` / Expected: 오류 없음
Run: `npm run lint` / Expected: 오류 없음
Run: `npm test` / Expected: 전부 PASS
Run: `npm run build` / Expected: 성공 (`EMAIL_HASH_SECRET` 없이도 빌드되어야 한다)

- [ ] **Step 6: 커밋** — 스펙과 계획 문서를 포함한다.

```bash
git add -A
git commit -m "feat: store a keyed hash instead of the email address"
```

- [ ] **Step 7: 사용자에게 넘길 확인 목록 보고** — 실제 Google 로그인으로 신규 가입, 기존 계정 재로그인, 탈퇴 후 재가입이 되는지, 어드민에서 이메일 완전 일치 검색이 되는지는 실행자가 확인하지 못했다고 명시한다.

---

# Part 2 — 릴리스 2 (PR 2, 릴리스 1 태그와 운영 DB 변환 이후)

### Task 8: 옛 칼럼 삭제

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<YYYYMMDDHHMMSS>_drop_user_email_and_account_tokens/migration.sql` (작성 시각으로 이름을 정한다)
- Delete: `lib/auth/email-backfill.ts`, `scripts/hash-emails.ts`, `__tests__/auth/email-backfill.test.ts`
- Modify: `__tests__/auth/adapter.test.ts`, `CHANGELOG.md`, `CLAUDE.md`

- [ ] **Step 1: 스키마** — `User`에서 `email`, `name`, `image`, `emailVerified`를, `Account`에서 `refresh_token`, `access_token`, `expires_at`, `token_type`, `scope`, `id_token`, `session_state`를 지운다.
- [ ] **Step 2: 마이그레이션 SQL**

```sql
-- Stop if any account still has an email that was never hashed.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" WHERE "email" IS NOT NULL AND "emailHash" IS NULL) THEN
    RAISE EXCEPTION 'Some accounts have an email but no emailHash. Deploy the previous release and run scripts/hash-emails.ts before applying this migration.';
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
```

Run: `npx prisma generate` / Expected: 오류 없이 끝남.

- [ ] **Step 3: 변환 코드 삭제** — 위 세 파일을 지우고, `adapter.test.ts`의 mock 행에서 `email`/`name` 필드를 뺀다 ("never returns the legacy email or name" 테스트는 지운다).
- [ ] **Step 4: 문서** — `CHANGELOG.md` Unreleased에 칼럼 삭제와, 이전 릴리스의 변환 절차를 마치지 않았으면 마이그레이션이 중단되며 그때는 `npx prisma migrate resolve --rolled-back <migration name>` 후 이전 릴리스부터 진행해야 한다는 안내. `CLAUDE.md`에 옛 칼럼이나 변환 스크립트 언급이 남아 있으면 지운다.
- [ ] **Step 5: 검증**

Run: `npx tsc --noEmit && npm run lint && npm test && npm run build` / Expected: 전부 성공
Run: `grep -rn "hash-emails\|email-backfill" --include='*.ts' --include='*.md' . --exclude-dir=node_modules --exclude-dir=docs`
Expected: `CHANGELOG.md`의 과거 릴리스 항목 외에는 결과 없음.

- [ ] **Step 6: 커밋**

```bash
git add -A
git commit -m "feat: drop the email, name and OAuth token columns"
```
