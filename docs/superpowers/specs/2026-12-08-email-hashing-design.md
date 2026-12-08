# 이메일 해시화 설계

## 의도

DB가 유출되어도 이용자 이메일이 나오지 않게 한다. 현재 개인정보라 할 만한 것은 Google 로그인으로 받은 이메일뿐이고, 이것을 DB에 원문으로 두지 않는다.

지켜야 할 조건은 둘이다.

1. 이용자를 서로 구분할 수 있어야 한다 (차단, 롤 부여).
2. 같은 이메일은 언제 해시해도 같은 값이 나와야 한다.

## 현재 상태

이메일 원문이 세 군데에 들어간다.

- `User.email`
- `User.name`: `lib/auth.ts`의 `profile()`이 `name: profile.email`로 넣는다.
- `Account.id_token`: Google이 준 JWT이고 안에 이메일이 평문으로 있다.

`Account.access_token`, `refresh_token`도 저장되지만 앱은 읽지 않는다. 로그인은 `Account(provider, providerAccountId)`로 사용자를 찾으므로 이메일 없이 동작한다. 세션은 JWT 방식이라 `Session`, `VerificationToken` 테이블은 쓰이지 않는다.

이메일을 읽는 곳은 어드민 사용자 목록(표시, 부분 일치 검색), 어드민 응답 관리(작성자 배지, 이메일 부분 일치 검색), 로그인 페이지 제목, `lib/api/auth.ts`의 세션 사용자 객체다.

## 목표 / 비목표

- 목표
  - DB에 이메일 원문과 Google 토큰을 담을 칼럼이 없다.
  - 어드민이 전체 이메일 주소를 입력하면 그 계정을 찾을 수 있다.
  - 기존 계정은 사용자 ID, 롤, 작성 글, 알림 등록을 그대로 유지하고 재로그인 없이 넘어간다.
  - 로그인 쿠키(JWT)에도 이메일이나 해시가 들어가지 않는다.
- 비목표
  - `Account.providerAccountId`(Google 계정 ID) 해시화.
  - 탈퇴 후 재가입자를 막는 차단 기능.
  - `Session`, `VerificationToken` 테이블 정리.
  - 기존 DB 백업에 남은 원문 제거 (운영자가 보관 기간으로 처리).
  - 해시 키 교체 절차.
- 피해야 할 것
  - 키 없이 로그인이 진행되어 원문이나 키 없는 해시가 저장되는 일.
  - 변환 전에 칼럼이 삭제되어 기존 계정의 해시를 영영 만들 수 없게 되는 일.

## 방식

검토한 방식은 셋이다.

- A. 기존 `email` 칼럼에 해시를 넣는다. 고칠 곳이 가장 적지만 칼럼 이름과 내용이 어긋나고, 원문이 다시 들어가는 실수를 막을 장치가 없다.
- **B. `emailHash` 칼럼을 새로 만들고 `email` 등 원문 칼럼을 삭제한다. (채택)** DB에 이메일을 담을 자리가 없어진다. NextAuth 어댑터를 얇게 감싸야 하고 스키마 변경을 두 번에 나눠야 한다.
- C. 해시도 저장하지 않고 Google 계정 ID로만 구분한다. 가장 단순하지만 어드민이 이메일로 계정을 찾을 방법이 없어진다.

B를 고른 이유: 어드민의 이메일 검색을 유지하면서 원문 저장 가능성을 스키마 수준에서 없앤다.

## 해시

- `lib/auth/email-hash.ts`에 `hashEmail(email: string): string`을 둔다.
- 값: `HMAC-SHA256(EMAIL_HASH_SECRET, normalize(email))`의 소문자 hex 64자.
- `normalize`: 앞뒤 공백 제거 후 소문자화. Gmail의 점·`+` 변형은 손대지 않는다.
- `EMAIL_HASH_SECRET`은 전용 환경변수다. `NEXTAUTH_SECRET`과 공유하지 않는다 (그 키를 교체하면 해시가 전부 달라진다).
- `EMAIL_HASH_SECRET`이 비어 있으면 `hashEmail`은 예외를 던진다. 대체 키나 키 없는 해시로 넘어가지 않는다. 결과적으로 키가 없으면 신규 가입과 이메일 검색이 실패하고, 기존 계정의 로그인도 `profile()`에서 실패한다. 사이트 자체(익명 글쓰기 포함)는 계속 동작한다.
- 키가 없을 때 NextAuth는 `profile()`의 예외를 잡아 `logger.error("OAUTH_PARSE_PROFILE_ERROR", { error, OAuthProfile })`로 Google 프로필 원문(이메일 포함)을 로그에 남기고, 오류 표시 없이 로그인 페이지로 돌려보낸다. 그래서 `authOptions.logger`를 직접 지정해 오류 코드와 오류 메시지만 남기고 프로필 등 부가 데이터는 기록하지 않는다. 로그에는 `EMAIL_HASH_SECRET`이 설정되지 않았다는 메시지가 남는다. 로거를 지정하면 NextAuth의 비인증 `POST /api/auth/_log` 경로가 켜지므로, 오류 코드는 `[A-Za-z0-9_]` 64자 이내일 때만 그대로 찍고 메시지는 제어 문자를 지우고 500자로 자른다. (구현자 판단: 키가 없다고 사이트 전체를 내리지는 않는다.)

## 인증

- `profile()`에서 곧바로 해시한다. 반환값은 `{ id: profile.sub, email: hashEmail(profile.email) }`이고 `name`, `image`, `emailVerified`는 넘기지 않는다. 이후 단계는 원문을 보지 못한다.
- `PrismaAdapter(prisma)`를 감싼 어댑터를 `lib/auth/adapter.ts`에 둔다.
  - `createUser`: `emailHash`만 넣어 생성한다.
  - `getUserByEmail(value)`: `emailHash = value`로 조회한다 (값은 이미 해시).
  - `linkAccount`: `userId`, `type`, `provider`, `providerAccountId`만 저장하고 토큰과 부속 값은 버린다.
  - `updateUser`: `email`, `name`, `image`, `emailVerified`가 들어와도 저장하지 않는다. OAuth 흐름에서는 호출되지 않으므로 방어용이다.
  - 나머지 메서드는 그대로 위임한다.
- `jwt` 콜백에서 `token.email`, `token.name`, `token.picture`를 지운다. 쿠키에는 `id`만 남는다. 새 객체를 반환하지 말고 받은 `token`에서 직접 지운다 (NextAuth가 콜백 이전의 토큰으로 `session.user`를 만들기 때문). `session` 콜백에서도 `session.user`의 같은 필드를 지운다.
- 이미 발급된 쿠키는 배포 시점이 아니라 그 브라우저가 `/api/auth/session`을 다음에 호출할 때 다시 쓰이면서 정리된다.
- `lib/api/auth.ts`의 세션 사용자 객체에서 `email`, `name`, `image`를 뺀다.
- 어댑터 래퍼가 NextAuth 4에서 신규 가입, 재로그인, 탈퇴 후 재가입 모두 동작하는지는 구현 때 실제 Google 로그인으로 확인한다. 타입이 맞지 않는 부분은 캐스팅으로 처리한다.

## 스키마

두 번에 나눈다. 이유는 아래 "적용 순서"에 있다.

1단계 (추가만):

- `User.emailHash String? @unique` 추가.
- 기존 칼럼은 스키마에 남긴다. 앱 코드는 더 이상 읽지도 쓰지도 않고, 변환 스크립트만 읽는다.

2단계 (삭제):

- `User`: `email`, `name`, `image`, `emailVerified` 삭제.
- `Account`: `refresh_token`, `access_token`, `expires_at`, `token_type`, `scope`, `id_token`, `session_state` 삭제.
- 삭제 마이그레이션 SQL 맨 앞에 안전장치를 둔다. `email IS NOT NULL AND "emailHash" IS NULL`인 행이 하나라도 있으면 예외를 던져 중단하고, 메시지로 1단계 버전에서 변환 스크립트를 먼저 돌리라고 알린다. 빈 DB(신규 설치)는 그대로 통과한다.

마이그레이션 SQL은 직접 작성하고 `npx prisma generate`만 실행한다. `prisma migrate dev`와 `prisma db push`는 실행하지 않는다 (로컬 환경이 운영 DB를 가리킬 수 있다).

## 기존 데이터 변환

- `scripts/hash-emails.ts`, 1단계에 포함한다. `scripts/import.ts`처럼 `--env`로 환경 파일을 받는다. 운영 이미지는 standalone 빌드라 스크립트가 들어 있지 않으므로 소스 체크아웃에서 실행한다.
- 스크립트의 키와 운영 앱의 키가 다르면(오타, 따옴표, 줄바꿈) 스크립트는 성공한 것처럼 끝나지만 앱이 그 해시를 다시 만들 수 없다. 원문까지 지운 뒤라면 복구할 방법이 없다. 그래서 두 단계로 나눈다. (구현자 판단)
  - 기본 실행 (해시 쓰기): `email`이 있고 `emailHash`가 없는 행마다 `emailHash = hashEmail(email)`을 쓴다. 원문은 건드리지 않는다. `--force`를 주면 `email`이 남아 있는 모든 행의 해시를 다시 계산해 덮어쓴다 (키가 틀렸을 때 다시 하기 위함).
  - 운영자가 배포된 앱의 어드민 사용자 목록에서 기존 계정의 이메일로 검색해 찾아지는지 확인한다.
  - `--wipe` (원문 지우기): `emailHash`가 있는 행의 `email`, `name`, `image`, `emailVerified`를 비우고 `Account`의 토큰 3종과 부속 값을 전부 비운다. `emailHash`가 없는데 `email`이 있는 행이 남아 있으면 아무것도 지우지 않고 끝낸다.
- 해시 쓰기 전에 정규화 후 같은 값이 되는 이메일이 둘 이상 있는지 검사하고, 있으면 아무것도 바꾸지 않고 해당 사용자 ID를 출력하며 끝낸다.
- `--dry-run`은 바뀔 행 수만 출력한다.
- 여러 번 돌려도 결과가 같다.

구현과 검토 과정에서 추가된 안전장치 (구현자 판단):

- 인자는 `--env <file>`, `--wipe`, `--force`, `--dry-run`, `--yes`만 받는다. 모르는 인자나 중복 인자는 거부한다 (`--dryrun` 같은 오타가 실제 실행으로 이어지지 않게).
- 실제 `--wipe`는 `--yes`가 있어야 실행된다. 없으면 대상 DB만 출력하고 아무것도 바꾸지 않은 채 끝낸다.
- 실행 전에 모드, 대상 DB(`host:port/database`, 계정과 비밀번호 제외), 값을 읽은 곳을 출력한다.
- `--env`를 주면 `EMAIL_HASH_SECRET`과 DB 주소(`DIRECT_URL` 또는 `DATABASE_URL`)를 그 파일에서만 읽는다. 파일에 없으면 멈춘다. 셸에 export된 값은 쓰지 않는다.
- 해시 쓰기는 500행씩 나눠 트랜잭션으로 쓴다 (Prisma 기본 트랜잭션 제한 5초 때문). 중간에 실패하면 다시 실행하면 되고, 이미 해시된 행은 건너뛴다.
- 이메일이 빈 문자열인 행, 또는 계산한 해시를 이미 다른 계정이 가진 경우(배포와 변환 사이에 같은 주소의 다른 Google 계정이 가입한 경우)도 아무것도 쓰지 않고 해당 사용자 ID를 출력하며 끝낸다.
- 끝나면 처리한 행 수와 남은 원문 행 수를 출력한다.
- 2단계에서 이 스크립트를 삭제한다 (읽을 칼럼이 없어진다).

## 어드민 화면

- 사용자 목록 (`/admin/users`)
  - 이름·이메일·아바타 대신 사용자 ID를 보여 준다.
  - 검색: 입력에 `@`가 있으면 해시해서 `emailHash` 완전 일치, 없으면 사용자 ID 완전 일치.
  - 검색창 안내 문구를 "전체 이메일 주소 또는 사용자 ID"로 바꾼다 (ko/en/ja).
- 응답 관리 (`/admin/boards/[boardId]/responses`)
  - 작성자 배지는 사용자 ID를 보여 준다. 배지를 누르면 그 사용자 ID로 검색한다.
  - 검색 종류 `email`은 유지하되 입력을 해시해 `emailHash` 완전 일치로 찾는다.
  - 검색 종류에 `userId`(완전 일치)를 추가한다. 배지 클릭이 이것을 쓴다.
- `lib/repositories/prisma/response.ts`의 원시 SQL이 `u.name`, `u.email`을 직접 조회한다. 릴리스 1에서 이 조회를 없애고 `u.id`와 `u."emailHash"` 조건으로 바꾼다.
- 해시 계산은 서버에서만 한다. 클라이언트로 키나 해시를 보내지 않는다.
- 로그인 페이지: 로그인 상태일 때 이름/이메일 대신 "로그인되어 있습니다" 류의 고정 문구를 보여 준다 (ko/en/ja).

## 적용 순서

마이그레이션은 컨테이너 시작 때 자동으로 돌지 않고 운영자가 `prisma migrate deploy`로 직접 적용한다. `migrate deploy`는 대기 중인 마이그레이션을 전부 적용하므로, 추가와 삭제가 한 릴리스에 같이 있으면 변환 전에 칼럼이 지워진다. 그래서 릴리스를 둘로 나눈다.

릴리스 1 (PR 1: 추가, 앱 전환, 변환 스크립트)

1. `emailHash` 추가 마이그레이션 적용. 기존 앱은 새 칼럼을 모르므로 그대로 동작한다.
2. `EMAIL_HASH_SECRET` 설정. Swarm은 `deploy.sh`가 읽는 `.env`에 넣고, `stack deploy`가 환경변수 변경을 건너뛰므로 `docker service update --env-add`로도 넣는다. `.env`에 없으면 다음 배포 때 빈 값이 렌더링될 수 있다.
3. 새 앱 배포. 이때부터 신규 계정은 `emailHash`만 저장하고 앱은 옛 칼럼을 읽지 않는다. 롤링 배포 중 옛 컨테이너가 만든 계정은 원문으로 들어갈 수 있다.
4. 옛 컨테이너가 모두 내려간 뒤 변환 스크립트를 기본 모드로 실행 (해시 쓰기, 원문 유지).
5. 확인: 기존 계정으로 로그인되고, 어드민에서 기존 계정의 이메일 완전 일치 검색이 된다. 검색이 안 되면 키가 서로 다른 것이므로 키를 맞추고 `--force`로 다시 실행한다.
6. `--wipe --dry-run`으로 대상 DB를 확인한 뒤 `--wipe --yes` 실행. 이 시점에 운영 DB에서 원문이 사라진다. 스크립트가 남은 원문 0건을 출력해야 한다.

6번 전까지는 옛 앱으로 그대로 되돌릴 수 있다. 6번 뒤에도 옛 앱은 뜨지만 이메일은 비어 보인다.

릴리스 2 (PR 2: 삭제)

7. 삭제 마이그레이션 적용. 릴리스 1 앱은 이 칼럼들을 쓰지 않으므로 앱 배포 전에 적용해도 안전하다. 변환이 안 된 DB라면 안전장치가 막는다.
8. 릴리스 2 앱 배포 (스키마에서 칼럼 제거, 변환 스크립트 삭제).

두 릴리스는 서로 다른 버전 태그여야 한다. PR 2는 릴리스 1이 태그되고 운영 DB 변환(6번)이 끝난 뒤에 머지한다. main에 푸시되면 `latest` 이미지가 나가므로, 그 전에 머지하면 두 마이그레이션이 한 번에 적용될 수 있다. (구현자 판단)

릴리스 1을 건너뛰고 릴리스 2로 바로 올리는 운영자는 7번에서 안전장치에 걸린다. 이 경우 Prisma에 실패한 마이그레이션이 남으므로 `prisma migrate resolve --rolled-back`으로 풀고 릴리스 1부터 진행해야 한다. CHANGELOG의 업그레이드 안내에 적는다.

## 테스트

- `hashEmail`: 같은 입력에 같은 출력, 대소문자·공백 정규화, 키가 다르면 출력이 다름, 키가 없으면 예외.
- 어댑터 래퍼: `createUser`가 `emailHash`만 쓰는지, `linkAccount`가 토큰을 버리는지, `getUserByEmail`이 `emailHash`로 찾는지, `updateUser`가 원문 필드를 버리는지.
- 사용자 저장소 검색: `@` 유무에 따른 분기.
- 응답 검색: `email`은 해시 완전 일치, `userId`는 완전 일치.
- `jwt` 콜백이 `email`, `name`, `picture`를 지우는지.

## 문서

- `.env.example`, README 환경변수 표, `deploy/docker-compose.yml`과 `deploy/docker-compose.swarm.yml`의 `environment`에 `EMAIL_HASH_SECRET` 추가 (`openssl rand -base64 32`).
- CHANGELOG Unreleased: 변경 내용과 업그레이드 절차(위 적용 순서), 키를 잃으면 이메일 검색이 기존 계정과 맞지 않게 된다는 경고.
- CLAUDE.md의 Authentication 섹션 갱신.

## 구현자에게 맡기는 것

- 어댑터 래퍼의 타입 처리 방식.
- 어드민 사용자 목록에서 사용자 ID를 보여 주는 모양 (전체 표시, 복사 버튼 여부).
- 변환 스크립트의 배치 크기와 출력 형식.
- 삭제 마이그레이션 안전장치의 SQL 형태 (`DO $$ ... RAISE EXCEPTION` 등).
