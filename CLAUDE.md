# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Info

- **License**: MIT (open source)
- **Repository**: https://github.com/tunaground/OpenChamchiJS
- Next.js 16 익명 게시판 시스템 (App Router, React 19, TypeScript)

## Build & Development Commands

```bash
npm run dev      # Start development server (localhost:3000)
npm run build    # Build for production
npm run start    # Start production server
npm run lint     # Run ESLint
```

### Prisma Commands

```bash
npx prisma generate    # Generate Prisma Client after schema changes
npx prisma migrate dev # Create and apply migrations (development)
npx prisma db push     # Push schema changes without migration (prototyping)
npx prisma studio      # Open Prisma Studio GUI
```

## Architecture

### Key Directories
- `app/` - App Router pages and layouts
- `app/api/` - API routes
- `app/admin/` - Admin pages (requires `ADMIN` role, or a `{boardId}:ADMIN` role for board-scoped access)
- `app/index/[boardId]/` - Board index page (thread list)
- `app/trace/[boardId]/[threadId]/[[...range]]/` - Thread detail page (with optional range)
- `app/notice/[boardId]/` - Notice list/detail pages
- `app/archive/` - Archive pages (legacy thread static viewer)
- `app/settings/` - User preferences page
- `app/manual/` - Manual/documentation page
- `lib/services/` - Business logic (board, thread, response, role, notice, user, thread-ban, global-settings)
- `lib/auth/roles.ts` - Code-based role definitions (`ROLE`, `boardAdminRole`, `isBoardAdminRole`, `boardIdFromRole`)
- `lib/auth/email-hash.ts` - `hashEmail` (HMAC-SHA256 with `EMAIL_HASH_SECRET`, server-only); `adapter.ts` - NextAuth adapter that stores only the email hash; `logger.ts` - NextAuth logger that never prints the OAuth profile
- `lib/repositories/` - Data access layer (Prisma implementations, interfaces)
- `lib/schemas/` - Zod validation schemas with input sanitization
- `lib/api/` - API utilities (auth, csrf, write-restriction-check, write-lock-check, foreign-ip-check (`getClientIp`), error-handler)
- `lib/tom/` - TOM (Tunaground Object Markup) parser/renderer
- `lib/theme/` - Theme definitions (light, dark) and global styles
- `lib/store/` - Zustand stores (theme, font, sidebar, responseOptions, threadResponseOptions)
- `lib/hooks/` - Client hooks (useChatMode, usePresence, useResponseOptions)
- `lib/i18n/messages/` - Translation files (ko.json, en.json, ja.json)
- `lib/storage/` - File upload with Ports/Adapters pattern (Supabase, S3 adapters)
- `lib/realtime/` - Realtime messaging with Ports/Adapters pattern (WS, Ably adapters)
- `lib/push/` - Web push (feature flag, notifier, web-push sender, server messages, browser client)
- `lib/utils/` - Utilities (anon-id, date-formatter, format-bytes, shortcuts, tripcode)
- `lib/types/` - Type definitions (pagination, response-range)
- `lib/cache.ts` - Tag-based cache invalidation (unstable_cache wrapper)
- `lib/ip.ts` - GeoIP detection (MaxMind GeoLite2)
- `lib/ip-ranges.ts` - Blocked IP range list parsing/matching (IPv4/IPv6 CIDR, `net.BlockList`)
- `components/layout/` - PageLayout, Toolbar, Sidebar, buttons
- `components/thread/` - Thread page chrome (opener, view/filter bars, toolbar actions, composer dock)
- `components/sidebar/` - AdminSidebar, AdminBoardSidebar, BoardListSidebar, TraceSidebar
- `components/response/` - ResponseCard, ResponseFormSection, ImageUpload, AnchorPreview
- `ws-server/` - Standalone WebSocket server (Node.js, separate Docker image)
- `deploy/` - Docker Compose, Swarm config, deploy/setup scripts
- `__tests__/` - Jest unit tests (mirrors lib/ structure)
- `docs/IMPROVEMENTS.md` - 개선 예정 노트. 작업 중 범위 밖의 문제를 발견하면 여기에 추가하고, 고치면 완료 항목으로 옮김 (쓰는 법은 파일 상단). 고치기 전의 보안 문제는 공개 저장소이므로 적지 않음
- `proxy.ts` - Next.js 16 middleware (`/dashboard` auth redirect only; `/admin` gating lives in `app/admin/layout.tsx`)

### Conventions
- **Server Components by default** - Add `'use client'` directive only when needed
- **Hexagonal Architecture** - External integrations (storage, realtime) use Ports/Adapters pattern (`lib/*/ports/` for interfaces, `lib/*/adapters/` for implementations)
- **Path alias** - Use `@/*` for imports from root directory
- **Image optimization** - Use `next/image` component with `priority` for above-the-fold images
- **Prisma Client** - Import from `@/lib/prisma` (singleton pattern with PrismaPg adapter for Prisma 7)
- **Auth config** - Import `authOptions` from `@/lib/auth`
- **Role check** - Use `roleService.isAdmin(userId)` / `roleService.canManageBoard(userId, boardId)` from `@/lib/services/role`
- **Thread password check** - Never call `bcrypt.compare` directly: it runs on the main thread and a burst of them freezes the site. Use `passwordGate.verify()` from `@/lib/auth/password-gate` (one at a time with an equal rest after each, success cached 5 min, in-flight dedupe, 429 past 10 waiting), or `requireThreadPassword()` from `@/lib/api/thread-password` for the `X-Thread-Password` header
- **CSRF protection** - State-changing API endpoints use `validateOrigin()` from `@/lib/api/csrf`
- **Error handling** - Services throw `ServiceError` with typed codes, API routes use `handleServiceError()` to map to HTTP status
- **Validation** - Use Zod schemas from `@/lib/schemas` for input validation with control character sanitization

### Authentication & Authorization
- NextAuth 4 with Google OAuth provider
- JWT session strategy with Prisma adapter
- 이메일은 저장하지 않고 `User.emailHash`(HMAC-SHA256, 키는 `EMAIL_HASH_SECRET`)로만 저장. 어댑터는 `lib/auth/adapter.ts`. 세션과 JWT에 담기는 사용자 정보는 `id`뿐이고, `Account`에는 OAuth 토큰을 저장하지 않음. 키를 잃거나 바꾸면 기존 계정이 이메일 검색에 잡히지 않음
- 어드민 사용자 목록과 응답 관리는 사용자 ID를 보여 주고, 이메일 검색은 전체 주소 완전 일치. 응답 관리에는 사용자 ID 검색 유형이 있음
- 코드 기반 롤 (`lib/auth/roles.ts`), `User.roles` 칼럼에 문자열 배열로 저장
- `ADMIN` - 시스템 어드민, 전체 권한
- `VERIFIED` - 인증 계정, 해외 IP 차단 면역
- `{boardId}:ADMIN` - 게시판 어드민. 해당 게시판의 스레드/응답/공지 관리, 카운터 교정, 게시판 설정 수정. 게시판 생성/삭제는 불가 (ADMIN 전용)
- 롤 부여는 ADMIN 전용 (`/admin/users`)
- First-time setup at `/setup` creates initial admin
- Protected routes (`/dashboard`) redirect to `/login?callbackUrl=...` if not authenticated
- Login page shows logout button when already authenticated

### Internationalization (i18n)
- **next-intl** with browser language detection (no URL prefix)
- Supported locales: `ko` (default), `en`, `ja` (defined in `lib/i18n/routing.ts`)
- Locale detected from: cookie (`NEXT_LOCALE`) → `Accept-Language` header → default
- Server: `import { getTranslations } from 'next-intl/server'`
- Client: `import { useTranslations } from 'next-intl'`

### Styling & Theming
- **styled-components** - Primary styling method for Client Components (requires `'use client'`)
- Three modes: light, grey, dark (`lib/theme/themes.ts`; grey = mid tones, no white/black). Preference `system | light | grey | dark` in `lib/store/theme.ts` (system resolves to light/dark); `useResolvedThemeMode()` gives the shown mode
- Surface tokens (`pane`, `paneRaised`, `paneSunken`, `line`, `lineStrong`, `hover`, `accentSoft`, `scrim`, and legacy `surface*`/`background`) are CSS variables declared in `ThemeProvider`'s GlobalStyle, keyed by `html[data-mode]`. `app/layout.tsx` sets `data-mode` before paint. Text/button tokens stay hex because some code appends hex alpha (`theme.textSecondary + "60"`)
- Radii: `radiusPane` 10px, `radiusControl` 6px, `radiusChip` 4px. Shared icon button style: `components/layout/iconButton.ts`
- Light mode tints surfaces blue; its canvas is a solid deep blue, dark enough for light text, so the sidebar on it needs light-on-dark: `[data-pane="sidebar"]` overrides the surface variables (light only) and `components/layout/Sidebar` wraps it in `sidebarThemes[mode]`. Pages outside `PageLayout` (login, setup, 404) put their content on a pane
- `ThemeToggleButton` (sidebar footer) steps light → grey → dark; Settings offers System/Light/Grey/Dark
- Fonts: the UI/body font is the user's pick (Settings) from `lib/theme/fonts.ts` — gothic/serif/mono/system, default Pretendard (IBM Plex Sans KR until then) — kept in `lib/store/font.ts` (localStorage). `theme.fontSans` is `var(--font-sans)`, keyed by `html[data-font]`; a script in `app/layout.tsx` (`fontBootScript`) sets it before paint and loads only that font's stylesheet, and `applyFont` does the same on a live page. AA size and line height live in `lib/theme/aa.ts`: mobile shrinks the font and derives its line height from the desktop ratio, so use those constants instead of new rem values. Fixed fonts: AAFont (HeadKasen + Nanum Gothic Coding) for AA, Google Sans Code for dice/calc
- Responsive breakpoint: `props.theme.breakpoint` (768px)
- Content max width: `props.theme.contentMaxWidth` (96rem) via `components/layout/PageContainer` (centered) for every page except thread views, which use the full width

### Board System
- **Board** - 게시판 설정 (threadsPerPage, responsesPerPage, blockForeignIp, blockIpRanges, verifiedOnly, writeLocked, uploadMaxSize, uploadMimeTypes, showUserCount 등)
- **Thread** - 글타래, `password`는 Response 삭제용 (bcryptjs로 해시 저장), `top` 플래그로 상단 고정
- **Response** - 스레드 응답, `seq` 0번이 스레드 본문 (작성자), `attachment`로 이미지 첨부
- **Notice** - 공지사항, `boardId`가 null이면 전역 공지, pinned 지원
- **ThreadBan** - 스레드별 작성자 차단 (authorId 기반)
- `authorId` - SHA256(IP:boardId:date) 기반 익명 식별자 (같은 사람 구분용, 서버 생성)
- `anonId` - 클라이언트 생성 UUID (localStorage), realtime에서 자기 글 식별용
- `userId` - 로그인 사용자만 저장 (optional)
- `Thread.updatedAt` - 새 Response 추가 시 수동 갱신 (범프)
- `blockForeignIp` - 외국 IP 차단, `VERIFIED` 롤이면 허용
- `blockIpRanges` - 전역 차단 대역(`GlobalSettings.blockedIpRanges`)에 속한 IP 차단, `VERIFIED` 롤이면 허용
- `verifiedOnly` - 로그인 + `VERIFIED` 계정만 글쓰기 (비로그인, 미인증 로그인 계정 모두 차단)
- `writeLocked` - 쓰기 잠금, `ADMIN` 또는 해당 게시판 어드민이면 허용
- Tripcode 지원 - 사용자명에 `#` 포함 시 트립코드 생성

### API Endpoints

#### Auth & Settings
- `GET/POST /api/auth/[...nextauth]` - NextAuth 핸들러
- `GET/PUT /api/settings` - 전역 설정 조회/수정
- `GET /api/realtime/token` - Realtime 토큰 발급
- `GET /api/health` - 컨테이너 헬스체크용 liveness (DB 미사용, Swarm `web` 헬스체크가 호출)

#### Boards
- `GET/POST /api/boards` - 보드 목록/생성
- `GET/PUT/PATCH /api/boards/[boardId]` - 보드 상세/수정/설정
- `POST /api/boards/[boardId]/fix-count` - 스레드 수 보정 (admin)

#### Threads
- `GET/POST /api/boards/[boardId]/threads` - 스레드 목록/생성
- `GET/PUT/DELETE /api/boards/[boardId]/threads/[threadId]` - 스레드 상세/수정/삭제

#### Responses
- `GET/POST .../threads/[threadId]/responses` - 응답 목록/생성 (FormData 지원, 파일 업로드)
- `PATCH .../threads/[threadId]/responses` - 응답 일괄 숨김/복구 (`{ ids, visible, password? }`, 권한 또는 비밀번호를 1회만 검증). 여러 건은 단건 PUT 반복 대신 이걸 사용: 비밀번호 검증(`bcryptjs`)은 메인 스레드에서 돌아 건수만큼 반복하면 서버가 멈춤
- `GET/PUT/DELETE .../responses/[responseId]` - 응답 상세/수정/삭제

#### Thread Bans
- `GET/POST/DELETE .../threads/[threadId]/bans` - 차단 목록/일괄 생성/일괄 해제 (`{ banIds }`)
- `DELETE .../threads/[threadId]/bans/[banId]` - 차단 해제

#### Notices
- `GET/POST /api/boards/[boardId]/notices` - 보드 공지 목록/생성
- `GET/PUT/DELETE .../notices/[noticeId]` - 보드 공지 상세/수정/삭제
- `GET/POST /api/notices` - 전역 공지 목록/생성
- `GET/PUT/DELETE /api/notices/[noticeId]` - 전역 공지 상세/수정/삭제

#### Users & Roles
- `GET /api/users` - 사용자 목록 (검색, 페이지네이션)
- `DELETE /api/users/me` - 내 계정 삭제
- `GET/DELETE /api/users/[userId]` - 사용자 상세/삭제
- `PATCH /api/users/[userId]/roles` - 롤 일괄 저장 (ADMIN)

#### Admin
- `GET /api/admin/boards/[boardId]/responses` - 응답 검색 (admin)
- `POST /api/admin/cache` - 캐시 무효화 (requires `ADMIN` role)
- `POST /api/admin/push/vapid` - VAPID 키 생성/재생성 (ADMIN, 기존 기기 구독 전부 삭제)

#### Web Push
- `GET/POST /api/push/watches` - 내 스레드 알림 목록/등록
- `PATCH/DELETE /api/push/watches/[watchId]` - 개별 on/off / 제거
- `DELETE /api/push/threads/[threadId]` - 스레드 기준 등록 해제
- `PATCH /api/push/settings` - 전체 on/off (`User.pushEnabled`)
- `POST/DELETE /api/push/subscriptions` - 이 기기 구독 등록/해제
- `POST /api/push/viewing/[threadId]` - 보는 중 하트비트 (항상 204)

### Authorization Rules
| 대상 | 수정 | 삭제 |
|------|------|------|
| Thread | 권한만 | 권한만 |
| Response | 권한만 | 권한 또는 비밀번호 |

### Write Restrictions
- 스레드 생성과 응답 생성 API가 `checkWriteRestrictions` (`lib/api/write-restriction-check.ts`) → `checkWriteLocked` 순으로 검사
- 로그인 + `VERIFIED`(또는 `ADMIN`)는 아래 세 차단을 모두 통과. 게시판 어드민 롤은 통과 조건이 아님
- 그 외에는 게시판에 켜진 차단을 해외 IP(`FOREIGN_IP_BLOCKED`) → IP 대역(`IP_RANGE_BLOCKED`) → 인증 전용(`VERIFIED_ONLY`) 순으로 검사해 처음 걸린 것으로 403
- `GlobalSettings.blockedIpRanges`: 한 줄에 IP 또는 CIDR 하나, `#` 뒤는 주석. 잘못된 줄은 저장 시 `INVALID_IP_RANGES:<줄 번호>`로 거부 (`updateSettingsSchema`). 목록이 비었거나 IP를 읽을 수 없으면 차단하지 않음
- `lib/schemas`는 `lib/ip-ranges`(`node:net`)를 import하므로 클라이언트 컴포넌트에서 import하지 말 것

### Foreign IP Blocking
- `blockForeignIp` 보드 설정 활성화 시 외국 IP 차단
- `GlobalSettings.countryCode` (ISO 3166-1 alpha-2) 기준으로 판단
- `VERIFIED` 롤이 있으면 차단 우회
- GeoLite2-Country.mmdb 파일로 IP 국가 조회 (`lib/ip.ts`)

#### GeoIP Setup (Optional)
외국 IP 차단 기능을 사용하려면 MaxMind GeoLite2 데이터베이스가 필요합니다:

1. MaxMind 무료 계정 생성: https://www.maxmind.com/en/geolite2/signup
2. 라이센스 키 발급
3. 환경 변수 설정: `MAXMIND_LICENSE_KEY=your_license_key`
4. 빌드 시 자동으로 mmdb 파일 다운로드됨 (`scripts/download-mmdb.mjs`)

라이센스 키 없이 빌드해도 정상 작동하며, IP 차단 기능만 비활성화됩니다.

### TOM (Tunaground Object Markup)
- Custom markup language for response content (`lib/tom/`)
- Data flow: User Input → Preparse → Preprocess → DB Store → Parse → Prerender → Render to React
- `preparser.ts` - 사용자 입력 처리 (write-time)
- `preprocessor.ts` - DB 저장 전 처리 (dice/calc)
- `parser.ts` - DB 데이터 파싱 (read-time)
- `prerenderer.ts` - 렌더링 전 처리 (dice roll 결과, calc 평가)
- `renderer.tsx` - AST를 React 컴포넌트로 변환
- Tags: `>>N` (anchor), `[dice min max]`, `[calc]expr[/calc]`, `[clr color]text[/clr]`, `[spo]spoiler[/spo]`, `[aa]ascii art[/aa]`, `[youtube]`, `[hr]` 등
- Input shortcuts: `.d10.` → `[dice 1 10]`, `.D10.` → `[dice 0 10]`

### Realtime (Chat Mode)
- Pluggable provider architecture (`lib/realtime/`)
- Implemented adapters: **WS** (자체 WebSocket 서버), **Ably**
- Stub adapters: Pusher, Socket.io (미구현)
- Provider 선택: `GlobalSettings.realtimeProvider` (DB) 또는 `REALTIME_PROVIDER` 환경변수
- 클라이언트 설정: `window.__RUNTIME_CONFIG__` (layout.tsx에서 주입)

#### WS Server (`ws-server/`)
- 별도 Node.js WebSocket 서버 (독립 Docker 이미지: `ghcr.io/tunaground/openchamchijs-ws-server`)
- HMAC-SHA256 토큰 인증
- 채널 기반 구독/브로드캐스트 (인메모리)
- Presence 추적 (clientId = SHA256(IP) 기반 중복 제거)
- HTTP endpoints: `POST /publish` (Bearer 인증), `GET /health`
- WebSocket: `/ws?token=...`
- 환경변수: `WS_PORT`, `WS_API_KEY`, `WS_TOKEN_SECRET`

#### 메시지 흐름
1. 클라이언트 → `POST /api/.../responses` (응답 생성)
2. Next.js API → DB 저장 → `POST ws-server/publish` (HTTP)
3. ws-server → WebSocket broadcast → 구독 중인 클라이언트들

#### 누락 복구 (채팅 모드)
- 실시간 채널은 "빨리 보여 주는" 용도일 뿐 누락·순서 역전이 있을 수 있음 (재연결, 발행 실패, 배포). 완전성은 `useChatMode`의 `sync`(범위 조회)가 보장
- `syncedSeq` = 서버에 확인을 마친 마지막 seq (`lib/utils/chat-sync.ts`). 화면의 최대 seq가 아님. seq는 스레드 행 잠금 안에서 매겨지므로 seq N이 보이면 그 아래는 전부 커밋된 상태 → 범위 조회 결과에 없는 seq는 숨김/삭제
- `sync` 시점: 구독 직후(구독 → 조회 순서), 재연결마다, 앞 번호 없이 라이브 응답 도착 시(300ms 대기 후), 탭 복귀/네트워크 복구, 글 작성 후, 60초 주기(탭이 보일 때)
- 응답은 id로 중복 제거, seq 순으로 병합 (`mergeResponses`). seq 비교로 라이브 응답을 버리지 말 것
- 구독자(`getSubscriber`)는 싱글턴이고 채팅/접속자 수 훅이 공유: 훅은 자기 구독만 해제하고 `disconnect()`를 부르지 않음. `onConnectionChange`는 여러 리스너를 받고 해제 함수를 반환. 재연결(3초 → 최대 30초)은 어댑터 책임
- `WsPublisher`: 타임아웃 3초, 네트워크 오류/5xx에 1회 재시도. ws 서비스는 채널이 인메모리라 `stop-first`로 배포 (인스턴스 2개 동시 실행 금지)

#### Hooks
- `useChatMode` - 채팅 모드 구독 + 누락 복구(`sync`)
- `usePresence` - 접속자 수 표시
- 새 응답 알림은 Web Push로 대체됨 (아래 Web Push 섹션)

### Web Push
- 로그인 사용자가 스레드를 알림 등록 (`ThreadWatch`), 기기별 구독은 `PushSubscription` (endpoint 전역 유니크, 하드 삭제)
- 기능 활성 조건: `GlobalSettings.pushWatchLimit > 0` + VAPID 공개키/비밀키/subject 설정 (`isPushFeatureEnabled`). 비활성이면 UI 자체가 없음
- 사용자당 등록 상한 `pushWatchLimit` (개별 off 포함), 가득 차면 거부
- 전체 on/off(`User.pushEnabled`)와 개별 on/off(`ThreadWatch.enabled`)는 독립
- 답글 생성 시 `after()`로 `pushNotifier.notifyThread` 실행: SQL 한 문장으로 쿨다운(사용자×스레드, `GlobalSettings.pushCooldownSeconds`, 기본 60초)·보는 중(하트비트 45초)·토글 필터 후 선점
- 보는 중 = 페이지가 보이고(`visible`) 창이 포커스를 가진 상태(`document.hasFocus()`). 화면에 띄워 두고 다른 앱을 쓰면 푸시 발송 (듀얼 모니터에서도 동일)
- 떠날 때(비콘) `lastViewingAt`은 비우지 않고 `now − 45초`로 기록 (`lib/push/viewing.ts`): 푸시는 바로 재개되고 `lastViewingAt + 45초`가 떠난 시각이 됨
- 사이드바 새 응답 표시(`hasNew`): 남이 쓴 최신 응답(삭제·숨김 제외)이 `lastViewingAt + 45초`보다 늦으면 표시, `null`이면 표시 안 함. 푸시·개별 on/off와 무관. 열린 페이지는 SW의 `push-received` 메시지로 즉시 표시(`useWatchedThreadsSync`), 돌아왔을 때 5분(전체 알림 off면 1분) 지났으면 목록 재조회, 그 스레드를 열면 지움
- 서비스 워커 `public/sw.js`. 알림 본문은 `작성자: 본문 발췌`(TOM 마크업 제거, 스포일러 가림, 100자, `lib/push/plain-text.ts`)
- 404/410/401/403 응답 구독은 삭제, 로그아웃 시 `signOutWithPush`로 이 기기 구독 해제
- 알림 태그는 서버가 `{PushSubscription.id}:r-{responseId}`로 생성해 답글마다 따로 쌓임 (같은 태그로 교체하면 macOS Chrome이 배너를 띄우지 않고 클릭도 끊김). SW `push` 핸들러는 await 없이 `showNotification`을 바로 호출해야 함 (Safari는 지연 시 미표시 처리 후 구독 해지 가능)
- macOS 한계: Chrome은 웹 푸시 알림 소리가 나지 않음. Safari는 `silent: false` 명시 시에만 소리 (알림 소리는 macOS "사운드 효과" 출력 장치로 재생). WebKit(Safari, iOS PWA)은 `clients.openWindow`가 `null`을 반환하므로, SW가 이동할 주소를 Cache Storage에 2분간 저장하고 열린 페이지에 `push-navigate` 메시지를 보냄. 페이지(`usePushNavigation`)가 직접 이동하고, 새로 켜진 앱은 시작 시 저장된 주소를 요청함 (작성 중인 `textarea[data-draft]`가 있으면 확인)

### Storage (File Upload)
- Pluggable provider architecture (`lib/storage/`)
- Implemented adapters: **Supabase** (`@supabase/supabase-js`), **S3** (`@aws-sdk/client-s3`, CloudFront/CDN 지원, S3 호환 서비스 지원)
- Stub adapters: Local (미구현)
- Board별 업로드 설정: `uploadMaxSize` (기본 5MB), `uploadMimeTypes` (기본 image/png,jpeg,gif,webp)
- Provider 선택: `GlobalSettings.storageProvider` (DB) 또는 `STORAGE_PROVIDER` 환경변수

### Page Layout Pattern
- `PageLayout`: sidebar with no pane of its own (fixed, right on the canvas) + content pane. The window scrolls on every screen size: the pane is a sheet a gap in from every edge (its rounded top shows at the top of the page, its bottom at the end), with a flat face and, on desktop, an edge that reads as glass (`paneGlassShadow` plus a `paneGlassRim` ring on `::before`), and the toolbar is `position: sticky` (transparent while it rides on the pane, solid with square corners once it reaches the top). Full-width bars in the pane leave out a `pane` background so the rim and rounded corners stay visible. The `footer` slot (thread composer) follows the content. The composer (`ResponseFormSection`) is always open; on mobile its body has a fixed height and a button opens it as a full-screen overlay sized by `visualViewport`. Use `lib/utils/page-scroll.ts` (`isPageNearBottom`, `scrollPageTo`, `onPageScroll`) instead of `window.scroll*`. Never put `overflow` on the pane or its ancestors (it stops the toolbar from sticking) and size them by `min-height` only: AdSense in custom HTML writes `height: auto !important` inline on every ancestor of an ad slot. Keep `body { overflow-x: clip }` — `hidden` makes body a scroll container and breaks the sticky toolbar
- Toolbar props: `title`, `parent` (crumb link), `subtitle`, `toolbarActions`, `userCount`
- Sidebar: site name (links home) / page sidebar content / watched threads (logged in) / footer with ThemeToggleButton, SettingsButton, PushBellButton, AdminButton, AuthButton
- Admin pages: `AdminSidebar` or `AdminBoardSidebar`
- Index pages: `BoardListSidebar` (exports `BoardsNav`, `CustomLinksNav`)
- Thread pages: `TraceSidebar` (recent/all, prev/next via `lib/utils/trace-range.ts`, scroll top/bottom; on mobile scroll top/bottom are also in the toolbar); the thread toolbar holds reload (whole page, confirms when the reply has unsent text), alert toggle and response management; the update button (new responses in place) sits right of the composer's name field; filters show above the responses
- Archive pages use `PageLayout` too (`ArchiveLayout`)

### Caching
- Tag-based cache invalidation via `lib/cache.ts`
- Tags: `board`, `boards`, `board-{id}`, `threads-{boardId}`, `thread-{id}`, `responses-{threadId}`, `notices`, `notices-{boardId}`, `notices-global`, `settings`, `roles-{userId}`
- Admin cache invalidation endpoint: `POST /api/admin/cache`

### Deployment
- **Docker Swarm** - `deploy/docker-compose.swarm.yml` (web + ws services, overlay network)
- **Docker Compose** - `deploy/docker-compose.yml` (simple deployment)
- **deploy.sh** - Stack: `chamchi`, commands: `init`, `deploy [service] [version]`, `rollback <service>`
- **setup.sh** - EC2 Amazon Linux 2023 초기 설정
- **GitHub Actions** - 공통 빌드 `build-image.yml`(재사용 워크플로: 아키텍처별 네이티브 러너 `ubuntu-latest`/`ubuntu-24.04-arm`로 digest 푸시 후 매니페스트 병합, QEMU 미사용, GHA 레이어 캐시, 잡 타임아웃 20분)을 호출. 자동 빌드: `docker-publish.yml` (web: main 푸시 → `main`/`latest`/sha, 같은 저장소 PR → `pr-<번호>`/sha), `docker-publish-ws.yml` (ws: `ws-server/**` 변경 시 web과 같은 태그 규칙, `latest`는 main에서만), `docker-release.yml` (version tags, `v*-rc.*` 프리릴리스 포함)
- Images: `ghcr.io/tunaground/openchamchijs`, `ghcr.io/tunaground/openchamchijs-ws-server` (amd64/arm64)
- Output: standalone (for Docker)

### Security Headers (next.config.ts)
- X-Frame-Options: DENY
- X-Content-Type-Options: nosniff
- Referrer-Policy: strict-origin-when-cross-origin
- X-XSS-Protection: 1; mode=block
- Permissions-Policy: camera(), microphone(), geolocation()

### Testing
```bash
npm test                           # Run all Jest unit tests
npm test -- --testPathPattern=tom  # Run tests matching pattern
npm run test:watch                 # Watch mode
npm run test:coverage              # With coverage report
```
