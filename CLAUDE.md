# CLAUDE.md

Tomato — 개인화 집중 리추얼 웹앱. Vanilla JS ESM + Vite, Three.js/GSAP 비주얼, Supabase 백엔드, Document PiP 위젯.

## Commands
- `npm run dev` — Vite dev 서버 (http://localhost:5173)
- `npm run build` — 프로덕션 빌드 → `dist/`
- `npm run preview` — 빌드 결과 미리보기
- `npm test` — vitest 1회 실행 (CI/검증용)
- `npm run test:watch` — vitest watch

빌드/테스트는 `.env`의 `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`를 사용한다 (`.env.example` 참고). `.env`는 gitignore됨.

## Architecture
계층: **repositories → services → main.js (DOM/렌더 오케스트레이션)**.

- `src/state.js` — `appState` 단일 스토어 + 영속화. `tasks`/`history`/`session`/`prefs`를 보유하고 repository로 위임.
- `src/repositories/*.repository.js` — Supabase 데이터 접근(`focus_history`, `tasks`, `user_preferences`, …). 로그인하지 않으면 `state.js`가 손님(`userId='guest'`)을 넣고, repository는 `guest.store.js`로 이 기기의 localStorage(`tomato_guest`)에 저장한다. 로그인하면 `adoptGuestData`가 계정으로 한 번 옮긴다.
- `src/services/*.service.js` — 로직. 순수 분석/쿼리 함수(예: `historyInsight`, `archiveQuery`)와 부수효과 서비스(`sync`, `offlineQueue`, `sessionRecovery` 등)가 섞여 있다.
- `src/main.js` (~900줄) — 모든 `render*`/`bind*` + 뷰 전환. DOM의 단일 소유자. 화면은 오늘(`home`) · 집중/휴식(`focus`) · 계획(`calendar`) · 기록(`archive`) 넷이고, 고치기 · 끝내기 · 기록 · 로그인은 native `<dialog>`.
- `src/services/quickInput.service.js` — 「내일 오전 10시 발표 자료 50분」 같은 한 줄에서 제목 · 분 · 날짜 · 시각을 읽는다.
- `src/timer.js` — `Date.now()` 기반 정밀 타이머. 집중 완료 시 `completionKey`로 중복 제거하며 history를 기록.
- `src/i18n.js` — `dict.en` / `dict.ko` 사전. `t(key, vars)`가 `{이름}` 자리를 채우고, `n`이 1이면 영어 단수 문구(`키One`)를 먼저 찾는다.
- `src/three-scene.js`, `src/widget/pip.js` — 3D 배경, Document PiP 플로팅 위젯. three/gsap는 첫 paint 후 `requestIdleCallback`로 동적 import한다(폭 1100px 이상에서만). 정적 import 추가 금지(초기 번들로 끌려옴). 위젯은 반대로 **정적 import를 유지**한다. 동적 import를 기다리면 사용자 제스처가 끊겨 창이 열리지 않는다. 3D 도형은 오늘 화면에만 보이고, 다른 화면에서는 그리기를 멈춘다.
- `src/tests/*.test.js` — vitest (jsdom). 순수 서비스 함수를 테스트한다.

### 번들 / 렌더
- 초기 JS ~278kB(gzip ~78kB, Supabase 포함). Three/GSAP(~590kB)는 lazy 청크. 큰 의존성을 critical path에 정적 import하지 말 것.
- `renderAll()`은 **현재 화면만 렌더**하고 나머지(home/calendar/archive)는 `viewDirty`로 표시 → `showView` 진입 시 갱신. 데이터 변경마다 Archive를 다시 그리지 않기 위함. 새 뷰를 추가하면 `viewDirty`/`renderView`에 등록. 목록은 `setHTML`로 써서 내용이 같으면 다시 그리지 않는다(초점 유지).

## Conventions
- **커밋 메시지는 한국어 Conventional Commits** (`feat:`, `fix:`, `chore:`, `docs:`, `wip:`). AI 공동저자 푸터는 쓰지 않는다.
- **테스트 가능한 로직은 `services/*.service.js`의 순수 함수로 추출**하고 `src/tests/`에 vitest 테스트를 추가한다 (`historyInsight`, `archiveQuery`가 본보기). main.js는 그 함수를 호출해 DOM만 그린다.
- 분석/집계는 서비스가 **단일 진실 공급원**: 직접 history를 reduce하지 말고 해당 서비스 함수를 쓴다.
- 새 문자열은 `i18n.js`의 en/ko **양쪽**에 키를 추가한다.

## 타이포그래피 (픽셀 통일)
- 단일 픽셀 시스템: **Silkscreen(라틴) + Galmuri(한글)**. `index.html`에서 Silkscreen(Google Fonts) + Galmuri(jsdelivr) 로드. JetBrains Mono/Inter 안 씀 — `--font-mono` 포함 모든 폰트 변수가 픽셀 스택.
- 한글 픽셀은 Galmuri 실제 로딩에 의존(미로딩 시 모노 폴백). 새 폰트 추가 말고 기존 `--font-*` 변수 사용.
- 픽셀 폰트는 작게 쓰면 안 읽힘 — 타입 스케일은 이미 상향됨(`--fs-tiny:12px` 등). 더 줄이지 말 것.

## i18n DOM 바인딩 (틀리기 쉬움)
`updateI18nDOM()`이 처리하는 속성:
- `data-i18n="key"` → 요소의 `textContent`에 번역 주입. `<option>`에도 사용 가능.
- `data-i18n-ph="key"` → `placeholder` 속성에 주입. (※ `data-i18n-placeholder` 아님)
- `data-i18n-label="key"` → `aria-label` 속성에 주입.

## 런타임 주의점
- **로그아웃하면 화면의 기록은 손님 것으로 바뀐다.** 계정 기록은 서버에, 손님 기록은 이 기기에 따로 있다.
- `focus_tasks`에는 시각 칸이 없어 할 일의 시각(`timeLabel`)은 기기에만 저장된다(`tomato_user_<id>_times`).
- **`renderAll()`은 `init()`에서 무조건 1회 실행**되고, 이후 `tomato:cloud-loaded`/`tomato:userchange`/`tomato-synced`와 탭으로 돌아올 때 호출된다. `tomato:statechange`(1초마다)는 `updateHUD`만 부른다. `renderAll` 안에서 던져진 예외는 그 시점부터 렌더 사이클(뒤따르는 `updateI18nDOM` 등)을 중단시키므로 조용한 회귀를 만든다 — render 경로에서 **정의되지 않은 함수 호출/throw를 절대 남기지 말 것**.
- 타이머는 100ms로 tick하되 표시 초(MM:SS)가 바뀔 때만 `statechange`를 dispatch한다. 렌더는 idempotent해야 한다.
- 3D(`init3DScene`)는 헤드리스/비WebGL 환경에서 실패할 수 있어 `try/catch`로 감싸져 있다 — 헤드리스 스모크의 WebGL 콘솔 에러는 정상.

## 검증
- 변경 후: `npm test` + `npm run build` 통과 확인. `node --check src/main.js`로 구문 빠르게 점검 가능.
- 런타임 스모크: dev 서버를 띄우고 헤드리스 Chrome + CDP(WebSocket)로 부팅 시 uncaught 예외 0건과 주요 UI 동작을 확인할 수 있다.

## 배포
`main` 브랜치 push → `.github/workflows/web-deploy.yml`이 `npm test` → `npm run build` → GitHub Pages 배포. Supabase 키는 repo secrets(`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).

**현재는 일반 웹앱이다 — PWA 아님.** Service Worker/manifest는 제거됨. 다시 PWA로 가려면 `vite-plugin-pwa`로 SW 등록 + manifest 링크 + hashed-asset precache를 제대로 구성할 것(직접 만든 SW는 hashed 자산을 캐시 못 해 stale 위험).
