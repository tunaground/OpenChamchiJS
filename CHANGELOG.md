# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Pull requests from this repository that change `ws-server/` now build the WebSocket server image too, tagged `pr-<number>` and the commit sha, like the web image. The ws image's `latest` tag is now set only from `main` (it used to be set by every build of that workflow, including manual runs on other branches)
- The Swarm `ws` service is updated stop-first instead of start-first. Its channels live in memory, so while two instances ran side by side during an update, responses published to one never reached clients connected to the other. Chat reconnects within a few seconds and fetches what it missed. A running stack may need `docker service update --update-order stop-first --rollback-order stop-first chamchi_ws` once

### Fixed

- Hiding, restoring or unbanning many responses at once in a thread's response management no longer stalls the whole site. The selection used to go out as one request per response, each making the server check the thread password again; with a thousand responses selected the server was busy for minutes and other visitors got 504 errors. The selection now goes out as a single request (`PATCH .../responses`, `DELETE .../bans`) and the password is checked once
- A burst of requests carrying a thread password (scripted, or from a page opened before this update) can no longer freeze the site. Password checks now run one at a time with a pause after each so other requests get through, a correct password is remembered for five minutes, identical checks share one comparison, and when more than 10 are waiting the rest get a 429 ("The server is busy") with `Retry-After: 2` instead of piling up
- Response management says so when hiding, restoring, banning or unbanning fails, instead of doing nothing (a bulk action that failed used to look as if it had worked)
- Chat mode no longer leaves a response out in the middle (for example showing 794 right after 792). A response could go missing when the connection dropped for a moment, when two responses were written almost at once and arrived in the wrong order, in the instant between loading the page and subscribing, or when the realtime server missed a publish, and it stayed missing until the page was reloaded. The page now keeps track of how far it has checked with the server and fetches whatever the live channel did not deliver: after connecting and reconnecting, when a response arrives without the one before it, when you come back to the tab or the network returns, after you post, and once a minute
- In chat mode your own response shows even when the realtime server is unreachable
- The WebSocket connection keeps retrying after a failed attempt (3s, doubling up to 30s) instead of giving up when the network was still down at the first retry, and a page with chat mode and the user counter opens one connection instead of up to three
- Turning chat mode off no longer stops the thread's user counter
- Posting a response no longer waits indefinitely when the WebSocket server does not answer: the publish gives up after 3 seconds and is tried once more

## [0.6.0] - 2026-12-08

### Added

- Two more write restrictions a board can turn on, next to the foreign IP block: **Block IP ranges** refuses posts from the IP ranges listed in the site settings (for example mobile carrier ranges), and **Verified accounts only** refuses posts from anyone who is not logged in with a verified account. Logged-in verified accounts (and admins) pass both, as they already pass the foreign IP block; the write lock is unchanged
- Site settings have a **Blocked IP ranges** list: one IPv4 or IPv6 address or CIDR range per line, with `#` starting a comment. A line that cannot be read is refused on save, with its line number
- Choose the font for text and menus in Settings: three sans-serif fonts (Pretendard, IBM Plex Sans KR, Noto Sans KR), three serif fonts (Noto Serif KR, Nanum Myeongjo, Gowun Batang), two monospace fonts (Nanum Gothic Coding, D2Coding) or your device's own font. The choice is kept on the device and only the chosen font is downloaded. AA and dice/calc results keep their own fonts
- Drag an image onto the response or new-thread editor to attach it, replacing any image already attached. Only the first image of several is taken, and files that are not images or are over the board's size limit are turned away with a short note by the image button. Dropping a file elsewhere on the page no longer opens it in place of what you were writing
- Threads with alerts in the sidebar show an exclamation mark when someone else has responded since you last looked at them, even with alerts turned off for that thread or entirely. An arriving alert marks the thread right away; coming back to the site after a while refreshes the list

### Changed

- Email addresses are no longer stored. Each account keeps only a keyed hash (HMAC-SHA256 with the new `EMAIL_HASH_SECRET`) of its address, which is enough to recognise the account at login and to find it by exact address. Google's name, picture and OAuth tokens are not stored either, the login cookie and session carry only the user ID, and login errors in the server log no longer include the Google profile
- The admin user list and response management show user IDs instead of names and email addresses. Searching by email now needs the full address (an exact match), searching by name is gone, and response management has a new **User ID** search type
- Upgrading from 0.5.0 or earlier goes through an intermediate build, commit `c1884e7` (image `ghcr.io/tunaground/openchamchijs:c1884e7`), because this release also drops the old columns and no longer contains the conversion script. Check out that commit, run every command below from it, and do the steps in order:
  1. Apply the migration with `npx prisma migrate deploy`
  2. Generate a key with `openssl rand -hex 32` (hex has no `+`, `/` or `=`, which dotenv, compose `env_file`, systemd `EnvironmentFile` and the shell quote differently) and set `EMAIL_HASH_SECRET` on the web service only; the ws server does not need it
     - Docker Swarm: add it to the `.env` file next to `deploy.sh`, because `deploy.sh` renders `docker-compose.swarm.yml` from that file (`EMAIL_HASH_SECRET=${EMAIL_HASH_SECRET}`) and a missing entry would be rendered as an empty value, which makes every login fail without a visible error. Also run `docker service update --env-add EMAIL_HASH_SECRET=... chamchi_web`, because `docker stack deploy` does not reliably apply environment changes to a running service. After step 3, confirm with `docker service inspect chamchi_web` that `EMAIL_HASH_SECRET` is present and not empty
     - Docker Compose and the systemd container unit: add it to the `.env` file they read (`deploy/.env` for compose, `~/.config/openchamchijs/.env` for the unit) and recreate the container
  3. Deploy the `c1884e7` image
  4. Once every old container is down, run `npx tsx scripts/hash-emails.ts --env <file>` from the `c1884e7` checkout (the production image does not contain the script). The env file must hold `EMAIL_HASH_SECRET` and the database URL (`DIRECT_URL` or `DATABASE_URL`); with `--env`, the key and the database URL are taken only from that file (not from variables exported in the shell), and the script stops if the file lacks either. Before doing anything the script prints the mode, the target database (`host:port/database`) and where the values came from. Run it with `--dry-run` first and check that the printed database is the production one, then run it for real. If a run fails partway it is safe to run again; rows already hashed are skipped. It has to wait because, during a rolling deploy, an old container can still create an account with a plaintext email, and the script must run after that is no longer possible. It writes the hashes and keeps the plaintext for now. If it finds an account with a blank email, or two accounts whose addresses are the same after trimming and lowercasing, it stops without writing anything and prints the user IDs; fix those by hand and run it again. It also stops if an account created by the new app already holds the hash of a not yet converted account (the same address under two accounts) and prints the pair; remove one by hand. `--dry-run` only counts and writes nothing, and any argument the script does not know is refused
  5. Check before going on: search an account that existed before the upgrade (your own, for example) by its full email in the admin user list, and confirm existing accounts can still log in. Accounts created by the new app always match, so they prove nothing. Type the address as Google reports it: dots and `+tags` matter, case does not. The running app's `EMAIL_HASH_SECRET` is the reference; do not change it to match the script, or accounts created since the deploy would stop matching. If the check fails, fix the key in the script's env file (a typo, stray quotes or a trailing newline gives hashes the app cannot reproduce) and run the script again with `--force`, which re-hashes every row that still has an email. `--force` only works while the plaintext exists, so there is no re-hashing after step 6
  6. Run `npx tsx scripts/hash-emails.ts --env <file> --wipe --dry-run` first and check the printed database, then `npx tsx scripts/hash-emails.ts --env <file> --wipe --yes` to clear emails, names, pictures and OAuth tokens. This cannot be undone; `--wipe` refuses to run for real without `--yes`. Afterwards the script should report `Rows still holding plaintext email: 0`; it refuses to wipe while any row has an email but no hash
  7. Only now upgrade to this release: run its `npx prisma migrate deploy`, which drops the old columns (see Removed below), and deploy its image
  - Rollback: until step 6, 0.5.0 can be redeployed as is; after step 6 it still runs but shows blank emails; after step 7 neither 0.5.0 nor the intermediate build runs on the database
  - If `EMAIL_HASH_SECRET` is lost, existing accounts are no longer found by email search, so keep a copy
  - Existing database backups still contain the old plaintext. Browsers shed their old login cookie the next time they load the site
- Text and menus are set in Pretendard unless you have picked a font in Settings. IBM Plex Sans KR, the font until now, is still there to choose
- The sidebar no longer sits in a pane of its own; it lies right on the background (deep blue in light mode)
- The whole window scrolls instead of the inside of the content pane. The content pane is a sheet a little in from the window's edges, whose rounded top shows at the top of the page and rounded bottom at the end; its toolbar follows you down and sticks to the top of the window. On desktop the content pane's edge looks like glass: a lit rim and a soft, deeper shadow
- A response's header band has both top corners rounded

- The Swarm healthcheck for the web container asks a new `/api/health` endpoint, which answers without the database, instead of rendering the home page, and waits longer before giving up (15s interval, 10s timeout, 5 tries, 30s start period). A slow database or a busy moment no longer gets a working container killed and restarted. Deploy the new compose file together with an image that has the endpoint: an older image answers 404 and is marked unhealthy

### Removed

- The old `User` columns `email`, `name`, `image` and `emailVerified`, and the `Account` token columns (`refresh_token`, `access_token`, `expires_at`, `token_type`, `scope`, `id_token`, `session_state`), are dropped from the database. The app no longer reads or writes them
- The conversion script `scripts/hash-emails.ts` is gone with them. It exists only in the intermediate build `c1884e7`; finish the conversion steps under Changed (through `--wipe --yes`) on that build before installing this release
- `npx prisma migrate deploy` stops with `Some accounts have an email but no emailHash` if any account still has an email that was never hashed, and changes nothing. If that happens, run `npx prisma migrate resolve --rolled-back 20261209120000_drop_user_email_and_account_tokens`, go back to the intermediate build `c1884e7`, finish the conversion steps, and then upgrade again
- Dropping the columns cannot be undone, and neither 0.5.0 nor the intermediate build runs on the database afterwards. Take a backup first if you want a way back

### Fixed

- AA keeps the same shape on phones as on desktop. Phones shrink the AA font, and the line height now shrinks by the same factor (it used to be a little taller in proportion); AA on phones is a touch smaller than before (11.25px on a 12px line, from 12px on 14px). This applies in responses, in the editors' AA mode and in the archive, whose AA now has the same size and line height as on the board (on desktop its lines were 18px tall, now 16px)
- Opening an archive board link with a page number (`?page=2`) no longer jumps back to the first page

### Security

- Next.js is upgraded from 16.4.3 to 16.4.6, which takes in the 16.4.5 security release (GHSA-mfr8-8qww-v76h, GHSA-vc7v-qv4w-wrv8, GHSA-vvgp-ww4w-46vf, GHSA-rhh4-g77r-r9qj, GHSA-pc58-hwjq-p385, GHSA-7qx7-33qx-rqx2, GHSA-f3mh-rxg3-f5g2). The cache advisories need `'use cache'` or Cache Components, which this project does not use; the upgrade also lets `npm run build` finish without stopping on a security error. Lint tooling (typescript-eslint) is updated for a minimatch advisory (GHSA-g3hv-75wg-m249)

## [0.5.0] - 2026-11-01

### Changed

- New look across the site: the sidebar and the content area float as panes on a quiet background, with IBM Plex Sans KR type and squarer corners
- The top bar is gone: theme, settings, alerts, admin and login sit at the bottom of the sidebar, and each page has its own toolbar (thread pages: reload, alerts, response management)
- Thread pages read as one continuous list with the response number in the left margin (click to copy the anchor, as before), using the full width with minimal side margins so AA and other wide posts have room (archive threads too)
- The reply form is one always-open editor box after the last response: options and name on top, the body, and image, shortcut hint and the post button below. The live preview shows at the end of the responses as the response it will become (next number, name with tripcode, time, attached image); in the full-screen mobile form it sits above the editor. On desktop the body grows with what you type, up to nearly the full pane, so long AA stays visible while you write; if you are at the bottom, the page follows it. On mobile the body has a fixed height and scrolls inside; a full-screen button next to the name opens the form over the whole screen (sized to the space above the keyboard, with the page hidden behind it), and closing it or posting returns to the inline form. Opening the keyboard on the inline form scrolls the whole form (post button included) into view
- Recent/all and previous/next sit above the responses as well as in the sidebar; scroll to top/bottom sit in the thread sidebar (and in the toolbar on mobile); active name/ID filters show above the responses on every screen size
- On mobile the thread sidebar no longer stays pinned as an icon strip; it opens as a drawer like on other pages, and the content uses the full width
- On mobile the thread search on board lists sits right above the thread list, below the notices and the custom HTML slot
- Board lists show threads as a table with the reply count and how long ago the last reply came; notices and settings use the same row style
- Every page except thread views shares one centered content width (board list, new thread, settings, notices, manual, archive, admin)
- Themes are light, grey and dark; grey is redone as a softer middle (no white or black) for readers who find light too bright and dark too dark. The theme button steps light → grey → dark, Settings adds a theme choice that can also follow the system (light/dark), and the saved mode applies before the page draws
- Light mode is tinted blue instead of near-white (background, panes, lines and text), and its sidebar is deep sea blue with light text
- Toasts appear at the top of the window
- The page title in the toolbar is in the accent color, and the toolbar ends with an accent line
- Each response starts with a tinted header band (name, ID, time; the first post's band uses the accent tint) with a line along its bottom edge that runs on under the response number, instead of a dividing line between responses, with more space between responses, in live and archive threads, and the load-more row under the first response is a row of solid buttons sharing the width evenly
- The sidebar toggle sits on the same spot whether the sidebar is open (at the start of the sidebar head, replacing the site mark) or closed (at the start of the toolbar), so clicking the same place opens and closes it
- The sidebar lists the threads you get alerts for (logged-in users)
- Thread pages have two refresh buttons: the one right of the name field in the reply form loads new responses in place, and the one at the top right reloads the whole page (asking first if the reply form has unsent text)
- The image select and remove buttons match the post button's height
- Manual covers web push notifications (shown only when the feature is enabled), the refresh and reload buttons and the thread sidebar alert toggle
- Docker images build arm64 on a native GitHub arm64 runner instead of QEMU emulation, reuse a per-arch layer cache, and every build job times out after 20 minutes (arm64 `npm ci` under emulation sometimes crashed and hung a build for up to 6 hours)

### Security

- Update dependencies to fix Dependabot alerts: Next.js 16.4.3 (image optimization RCE, middleware/proxy bypass, SSRF, cache poisoning, DoS), next-auth 4.24.15 and `@auth/core` 0.41.3 (forced under next-auth through a scoped `overrides`), zod 4.6.7, next-intl 4.14.9, mathjs 15.2.0, uuid 13.0.2, ws 8.22.1 in the WebSocket server, and transitive packages (sharp, handlebars, js-yaml, postcss, lodash, brace-expansion and others; hono and `@hono/node-server` are no longer installed now that `@prisma/dev` dropped them). Production dependencies now report 0 vulnerabilities in `npm audit`

### Fixed

- Service unit tests used outdated board/thread fixtures and repository mocks, which Next.js 16.4's build type check rejects
- On phones, scrolling up while the reply form had focus kept pulling the page back down to the form; the form is now lined up only when the keyboard opens
- Closing an anchor preview (or clicking its anchor again) closed every preview opened after it, even ones from other responses; now only that preview and the ones opened inside it close
- Thread pages no longer crash when the site is opened over plain HTTP on a local address (e.g. a phone on http://192.168.x.x): the anonymous ID and copy-to-clipboard fall back to methods that work outside HTTPS
- The home page no longer logs a hydration warning when its admin HTML contains ad scripts (e.g. AdSense)
- Japanese manual was missing the "Response Interaction" section texts

## [0.4.0] - 2026-10-25

### Added

- Thread web push notifications for logged-in users: watch a thread from the thread sidebar and get an OS notification for new replies even when the browser is closed or another tab/app is in front (desktop, Android, iOS Home Screen PWA)
- 🔔 dropdown in the top bar to review watched threads, toggle each one, toggle all at once (per-thread settings are kept) and remove them
- At most one push per user and thread per configurable interval, no push while the thread is on screen, and each notification shows the reply's author and a short excerpt (markup removed, spoilers hidden)
- Clicking a notification opens the thread in Safari and iOS home screen apps too (the page navigates itself when the browser cannot open a window, asking first if a reply is being written)
- Known macOS limit: Chrome plays no sound for web push notifications
- "Refresh" button in the reply form toolbar (and next to the ended-thread notice) on thread pages: loads replies after the last one on screen (handy in the installed PWA, which has no browser reload button)
- Admin settings for the per-user watch limit (default 0 = feature off and hidden), the per-thread push interval (default 60s), VAPID subject and VAPID key generation

### Changed

- PWA and home screen icons now show the logo on a white background with padding and rounded corners, instead of edge-to-edge artwork on transparency

### Removed

- Chat-mode in-tab browser notifications, replaced by web push

## [0.3.1] - 2026-10-22

### Security

- Pin web and ws-server Docker base images to `node:24.22.1-alpine` for the October 2026 Node.js security release (CVE-2026-111497 Brotli decoder RCE, TLS hostname verification bypasses CVE-2026-106069/-105483/-106072, HTTP keep-alive CVE-2026-105481, plus undici/OpenSSL/c-ares/CA certificate updates)

### Fixed

- Thread body (seq 0), the custom HTML slot and the load-more buttons no longer disappear in the all/recent views when a username/authorId focus filter is active
- Load more now respects the active focus filter and fetches the last N matching responses below the loaded range instead of a fixed seq window
- Recent view applied only the username filter when both username and authorId filters were present; it now matches either, like the other views

## [0.3.0] - 2026-09-27

### Added

- `[img IMAGE_URL CAPTION]` TOM tag for external images and video clips (mp4 etc. rendered as muted looping video) with optional caption; supports nested tags in the URL (e.g. `[img (https://a.com/x_[dice 1 3].png)]`) and falls back to a clickable URL link for broken media
- Dynamic robots.txt served from `GlobalSettings`, editable in admin settings (falls back to the previous static content)
- Bulk show and bulk unban buttons to thread manage modal
- AWS standalone deployment support
- S3 storage adapter with CloudFront/CDN and S3-compatible service support
- S3 storage settings UI in admin global settings
- Provider settings moved from env vars to `GlobalSettings` DB
- Custom HTML slots for board index and thread pages
- Google Analytics settings in admin panel
- Thread-level ban feature for blocking users by `authorId`
- Thread ban feature enabled for password-authenticated users
- IP/country display and IP search in admin responses page
- Legacy PHP URL redirects to archive pages
- Archive system for legacy threads
- Archive redirect for missing threads
- Archive data fetching moved to client-side to reduce serverless costs
- Global notice system (nullable `boardId`)
- Per-board write lock (`writeLocked`) to restrict posting
- Board `threadCount` calibration and counter cache fix on thread update
- `boardId` included in `authorId` generation for per-board anonymity
- Admin responses management page with click-to-search
- Username/authorId filtering for responses
- Response count made clickable to navigate to full thread view
- Real-time clock in response preview
- Tripcode support and preview username display
- AA mode styling and auto-resize for textareas
- Day-of-week added to date display across all pages
- Dynamic page titles via `generateMetadata`
- Site title and description settings in `GlobalSettings`
- Homepage content editing and custom sidebar links
- Homepage content rendered as HTML instead of TOM markup
- Custom links on manual and notice pages
- `PageLayout` on notice detail page
- Japanese locale, language settings UI, and various improvements
- Browser autocomplete enabled on username input fields
- NCR (numeric character references) decoded in text input
- Favicon and PWA manifest with file-based icon convention
- Next.js data caching with tag-based revalidation
- Security limits and permission caching improvements
- `--attachments-only` and `--thread-ids` options in import script

### Changed

- `[img]` renders inline (inline-block figure) so consecutive images sit side by side and wrap naturally
- DB-based RBAC replaced with code-defined roles (`ADMIN`, `VERIFIED`, `{boardId}:ADMIN`) stored on `User.roles`
- AA font changed to Saitamaar
- Shared Response components extracted (`ResponseCard`, `AnchorPreview`, `TomPreview`)
- Shared `ResponseCard` component reused; seq copy feature added
- Realtime provider configuration centralized
- Shared layout constants extracted into the theme system
- Queries optimized with window functions for pagination
- Storage upload folder path simplified
- User data storage from Google OAuth minimized
- Mobile `ResponseCard` header layout improved
- Response header layout simplified to two-line format
- Dice/calc expression color changed to red scheme
- AA block line-height adjusted from 1.8rem to 1.6rem

### Fixed

- Username/authorId focus (filter) now stays on the current view (all/recent/range) instead of always jumping to `/recent`, and the sidebar view-all/recent/prev/next links keep the active filter
- Stale `ThreadBan` cache removed so ban/unban take effect immediately
- `storageProvider` enum now includes `s3`; S3 fields added to settings validation schema
- `serverMaxWindowBits:10` removed to prevent chat mode character corruption
- `seq 0` excluded from anchor preview unless `>>0` is requested
- Hidden responses filtered in single and range mode
- TOM parser now handles deep nesting gracefully instead of crashing
- `seq 0` response shown in anchor preview for `>>0`
- `overflow-x` removed from `CustomHtml` container
- Ad content no longer overflows container on mobile
- Script tags now execute inside custom HTML for ad rendering
- `overflow:hidden` removed from `CustomHtmlContainer` to allow ad rendering
- `chatMode` removed from auto-scroll condition on new responses
- Dice/calc expressions now evaluate in response preview mode
- Pure integer validation enforced for dice attributes in preprocessor
- Malformed TOM nodes no longer destroy subsequent content parsing
- Input form font-size unified to match response content (1.5rem)
- Auto-scroll to bottom on page refresh suppressed when only chat mode is enabled
- Input lag resolved on trace page with many responses
- Missing mocks added for `userRepository` and cache in role service tests
- `toISOString` helper used for cached `Date` fields serialized as strings
- Missing `traceSidebar` filter translations added for Japanese locale
- Trace page users now included in board presence count
- Browser spellcheck disabled on text input fields
- Calc expression `vertical-align` changed from `super` to `text-top`
- Thread password header base64-encoded to support non-ASCII characters
- Manage modal network error message now includes error details
- Pinned notices on board index sorted ascending (oldest first)
- Admin thread pagination uses actual count when `includeDeleted` is true
- Scroll-to-bottom triggered on page entry and textarea resize in `alwaysBottom` mode
- Soft delete used for `ThreadBan` to avoid DB `DELETE` permission issue
- Admin users pagination not updating on page change
- Missing `goToBoard` translation key added on notice list page
- Anchor link to thread opens full view instead of Recent
- Previous button navigation corrected in Recent view
- `pg_trgm` extension added in migration; `DIRECT_URL` used for Prisma
- Fallback added for seq conflict when `responseCount` is out of sync
- Thread page title changed to `{boardName} - {threadTitle}`
- Original password hash preserved in import script
- Image overflow prevented on mobile devices
- Anchor preview toggle and replace behavior fixed
- `boardId` and `published` status validated in anchor preview
- Images displayed in anchor preview
- Loading flash removed when switching anchor previews
- `key` prop added to `flattenWithBreaks` Fragment
- `white-space: pre` used instead of `nowrap` in AA mode textarea
- Nested `[sub]` tags no longer stack vertically
- Current theme icon shown instead of next theme
- KST timezone used for AuthorID date calculation

### Performance

- Database indexes added for query optimization
- Counter cache added for `Thread.responseCount` and `Board.threadCount`
- `pg_trgm` GIN indexes added for thread search optimization
- `boardId` added to `Response` for faster board-level queries
- Admin responses optimized with cursor pagination and UI improvements
- Setup-check middleware removed (previously queried DB on every page request)
- Middleware matcher restricted to reduce unnecessary Edge Requests
- Caching added to high-traffic queries to reduce Fast Origin Transfer costs

### Security

- CSS color values in `[clr]` tag sanitized to prevent injection
- Prisma upgraded to 7.3.0 to fix high severity vulnerabilities

### Dependencies

- Next.js bumped from 16.0.7 to 16.1.1

### Removed

- Unused default Next.js SVG assets

### Documentation

- `CLAUDE.md` and `README.md` updated to reflect current architecture
- Response interaction section added to manual
- `NOTICE` file added for third-party license attributions
- `README` updated and `.env.example` added

## [0.2.0] - 2025-12-08

Initial tagged release. See git history for details.

## [0.1.2]

## [0.1.1]

## [0.1.0]

[Unreleased]: https://github.com/tunaground/OpenChamchiJS/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/tunaground/OpenChamchiJS/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/tunaground/OpenChamchiJS/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/tunaground/OpenChamchiJS/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/tunaground/OpenChamchiJS/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/tunaground/OpenChamchiJS/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/tunaground/OpenChamchiJS/releases/tag/v0.2.0
[0.1.2]: https://github.com/tunaground/OpenChamchiJS/releases/tag/v0.1.2
[0.1.1]: https://github.com/tunaground/OpenChamchiJS/releases/tag/v0.1.1
[0.1.0]: https://github.com/tunaground/OpenChamchiJS/releases/tag/v0.1.0
