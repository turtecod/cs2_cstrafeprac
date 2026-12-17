# CS2 Counter-Strafe Practice

- 맵 지형, `.vmap`, 리소스 컴파일과 Workshop 게시는 Hammer / Workshop Tools에서 진행한다. 엔티티 이름과 리소스 경로는 README의 계약을 따른다.
- 엔진 연동 코드를 고치기 전에 `maps/scripts/point_script.d.ts`에서 현재 Valve API의 실제 시그니처를 확인한다. 선언이 없으면 README의 `npm run types:valve` 절차를 사용한다.
- `src/core/`는 엔진 import 없이 유지한다. 실제 이벤트와 엔티티는 `src/main.ts`, `src/game/`, `src/ui/`에서 다룬다. 플레이어 세션과 HUD는 슬롯별로 유지한다.
- Workshop의 Panorama HUD는 지원되는 패널과 외부 CSS를 사용한다. 이벤트는 서버의 `OnCustomHudClicked`에 연결한다. 피드백에 Tools 전용 디버그 그리기를 사용하지 않는다.
- `npx tsc --noEmit`, `npm test`, `npm run build`를 실행한다. `maps/scripts/main.js`는 ES2022 ESM 단일 번들이며 `cs_script/point_script`만 외부에 둔다.
