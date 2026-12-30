# Tomato - 개인화 집중 리추얼 웹앱

Tomato는 하루의 집중을 **계획하고, 실행하고, 기록으로 남기는 개인용 집중 관리 서비스**입니다. 단순한 포모도로 타이머가 아니라, 사용자가 오늘 집중할 일을 정하고, 실제 집중 시간을 측정하고, 완료 기록을 아카이브에서 돌아볼 수 있도록 만든 웹앱입니다.

현재 구현은 **Vanilla JavaScript + Vite + Supabase + Three.js + Document Picture-in-Picture** 기반입니다. 프론트엔드는 GitHub Pages에 정적 배포되고, 계정/데이터 동기화는 Supabase를 사용합니다.

```text
한 줄로 적기 (「보고서 초안 45분」)
→ 집중
→ 휴식하며 방금 한 일 한 줄 남기기
→ 기록에서 돌아보기
```

Live: https://deephoon.github.io/Tomato/

---

## 제품 개요

Tomato는 이런 사용자를 위한 제품입니다.

- 오늘 할 일을 집중 블록 단위로 나누고 싶은 사람
- 단순 체크리스트보다 "실제로 몇 분 집중했는지"를 보고 싶은 사람
- 집중 중에는 전체 앱보다 작은 플로팅 타이머만 보고 싶은 사람
- 하루가 끝난 뒤 완료 기록과 흐름을 다시 보고 싶은 사람

핵심 가치는 세 가지입니다.

- **계획**: 오늘 집중할 작업을 만들고 시간 슬롯에 배치합니다.
- **실행**: 집중 타이머를 시작하고, 일시정지/재개/완료를 기록합니다.
- **회고**: 실제 집중 시간과 완료 기록을 아카이브에서 확인합니다.

제품 톤은 일반 생산성 SaaS보다 조금 더 의식적인 느낌을 갖습니다. 다만 최근 UI 정리에서 사용자가 헷갈릴 수 있는 AI/폐기 계열 표현은 줄이고, `작업 나누기`, `삭제`처럼 바로 이해되는 단어를 사용합니다.

---

## 사용 흐름

### 1. 적고 바로 시작

첫 화면은 입력칸 하나입니다. 로그인하지 않아도 바로 쓸 수 있습니다.

- 「보고서 초안 45분」이라고 적고 Enter를 누르면 45분 집중을 시작합니다.
- 「내일 오전 10시 발표 자료 50분」처럼 날짜나 시각을 적으면 그날 할 일로 담습니다. 읽은 내용은 입력칸 아래에 바로 보여 줍니다.
- 비워 두고 시작하면 마지막에 하던 일을 이어서 합니다.
- 25, 45, 60, 90분을 누르거나 1~180분을 직접 적습니다. 마지막에 쓴 시간이 다음 기본값이 됩니다.
- 쉬는 시간은 집중 시간에 맞춰 정합니다. 45분 미만은 5분, 45분부터 10분, 90분부터 15분입니다.

### 2. 집중

시간과 오각형만 남습니다. 3초 동안 움직임이 없으면 단추도 숨고, 움직이거나 누르면 다시 나타납니다.

- Space로 멈추고 이어서 합니다. 탭 제목에도 남은 시간이 보입니다.
- 화면을 가려 두거나 다른 탭에 있어도 제때 끝납니다. 새로고침해도 이어집니다.
- 지원하는 브라우저에서는 집중하는 동안 화면이 꺼지지 않습니다.
- 「끝나면 알림 받기」를 누른 사람에게만 알림 권한을 묻습니다.
- 1분이 되지 않은 집중은 기록하지 않습니다.

### 3. 휴식과 메모

시간이 다 되면 바로 휴식으로 넘어가고, 방금 한 일을 한 줄로 남길 수 있습니다. 일찍 끝내거나 자리를 비운 사이 끝났으면 쉴지 마칠지 고릅니다. 일찍 끝낸 일은 실패로 적지 않고 목록에 그대로 둡니다.

### 4. 작은 창

Chrome과 Edge에서는 Document Picture-in-Picture로 다른 앱 위에 뜨는 작은 타이머를 열 수 있습니다. 남은 시간과 멈춤, 끝내기가 있습니다. 브라우저 규칙 때문에 단추를 눌러야만 열립니다.

### 5. 계획과 기록

- 계획: 달력에서 날을 고르고 한 줄로 담습니다. 끝내지 못한 일은 오늘 화면에서 한 번에 가져옵니다.
- 기록: 이번 주에 며칠, 몇 분 집중했는지 한 문장으로 보여 주고 14일 막대와 날짜별 목록이 이어집니다. 제목이나 메모로 찾을 수 있습니다.
- 연속 일수는 세지 않습니다. 하루 빠져도 0으로 돌아가지 않도록 돌아온 날의 수를 셉니다.

### 6. 로그인

로그인은 다른 기기에서도 보고 싶을 때 합니다. 로그인하면 이 기기에 남긴 할 일과 기록이 계정으로 옮겨집니다.

- 이메일 형식과 비밀번호 규칙을 앱에서 먼저 검증합니다.
- Supabase의 Confirm email 설정이 꺼져 있으면 앱이 로그인과 가입을 차단합니다.
- 가입한 뒤 자동으로 로그인하지 않고 확인 메일을 안내합니다. 확인되지 않은 이메일로는 들어올 수 없습니다.
- 할 일에 적은 시각은 서버에 칸이 없어 이 기기에만 저장됩니다.

---

## 현재 구현된 주요 기능

### 인증

- Supabase Auth 이메일 로그인
- 이메일 확인 강제
- 회원가입 후 확인 메일 안내
- 미확인 이메일 세션 차단
- 사용자 프로필 upsert
- Supabase 설정 누락 시 인증 기능 차단

### 작업 관리

- 오늘 작업 생성
- 작업 수정
- 작업 삭제와 되돌리기
- 한 줄에서 제목 · 분 · 날짜 · 시각 읽기
- 작업 나누기 (제목과 시간으로 단계를 제안하는 규칙. 실제 LLM이 아님)
- 작업 상태 관리
- 날짜별 작업 조회
- 작업 순서 저장
- Supabase UUID 기반 작업 ID 정규화
- 원격 중복 작업 dedupe
- 삭제된 작업의 원격 row 정리

### 타이머

- 집중 시작
- 일시정지/재개
- 수동 완료
- 자동 완료
- 휴식 시작
- 휴식 건너뛰기
- 실제 경과 시간 기록
- 계획 시간과 실제 시간 분리
- `completionKey` 기반 중복 기록 방지
- 새로고침/재접속 세션 복원

### 아카이브

- 완료 기록 누적
- 실제 집중 시간 기반 통계
- 날짜별 그룹
- 검색
- 정렬
- 기록 창에서 다시 집중하기
- 회고 메모 저장

### 동기화

- Supabase 테이블 영속화
- Supabase Realtime 구독
- 실시간 연결이 없으면 5초마다, 있어도 30초마다 다시 불러오기
- BroadcastChannel 기반 같은 브라우저 탭/창 동기화
- 오프라인 명령 큐 기반 재시도 구조
- 바꾼 것을 먼저 localStorage 대기열에 적고, 서버에 저장된 것만 하나씩 지움
- 할 일은 이 기기에서 고치거나 지운 것만 보냄. 다른 기기에서 만든 할 일은 건드리지 않음
- 오프라인이거나 저장에 실패했을 때만 상태 표시
- 저장 실패 상태에서 클릭으로 pending write 재시도

### UI/UX

- 오늘 / 계획 / 기록 세 탭, 집중과 휴식은 한 화면
- 픽셀 글꼴 두 가지(Silkscreen, Galmuri)
- Three.js + GSAP 3D 배경
- 3D 도형은 폭 1100px 이상의 오늘 화면에만 두고 지연 로드
- 움직임 줄이기 설정을 따름
- 한국어/영어 i18n
- 모바일 우선 반응형 레이아웃

---

## 기술 스택

| 영역 | 기술 |
|---|---|
| Frontend | Vanilla JavaScript, ES Modules, Vite 8 |
| Visual | Three.js, GSAP, CSS animation |
| Auth / DB | Supabase Auth, PostgreSQL, RLS |
| Sync | Supabase Realtime, BroadcastChannel, polling fallback |
| Widget | Document Picture-in-Picture API |
| Test | Vitest, jsdom, Playwright |
| Deploy | GitHub Actions, GitHub Pages |

---

## 프로젝트 구조

```text
Tomato/
├─ index.html
├─ README.md
├─ vite.config.js
├─ playwright.config.js
├─ package.json
├─ e2e/
│  ├─ smoke.spec.js
│  └─ auth-flow.spec.js
├─ src/
│  ├─ main.js
│  ├─ state.js
│  ├─ timer.js
│  ├─ i18n.js
│  ├─ style.css
│  ├─ three-scene.js
│  ├─ repositories/
│  │  ├─ guest.store.js
│  │  ├─ task.repository.js
│  │  ├─ history.repository.js
│  │  ├─ session.repository.js
│  │  ├─ preference.repository.js
│  │  └─ command.repository.js
│  ├─ services/
│  │  ├─ archiveQuery.service.js
│  │  ├─ authValidation.service.js
│  │  ├─ command.service.js
│  │  ├─ exportImport.service.js
│  │  ├─ focusFlow.service.js
│  │  ├─ historyInsight.service.js
│  │  ├─ offlineQueue.service.js
│  │  ├─ quickInput.service.js
│  │  ├─ ritualStarter.service.js
│  │  ├─ sessionRecovery.service.js
│  │  ├─ subdivide.service.js
│  │  ├─ sync.service.js
│  │  ├─ taskIdentity.service.js
│  │  ├─ timer.service.js
│  │  ├─ timerVisualState.service.js
│  │  └─ widgetSync.service.js
│  ├─ supabase/
│  │  ├─ auth.service.js
│  │  └─ client.js
│  ├─ utils/
│  │  ├─ dateTime.js
│  │  ├─ id.js
│  │  ├─ runtime.js
│  │  └─ safeStorage.js
│  ├─ widget/
│  │  └─ pip.js
│  └─ tests/
├─ supabase/
│  └─ migrations/
│     └─ 001_init_tomato.sql
├─ docs/
│  └─ current-progress-assessment-2026-06-25.md
└─ .github/
   └─ workflows/
      ├─ e2e.yml
      └─ web-deploy.yml
```

---

## 아키텍처

Tomato의 계층은 다음 흐름을 따릅니다.

```text
사용자 입력
→ main.js / timer.js
→ state.js
→ services/*
→ repositories/*
→ Supabase
```

각 계층의 책임:

- `main.js`: DOM 렌더링, 이벤트 바인딩, 화면 전환
- `timer.js`: 집중/휴식 타이머 엔진과 완료 기록 생성
- `state.js`: 전역 상태, 저장, BroadcastChannel 동기화
- `services/*`: 순수 로직과 비즈니스 규칙
- `repositories/*`: Supabase 테이블 입출력
- `widget/pip.js`: Document PiP 위젯 창 생성과 업데이트

상태 동기화 흐름:

```text
appState 변경
→ saveTasks / saveSession / appendHistoryItem
→ 달라진 것만 대기열(localStorage)에 적음
→ Supabase 저장, 저장된 것은 대기열에서 지움
→ BroadcastChannel 전파
→ tomato:statechange 이벤트
→ 현재 화면과 위젯 갱신
```

---

## 데이터 모델

Supabase migration은 `supabase/migrations/001_init_tomato.sql`에 있습니다.

| 테이블 | 용도 |
|---|---|
| `profiles` | 사용자 프로필 |
| `focus_tasks` | 집중 작업 계획 |
| `current_sessions` | 현재 진행 중인 세션 |
| `focus_history` | 완료된 집중 기록 |
| `session_commands` | 교차 디바이스 명령 |
| `user_preferences` | 사용자 설정 |
| `device_clients` | 디바이스 등록 |

모든 주요 테이블은 Row Level Security를 켜고, 사용자가 본인 데이터만 접근하도록 정책을 둡니다.

---

## 개발 환경

### 요구 사항

- Node.js 20 이상 권장
- npm
- Supabase 프로젝트

### 설치

```bash
npm install
```

### 환경 변수

`.env` 또는 배포 환경에 아래 값을 설정합니다.

```bash
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
VITE_BASE_PATH=/Tomato/
```

GitHub Pages 프로젝트 사이트는 `/Tomato/`를 base path로 사용합니다. 커스텀 도메인 루트에 배포할 때는 `/`로 바꿉니다.

### 개발 서버

```bash
npm run dev
```

기본 Vite 개발 서버:

```text
http://localhost:5173/
```

### 테스트

```bash
npm test
```

현재 테스트는 Vitest/jsdom 기반입니다. 주요 서비스 로직, 저장소 어댑터, 인증 검증, 타이머, 작업 동기화, UI 표면 회귀를 검사합니다.

### E2E 테스트

```bash
npm run test:e2e
```

Playwright 기반 브라우저 스모크 테스트입니다.

- `e2e/smoke.spec.js`: 로그인 없이 시작 → 휴식 → 기록, 새로고침 복원, 멈춤, 삭제와 되돌리기, 언어, 오프라인, 휴대폰 폭 검사
- `e2e/auth-flow.spec.js`: 실제 로그인 뒤 집중 기록이 계정에 저장되고 다시 읽히는지 검사

로그인 E2E는 확인 완료된 Supabase 테스트 계정이 필요합니다. 환경 변수가 없으면 해당 tier는 자동으로 skip됩니다.

```bash
E2E_EMAIL=you@example.com E2E_PASSWORD='...' npm run test:e2e
```

### 빌드

```bash
npm run build
```

빌드 결과는 `dist/`에 생성됩니다.

### 빌드 결과 미리보기

```bash
npm run preview
```

---

## 배포

현재 배포 경로는 GitHub Pages입니다.

```text
main branch push
→ GitHub Actions
→ npm ci
→ npm test
→ npm run build
→ dist 배포
→ gh-pages branch
→ GitHub Pages
```

배포 워크플로:

```text
.github/workflows/web-deploy.yml
```

E2E 스모크 워크플로:

```text
.github/workflows/e2e.yml
```

필요한 GitHub Secrets:

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

Supabase Auth 설정:

```text
Site URL: https://deephoon.github.io/Tomato/
Redirect URL: https://deephoon.github.io/Tomato/**
Redirect URL: http://localhost:5173/**
Email provider: enabled
Confirm email: enabled
```

중요:

- Confirm email이 꺼져 있으면 앱은 로그인/회원가입을 차단합니다.
- GitHub Pages 배포는 정적 파일만 배포합니다.
- Supabase Edge Function은 별도 배포 대상입니다.

---

## 현재 검증 상태

최근 확인 기준:

```text
npm test
→ 24 test files passed
→ 130 tests passed

npm run test:e2e
→ 10 passed
→ 1 skipped (auth tier, E2E_EMAIL/E2E_PASSWORD 미설정)

npm run build
→ production build success
```

문구 사전의 두 언어 키가 같은지는 `src/tests/uiSurface.test.js`가 확인합니다.

빌드 산출물 예시:

```text
dist/index.html
dist/assets/index-*.css
dist/assets/index-*.js
dist/assets/three-scene-*.js
```

현재 남아 있는 빌드 경고는 `three-scene` 청크가 500 kB 이상이라는 것 하나입니다. 첫 화면을 그린 뒤에 따로 받으므로 배포를 막지는 않습니다.

---

## 현재 한계

### 실제 LLM은 아직 운영 기능이 아니다

`작업 나누기`는 현재 로컬 휴리스틱입니다. 실제 Claude/OpenAI 같은 LLM 호출은 아직 운영 기능으로 연결되어 있지 않습니다.

### 완전한 PWA가 아니다

현재는 일반 웹앱입니다. 설치형 PWA나 완전 오프라인 앱으로 광고하면 안 됩니다.

PWA로 전환하려면 아래가 필요합니다.

- manifest
- 아이콘 asset
- service worker registration
- hashed asset precache
- 업데이트 전략

### 다중기기 충돌 해결은 단순하다

현재 작업 저장은 로컬 현재 목록을 기준으로 원격 row를 정리합니다. 삭제/중복 문제 해결에는 효과적이지만, 여러 기기에서 동시에 작업을 수정하는 경우 충돌 해결 전략이 아직 충분하지 않습니다.

추가로 필요한 것:

- `updated_at` 기반 stale write 방지
- 작업별 create/update/delete 명령 분리
- 삭제 tombstone 또는 충돌 해결 UI

### E2E 테스트는 시작됐지만 범위가 아직 제한적이다

현재 Playwright E2E는 있습니다. 다만 기본 CI에서 안정적으로 돌리는 no-auth smoke와, 테스트 계정이 있을 때만 실행되는 auth tier로 나뉘어 있습니다.

현재 더 보강해야 하는 범위:

- 회원가입 후 실제 이메일 확인까지 포함한 흐름
- 다중 탭 동기화 E2E
- PiP 지원/미지원 브라우저 분기
- 모바일 viewport 추가 케이스

---

## 문서

현재까지 진행 상태와 남은 리스크를 더 자세히 정리한 문서:

```text
docs/current-progress-assessment-2026-06-25.md
```

---

## 향후 작업

우선순위가 높은 순서:

1. Supabase 운영 설정 체크리스트 문서화
2. 로그인 포함 E2E를 테스트 계정/스테이징 Supabase로 CI 확장
3. README와 배포 문서의 수치/명령 자동 정합성 개선
4. 다중기기 충돌 방어
5. 모바일 화면 실기기 검증
6. 실제 LLM 기반 작업 나누기 검토
7. PWA 전환 여부 결정

---

## 현재 상태 요약

Tomato는 현재 **소규모 공개 베타가 가능한 개인 집중 리추얼 웹앱**입니다.

이미 갖춘 것:

- 로그인 없이 바로 시작, 이메일 확인 기반 로그인
- 오늘 작업 생성/관리
- 집중/휴식 타이머
- 실제 집중 시간 기록
- 아카이브 회고
- 기본 클라우드 동기화
- 동기화 상태 표시와 실패 저장 재시도
- no-auth Playwright 스모크 테스트
- GitHub Pages 자동 배포

아직 더 필요한 것:

- 로그인/다중기기까지 포함한 E2E 확장
- Supabase 운영 체크리스트
- 두 기기에서 같은 할 일을 동시에 고쳤을 때의 처리 (지금은 나중에 저장한 쪽이 남음)
- 실제 LLM 또는 AI 표현 정리

제품을 한 문장으로 정리하면:

> Tomato는 오늘의 집중을 계획하고 실행한 뒤, 실제 집중 기록으로 다시 돌아보는 개인용 포커스 리추얼 서비스입니다.
