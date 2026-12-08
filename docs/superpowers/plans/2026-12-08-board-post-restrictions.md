# Board Post Restrictions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 게시판별로 IP 대역 차단과 인증 계정 전용 글쓰기를 켤 수 있게 한다.

**Architecture:** 전역 설정에 CIDR 목록 텍스트를 하나 두고, 게시판에 불리언 두 개를 추가한다. 기존 해외 IP 검사를 포함한 세 차단을 `checkWriteRestrictions` 하나로 묶어 스레드 생성과 응답 생성 API에서 호출한다. 대역 매칭은 Node 내장 `net.BlockList`를 쓴다.

**Tech Stack:** Next.js 16, Prisma 7 (PostgreSQL), Zod, Jest, next-intl, `node:net`.

**Spec:** `docs/superpowers/specs/2026-12-08-board-post-restrictions-design.md`

## Global Constraints

- 새 의존성을 추가하지 않는다.
- 이름은 고정이다: `GlobalSettings.blockedIpRanges`, `Board.blockIpRanges`, `Board.verifiedOnly`, 에러 코드 `IP_RANGE_BLOCKED`, `VERIFIED_ONLY`. 기존 `FOREIGN_IP_BLOCKED`는 그대로 둔다.
- 차단 통과 조건은 `roleService.isVerified(userId)`(VERIFIED 또는 ADMIN)뿐이다. 게시판 어드민 롤은 통과 조건이 아니다.
- 쓰기 잠금(`checkWriteLocked`)은 건드리지 않는다.
- `npx prisma migrate dev`와 `npx prisma db push`를 실행하지 않는다. 로컬 환경이 운영 DB를 가리킬 수 있다. 마이그레이션 SQL은 직접 작성하고 `npx prisma generate`만 실행한다.
- 커밋은 마지막 Task에서 한 번만 한다. 중간 Task에서는 커밋하지 않는다.
- i18n 문구는 ko/en/ja 세 파일 모두에 추가한다.

## Review Focus

1. IPv6 주소가 대괄호나 zone id가 붙은 채로 들어온다 (`[2001:db8::1]`, `fe80::1%eth0`). 차단 대역에 속하면 막혀야 한다. → Task 1 테스트.
2. 클라이언트 IP를 알 수 없거나 형식이 깨져 있다 (`unknown`, 빈 문자열). 예외 없이 "대역에 없음"으로 처리되어 글쓰기가 통과해야 한다. → Task 1 테스트.
3. 전역 대역 목록이 비어 있는데 게시판에서 IP 대역 차단을 켰다. 아무도 막히지 않아야 한다. → Task 3 테스트.
4. 대역 텍스트에 Windows 줄바꿈(`\r\n`), 앞뒤 공백, 주석만 있는 줄이 섞여 있다. 유효한 줄은 정상 인식되어야 한다. → Task 1 테스트.
5. 로그인한 사용자의 계정이 삭제되어 세션만 남아 있다 (`isVerified`가 false). 비로그인과 똑같이 차단되어야 한다. → Task 3 테스트.

---

### Task 1: IP 대역 파싱과 매칭

**Files:**
- Create: `lib/ip-ranges.ts`
- Test: `__tests__/utils/ip-ranges.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface IpRange { address: string; prefix: number; family: "ipv4" | "ipv6" }
  export interface ParsedIpRanges { ranges: IpRange[]; invalidLines: number[] } // invalidLines는 1부터 세는 줄 번호
  export function parseIpRanges(text: string): ParsedIpRanges
  export function isIpInRanges(ip: string, text: string): boolean
  ```

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { parseIpRanges, isIpInRanges } from "@/lib/ip-ranges";

describe("parseIpRanges", () => {
  it("parses cidr lines, single ips, comments and blank lines", () => {
    const text = "39.7.0.0/16 # SKT\n\n# 주석만 있는 줄\n  1.2.3.4  \r\n2001:2d8::/32\n2001:db8::1";
    expect(parseIpRanges(text)).toEqual({
      ranges: [
        { address: "39.7.0.0", prefix: 16, family: "ipv4" },
        { address: "1.2.3.4", prefix: 32, family: "ipv4" },
        { address: "2001:2d8::", prefix: 32, family: "ipv6" },
        { address: "2001:db8::1", prefix: 128, family: "ipv6" },
      ],
      invalidLines: [],
    });
  });

  it("reports invalid lines by 1-based line number", () => {
    const text = "39.7.0.0/16\nnot-an-ip\n1.2.3.4/33\n2001:db8::/129\n1.2.3.4/\n1.2.3.4/8/8";
    expect(parseIpRanges(text).invalidLines).toEqual([2, 3, 4, 5, 6]);
  });

  it("returns nothing for empty text", () => {
    expect(parseIpRanges("")).toEqual({ ranges: [], invalidLines: [] });
  });
});

describe("isIpInRanges", () => {
  const text = "39.7.0.0/16\n2001:2d8::/32\n203.0.113.5";

  it.each([
    ["39.7.28.1", true],
    ["39.8.0.1", false],
    ["203.0.113.5", true],
    ["203.0.113.6", false],
    ["2001:2d8:1234::1", true],
    ["2001:2d9::1", false],
    ["::ffff:39.7.28.1", true],
    ["[2001:2d8::1]", true],
    ["2001:2d8::1%eth0", true],
    ["unknown", false],
    ["", false],
  ])("%s -> %s", (ip, expected) => {
    expect(isIpInRanges(ip, text)).toBe(expected);
  });

  it("matches nothing when the list is empty", () => {
    expect(isIpInRanges("39.7.28.1", "")).toBe(false);
  });

  it("ignores invalid lines and still matches valid ones", () => {
    expect(isIpInRanges("39.7.28.1", "garbage\n39.7.0.0/16")).toBe(true);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npm test -- --testPathPattern=ip-ranges`
Expected: FAIL (모듈 없음)

- [ ] **Step 3: `lib/ip-ranges.ts` 구현**

- 줄 처리 순서: `\r?\n`으로 나누고, `#` 뒤를 버리고, trim한 뒤 빈 줄은 건너뛴다.
- 주소 검증은 `net.isIP`, prefix는 정수이며 IPv4는 0~32, IPv6는 0~128.
- `isIpInRanges`는 입력 IP에서 대괄호와 `%` 뒤 zone id를 떼고 `net.isIP`가 0이면 `false`를 돌려준다. 매칭은 `net.BlockList`의 `addSubnet`과 `check(ip, family)`를 쓴다.
- 같은 `text`에 대한 `BlockList`는 모듈 수준 변수 하나에 보관해 재사용한다 (마지막 텍스트 하나만).

- [ ] **Step 4: 통과 확인**

Run: `npm test -- --testPathPattern=ip-ranges`
Expected: PASS

---

### Task 2: 데이터 모델과 입력 스키마

**Files:**
- Modify: `prisma/schema.prisma` (`GlobalSettings`, `Board`)
- Create: `prisma/migrations/20261208120000_add_post_restrictions/migration.sql`
- Modify: `lib/repositories/interfaces/board.ts`, `lib/repositories/prisma/board.ts`, `lib/services/board.ts`
- Modify: `lib/repositories/interfaces/global-settings.ts`, `lib/repositories/prisma/global-settings.ts`
- Modify: `lib/schemas/index.ts`
- Modify: `app/api/boards/[boardId]/route.ts` (필드를 하나씩 넘기는 경우에만)
- Modify: `__tests__/services/board.test.ts`, `response.test.ts`, `thread.test.ts`, `notice.test.ts` (게시판 픽스처)
- Test: `__tests__/schemas/` 안의 기존 스키마 테스트 파일에 추가 (없으면 `__tests__/schemas/post-restrictions.test.ts` 생성)

**Interfaces:**
- Consumes: `parseIpRanges` (Task 1)
- Produces: `BoardData.blockIpRanges: boolean`, `BoardData.verifiedOnly: boolean`, `GlobalSettingsData.blockedIpRanges: string`. 입력 타입(`CreateBoardInput`, `UpdateBoardInput`, `ConfigBoardInput`, `UpdateGlobalSettingsInput`)에는 같은 이름의 선택 필드.

- [ ] **Step 1: 실패하는 스키마 테스트 작성**

```ts
import { updateSettingsSchema, updateBoardSchema, configBoardSchema, createBoardSchema } from "@/lib/schemas";

describe("blockedIpRanges setting", () => {
  it("accepts valid ranges with comments", () => {
    const r = updateSettingsSchema.safeParse({ blockedIpRanges: "39.7.0.0/16 # SKT\n2001:2d8::/32" });
    expect(r.success).toBe(true);
  });

  it("accepts an empty string", () => {
    expect(updateSettingsSchema.safeParse({ blockedIpRanges: "" }).success).toBe(true);
  });

  it("rejects invalid lines and names them", () => {
    const r = updateSettingsSchema.safeParse({ blockedIpRanges: "39.7.0.0/16\nnope\n1.2.3.4/40" });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.flatten().fieldErrors.blockedIpRanges).toEqual(["INVALID_IP_RANGES:2,3"]);
    }
  });

  it("rejects text over 20000 characters", () => {
    expect(updateSettingsSchema.safeParse({ blockedIpRanges: "1.2.3.4\n".repeat(2501) }).success).toBe(false);
  });
});

describe("board restriction flags", () => {
  it.each([createBoardSchema, updateBoardSchema, configBoardSchema])("accepts the new flags", (schema) => {
    const base = schema === createBoardSchema ? { id: "free", name: "Free" } : {};
    const r = schema.safeParse({ ...base, blockIpRanges: true, verifiedOnly: true });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toMatchObject({ blockIpRanges: true, verifiedOnly: true });
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npm test -- --testPathPattern=schemas`
Expected: 새 테스트 FAIL

- [ ] **Step 3: Prisma 스키마와 마이그레이션**

`schema.prisma`:
- `GlobalSettings`: `blockedIpRanges String @default("")` (`countryCode` 아래)
- `Board`: `blockIpRanges Boolean @default(false)`, `verifiedOnly Boolean @default(false)` (`blockForeignIp` 아래)

`migration.sql` (테이블과 칼럼 표기는 직전 마이그레이션 `20261023150000_add_push_cooldown_seconds`의 방식과 맞는지 확인한다):

```sql
ALTER TABLE "GlobalSettings" ADD COLUMN "blockedIpRanges" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Board" ADD COLUMN "blockIpRanges" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Board" ADD COLUMN "verifiedOnly" BOOLEAN NOT NULL DEFAULT false;
```

Run: `npx prisma generate`
Expected: 성공

- [ ] **Step 4: 저장소, 서비스, Zod 스키마**

- `blockForeignIp`가 나오는 모든 인터페이스, 저장소, 서비스 코드에 `blockIpRanges`와 `verifiedOnly`를 같은 방식으로 추가한다 (`grep -rn blockForeignIp lib app`으로 빠진 곳이 없는지 확인).
- `countryCode`가 나오는 전역 설정 인터페이스와 저장소에 `blockedIpRanges`를 같은 방식으로 추가한다. 최초 생성 기본값은 `""`.
- `createBoardSchema`, `updateBoardSchema`, `configBoardSchema`에 `z.boolean().optional()` 두 개.
- `updateSettingsSchema.blockedIpRanges`: `z.string().max(20000)`에 `superRefine`으로 `parseIpRanges(text).invalidLines`가 비어 있지 않으면 메시지 `INVALID_IP_RANGES:<쉼표로 이은 줄 번호>` 이슈를 추가한다. 선택 필드다.
- 테스트 픽스처의 게시판 객체에 `blockIpRanges: false, verifiedOnly: false`를 추가한다.

- [ ] **Step 5: 통과 확인**

Run: `npm test && npx tsc --noEmit`
Expected: 전부 PASS, 타입 오류 없음 (UI 파일의 타입 오류는 Task 4에서 해결하므로, 여기서는 `lib/`와 `__tests__/` 오류가 없으면 된다)

---

### Task 3: 통합 검사와 API 적용

**Files:**
- Create: `lib/api/write-restriction-check.ts`
- Modify: `lib/api/foreign-ip-check.ts` (`checkForeignIpBlocked` 삭제, `getClientIp`만 남김)
- Modify: `app/api/boards/[boardId]/threads/route.ts:68-72`
- Modify: `app/api/boards/[boardId]/threads/[threadId]/responses/route.ts:202-206`
- Delete: `__tests__/api/foreign-ip-check.test.ts`
- Test: `__tests__/api/write-restriction-check.test.ts`

**Interfaces:**
- Consumes: `isIpInRanges` (Task 1), `BoardData`의 세 플래그와 `GlobalSettingsData.blockedIpRanges` (Task 2), 기존 `getClientIp`, `isForeignIp`, `globalSettingsService.get()`, `roleService.isVerified`
- Produces: `export async function checkWriteRestrictions(request: NextRequest, board: BoardData): Promise<NextResponse | null>`

- [ ] **Step 1: 실패하는 테스트 작성**

기존 `foreign-ip-check.test.ts`의 mock 구성을 그대로 쓰되, `globalSettingsService`는 `get: jest.fn()`으로 바꾸고 `@/lib/ip-ranges`는 mock하지 않는다. 요청은 `x-forwarded-for` 헤더로 IP를 준다.

```ts
const settings = (blockedIpRanges = "39.7.0.0/16") => ({ countryCode: "KR", blockedIpRanges });
const req = (ip = "39.7.28.1") =>
  new NextRequest("http://localhost/api/test", { headers: { "x-forwarded-for": ip } });
const board = (flags: Partial<{ blockForeignIp: boolean; blockIpRanges: boolean; verifiedOnly: boolean }>) =>
  ({ id: "free", blockForeignIp: false, blockIpRanges: false, verifiedOnly: false, ...flags }) as never;
const anonymous = () => mockSession.mockResolvedValue(null);
const loggedIn = (verified: boolean) => {
  mockSession.mockResolvedValue({ user: { id: "u1" } });
  mockIsVerified.mockResolvedValue(verified);
};
const expectBlocked = async (result: NextResponse | null, code: string) => {
  expect(result?.status).toBe(403);
  await expect(result?.json()).resolves.toEqual({ error: code });
};
```

케이스 (각각 `it` 하나):

| 이름 | 게시판 플래그 | 사용자 | IP / 설정 | 기대 |
|---|---|---|---|---|
| allows when nothing is enabled, without reading the session | 없음 | - | - | `null`, `getServerSession` 호출 안 됨 |
| blocks an anonymous foreign ip | foreign | 비로그인 | `isForeignIp` true | `FOREIGN_IP_BLOCKED` |
| allows a domestic ip | foreign | 비로그인 | `isForeignIp` false | `null` |
| blocks an anonymous ip in a blocked range | ranges | 비로그인 | `39.7.28.1` | `IP_RANGE_BLOCKED` |
| allows an ip outside the ranges | ranges | 비로그인 | `39.8.0.1` | `null` |
| allows everyone when the range list is empty | ranges | 비로그인 | 설정 `""` | `null` |
| blocks a logged-in unverified user in a blocked range | ranges | 로그인, 미인증 | `39.7.28.1` | `IP_RANGE_BLOCKED` |
| blocks anonymous users on a verified-only board | verifiedOnly | 비로그인 | - | `VERIFIED_ONLY` |
| blocks logged-in unverified users on a verified-only board | verifiedOnly | 로그인, 미인증 | - | `VERIFIED_ONLY` |
| lets a verified user through every restriction | 셋 다 | 로그인, 인증 | `isForeignIp` true, `39.7.28.1` | `null`, `isVerified("u1")` 호출됨 |
| reports foreign ip before range, and range before verified-only | 셋 다 | 비로그인 | (a) foreign true + 대역 안 → `FOREIGN_IP_BLOCKED`, (b) foreign false + 대역 안 → `IP_RANGE_BLOCKED`, (c) foreign false + 대역 밖 → `VERIFIED_ONLY` |

- [ ] **Step 2: 실패 확인**

Run: `npm test -- --testPathPattern=write-restriction-check`
Expected: FAIL (모듈 없음)

- [ ] **Step 3: `checkWriteRestrictions` 구현**

순서는 spec의 "검사" 절 1~5와 같다. 세션 조회와 `isVerified` 호출은 한 번만 한다. 전역 설정은 `globalSettingsService.get()` 한 번으로 `countryCode`와 `blockedIpRanges`를 함께 읽는다.

- [ ] **Step 4: 호출부 교체와 정리**

- 두 route에서 `checkForeignIpBlocked` 호출 블록을 `checkWriteRestrictions`로 바꾼다. 변수명은 `restricted`, 주석은 `// Check write restrictions (foreign IP, IP ranges, verified-only)`.
- `lib/api/foreign-ip-check.ts`에서 `checkForeignIpBlocked`와 쓰지 않게 된 import를 지운다. `getClientIp`는 남긴다 (responses route가 사용).
- `__tests__/api/foreign-ip-check.test.ts`를 지운다.
- `globalSettingsService.getCountryCode`를 쓰는 곳이 더 없으면 서비스에서 지운다 (`grep -rn getCountryCode`로 확인).

- [ ] **Step 5: 통과 확인**

Run: `npm test`
Expected: 전부 PASS

---

### Task 4: 관리 화면, 글쓰기 폼, 번역

**Files:**
- Modify: `lib/i18n/messages/ko.json`, `en.json`, `ja.json`
- Modify: `app/admin/boards/page.tsx`, `app/admin/boards/boards-content.tsx`
- Modify: `app/admin/settings/page.tsx`, `app/admin/settings/admin-settings-content.tsx`
- Modify: `app/index/[boardId]/create/page.tsx`, `app/index/[boardId]/create/create-thread-content.tsx:310-315`
- Modify: `app/trace/[boardId]/[threadId]/[[...range]]/page.tsx`, `thread-detail-content.tsx`, `components/response/ResponseFormSection.tsx:509-513`

**Interfaces:**
- Consumes: Task 2의 필드, Task 3의 에러 코드, Task 2의 검증 메시지 `INVALID_IP_RANGES:<줄 번호>`

- [ ] **Step 1: 번역 키 추가**

| 네임스페이스 | 키 | ko | en | ja |
|---|---|---|---|---|
| `adminBoards` | `blockIpRanges` | IP 대역 차단 | Block IP ranges | IP帯域ブロック |
| `adminBoards` | `verifiedOnly` | 인증 계정만 글쓰기 | Verified accounts only | 認証アカウントのみ書き込み |
| `createThread`, `threadDetail` | `ipRangeBlocked` | 이 IP 대역에서는 작성할 수 없습니다. | You cannot post from this IP range. | このIP帯域からは書き込めません。 |
| `createThread`, `threadDetail` | `verifiedOnly` | 인증된 계정만 작성할 수 있습니다. | Only verified accounts can post. | 認証されたアカウントのみ書き込めます。 |
| `adminSettings` | `blockedIpRanges` | 차단 IP 대역 | Blocked IP ranges | ブロックIP帯域 |
| `adminSettings` | `blockedIpRangesDescription` | 한 줄에 하나씩 CIDR 또는 IP를 입력합니다. # 뒤는 주석입니다. 게시판에서 "IP 대역 차단"을 켜야 적용됩니다. | One CIDR or IP per line. Text after # is a comment. Applies only to boards with "Block IP ranges" on. | 1行に1つのCIDRまたはIPを入力します。#以降はコメントです。掲示板で「IP帯域ブロック」を有効にすると適用されます。 |
| `adminSettings` | `blockedIpRangesInvalid` | 잘못된 대역이 있습니다 (줄: {lines}) | Invalid ranges (lines: {lines}) | 無効な帯域があります（行: {lines}） |

- [ ] **Step 2: 게시판 관리 화면**

`boards-content.tsx`에서 `blockForeignIp` 체크박스 바로 아래에 같은 마크업으로 체크박스 두 개(`blockIpRanges`, `verifiedOnly`)를 추가한다. 타입, 초기값(`false`), 편집 시 채우기, 저장 요청 본문, `page.tsx`의 데이터와 labels까지 `blockForeignIp`가 지나가는 모든 자리에 넣는다.

- [ ] **Step 3: 전역 설정 화면**

`admin-settings-content.tsx`의 `countryCode` 입력 아래에 `blockedIpRanges` textarea(8줄, 고정폭 글꼴, `spellCheck={false}`)와 `Description`을 추가하고 저장 요청 본문에 넣는다. 저장 응답이 400이고 `error.fieldErrors.blockedIpRanges[0]`이 `INVALID_IP_RANGES:`로 시작하면, 뒤의 줄 번호를 `blockedIpRangesInvalid` 문구의 `{lines}`에 넣어 이 화면이 기존에 저장 오류를 보여주는 자리에 표시한다. `page.tsx`에서 초기값과 labels를 넘긴다 (`{lines}` 치환은 클라이언트에서 문자열 replace로 처리하므로 `t.raw("blockedIpRangesInvalid")`로 넘긴다).

- [ ] **Step 4: 글쓰기 폼 에러 문구**

`create-thread-content.tsx`의 `handleErrorResponse`와 `ResponseFormSection.tsx`의 `getErrorMessage`에 `IP_RANGE_BLOCKED` → `labels.ipRangeBlocked`, `VERIFIED_ONLY` → `labels.verifiedOnly` 분기를 추가한다. labels 타입과 두 `page.tsx`(그리고 `thread-detail-content.tsx`의 전달 경로)에 `foreignIpBlocked`와 같은 방식으로 넣는다.

- [ ] **Step 5: 확인**

Run: `npx tsc --noEmit && npm run lint && npm test`
Expected: 오류 없음, 전부 PASS

세 번역 파일의 키 집합이 같은지 확인:
Run: `node -e "const f=l=>JSON.stringify(Object.entries(require('./lib/i18n/messages/'+l+'.json')).map(([k,v])=>[k,Object.keys(v).sort()]));console.log(f('ko')===f('en')&&f('ko')===f('ja'))"`
Expected: `true` (변경 전에도 `true`였는지 먼저 확인하고, 원래 `false`였다면 새로 추가한 키만 세 파일에 모두 있는지 본다)

---

### Task 5: 문서, 최종 검증, 커밋

**Files:**
- Modify: `CHANGELOG.md` (Unreleased)
- Modify: `CLAUDE.md` (Board System, Foreign IP Blocking, Key Directories의 `lib/api/` 설명)
- Modify: 매뉴얼 페이지에 해외 IP 차단 설명이 있으면 같은 곳에 새 차단 설명 추가 (`grep -n "foreignIp\|해외 IP" lib/i18n/messages/ko.json`의 `manual` 네임스페이스 확인, 없으면 생략)

- [ ] **Step 1: 문서 갱신**

- `CHANGELOG.md` Unreleased에 Added 항목: 게시판별 IP 대역 차단, 인증 계정 전용 글쓰기, 전역 차단 대역 설정.
- `CLAUDE.md`: Board 설정 목록에 `blockIpRanges`, `verifiedOnly` 추가. "Foreign IP Blocking" 절을 "Write Restrictions"로 넓혀 spec의 글쓰기 규칙 1~3과 검사 순서를 적는다. `lib/api/` 설명의 `foreign-ip-check`를 `write-restriction-check`로 바꾼다. `lib/ip-ranges.ts`를 Key Directories에 추가한다.

- [ ] **Step 2: 최종 검증**

Run: `npm run lint && npm test && npm run build`
Expected: 모두 성공

- [ ] **Step 3: 커밋 (한 번)**

```bash
git add -A
git commit -m "feat: add per-board IP range block and verified-only posting"
```

커밋에는 spec과 이 plan 문서도 포함한다.

---

## 배포 메모 (구현 범위 밖)

- 배포 시 마이그레이션(`prisma migrate deploy`)이 적용되어야 한다. 세 칼럼 모두 기본값이 있어서 기존 동작은 바뀌지 않는다.
- 통피 대역 목록은 배포 후 관리자가 전역 설정에 직접 입력한다.
