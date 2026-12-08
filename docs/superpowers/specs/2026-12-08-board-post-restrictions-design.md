# 게시판 글쓰기 제한 확장 설계 (IP 대역 차단, 인증 계정 전용)

## 의도

이용자들이 통신사 IP(통피)로 쓰는 익명 글을 막아 달라고 요청했다. 게시판 단위로 켜고 끌 수 있어야 한다.

## 글쓰기 규칙

1. 쓰기 잠금(`writeLocked`)은 지금과 같다. `ADMIN` 또는 해당 게시판 어드민만 통과한다.
2. 로그인 + `VERIFIED`(또는 `ADMIN`)는 아래 차단을 모두 통과한다.
3. 그 밖의 사용자는 게시판에 켜진 차단 중 하나라도 걸리면 거부된다.
   - 해외 IP 차단 (기존)
   - IP 대역 차단 (신규)
   - 인증 계정만 글쓰기 (신규): 비로그인과 로그인했지만 `VERIFIED`가 없는 계정을 모두 막는다.

게시판 어드민(`{boardId}:ADMIN`)도 `VERIFIED`가 없으면 3번 차단에 걸린다. 해외 IP 차단의 기존 동작과 같다.

## 목표 / 비목표

- 목표: 전역 CIDR 목록 하나, 게시판별 on/off 두 개, IPv4·IPv6 지원.
- 비목표: 게시판별 대역 목록(나중에 확장), 통신사 자동 판별(ASN), 작성란 미리 숨기기, 수정·삭제 API에 대한 차단.
- 피해야 할 것: 대역 목록 오타로 엉뚱한 사용자가 막히는 일. 잘못된 줄은 저장 단계에서 거부한다.

## 방식

| | A. 설정 칼럼 (선택) | B. 별도 테이블 |
|---|---|---|
| 대역 저장 | `GlobalSettings` 텍스트 칼럼 | `IpRange` 테이블 (`boardId` null = 전역) |
| 관리 화면 | 전역 설정에 텍스트 상자 | 목록/추가/삭제 화면과 API |
| 게시판별 확장 | `Board`에 같은 칼럼 추가 | 행에 `boardId` 지정 |

A를 골랐다. 나중에 게시판별 대역이 필요해도 칼럼 하나와 마이그레이션 한 번이면 되어 확장성 차이가 작고, 작업량이 적다.

## 설계

### 데이터

- `GlobalSettings.blockedIpRanges String @default("")`: 한 줄에 CIDR 하나. `#` 뒤는 주석, 빈 줄 허용. 단일 IP는 `/32`(IPv6는 `/128`)로 취급한다.
- `Board.blockIpRanges Boolean @default(false)`
- `Board.verifiedOnly Boolean @default(false)`

### 대역 처리 (`lib/ip-ranges.ts`)

- `parseIpRanges(text)`: 줄 단위로 파싱해 유효한 대역과 잘못된 줄 번호를 돌려준다.
- `isIpInRanges(ip, text)`: Node 내장 `net.BlockList`로 매칭한다. `::ffff:1.2.3.4` 형태는 IPv4로 바꿔서 검사한다. 파싱 결과는 텍스트가 같으면 재사용한다.
- 전역 설정 저장 스키마(Zod)에서 잘못된 줄이 있으면 거부한다.
- 나중에 게시판별 대역이 생기면 검사 함수에 텍스트를 하나 더 넘겨 합집합으로 본다.

### 검사 (`lib/api/write-restriction-check.ts`)

`checkWriteRestrictions(request, board)`가 기존 `checkForeignIpBlocked`를 대신한다.

1. 세 차단이 모두 꺼져 있으면 통과.
2. 세션이 있고 `roleService.isVerified`가 참이면 통과.
3. `blockForeignIp`가 켜져 있고 해외 IP면 `403 FOREIGN_IP_BLOCKED`.
4. `blockIpRanges`가 켜져 있고 IP가 전역 대역에 속하면 `403 IP_RANGE_BLOCKED`.
5. `verifiedOnly`가 켜져 있으면 `403 VERIFIED_ONLY`.

`getClientIp`는 지금 위치에 둔다. 스레드 생성과 응답 생성 API가 이 함수를 호출하고, 이어서 `checkWriteLocked`를 호출한다.

### 화면

- 게시판 관리(`app/admin/boards`): 체크박스 두 개 추가.
- 전역 설정: 차단 대역 텍스트 상자와 형식 안내. 잘못된 줄이 있으면 저장 실패 문구에 줄 번호를 보여준다.
- 글쓰기 폼(`ResponseFormSection`, 스레드 생성): 새 에러 코드 두 개의 안내 문구. ko/en/ja 추가.

### 테스트

- `lib/ip-ranges`: IPv4/IPv6 매칭, 주석과 빈 줄, 잘못된 줄, IPv4-mapped 주소.
- `checkWriteRestrictions`: 차단별 on/off, VERIFIED 통과, 비로그인, 로그인 미인증, 검사 순서.
- 기존 `foreign-ip-check` 테스트는 새 함수 기준으로 옮긴다.

## 구현자에게 맡기는 것

파일 내부 구조, 문구 표현, 파싱 캐시 방식, 마이그레이션 이름. CHANGELOG의 Unreleased 갱신과 CLAUDE.md의 Board System·Foreign IP Blocking 설명 갱신도 포함한다.
