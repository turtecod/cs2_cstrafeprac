# CS2 카운터 스트레이프 Workshop 작업 인수인계

이 문서를 기준으로 작업을 이어갑니다. 맵을 완성할 때는 저장소의 [README.md](README.md)와 [AGENTS.md](AGENTS.md)를 함께 확인합니다.

## 기준 버전과 검증 상태

| 항목 | 확인한 상태 |
| --- | --- |
| 저장소 | `turtecod/cs2_cstrafeprac` |
| 작업 브랜치 | `feat/counter-strafe-workshop`의 `03b9331` |
| 원격 `main` | `8548923`. PR #12에서 `03b9331`이 병합됐고 작업 브랜치와 파일 내용이 같음을 확인 |
| 최신 코드 검사 | `npx tsc --noEmit`, `npm test` 46개, `npm run build` 및 모의 엔진 검사 통과 |
| 실제 CS2에서 확인한 내용 | 사용자가 모델 방식으로 벽면 속도 그래프와 히스토그램이 출력된다고 보고함 |
| 실제 CS2에서 확인할 내용 | 최신 HUD 오버레이, 가운데 클릭 일시정지, 1·2·4틱 설정의 FPS 차이, 세 연습 모드의 실제 맵 동작 |

[GitHub 저장소](https://github.com/turtecod/cs2_cstrafeprac) · [최신 기능 커밋](https://github.com/turtecod/cs2_cstrafeprac/commit/03b9331d1e398189c5afb27d5861da52717e0481) · [병합 PR #12](https://github.com/turtecod/cs2_cstrafeprac/pull/12)

## 지금까지 구현한 기능

- 발사 이벤트에서 수평 속도를 읽어 정지 등급을 판정합니다. 완료된 A/D 전환을 `OVERLAP`, `PERFECT`, `UNDERLAP`으로 분류하고 틱과 ms를 기록합니다. 집계는 전체 사격 중 전환으로 분류된 발, 명중 여부와 무관한 유효 전환 사격, 연습 봇에 명중한 유효 전환 사격을 지원합니다. 판정과 집계 코드는 `src/core/`의 `shotAnalyzer.ts`, `strafeTracker.ts`, `statsManager.ts`에 있습니다.
- 벽면 그래프는 충돌 없는 `prop_dynamic` 모델로 속도 선과 히스토그램 막대를 그립니다. 그래프 숫자와 범례는 `point_worldtext`입니다. 모델을 로드할 때나 설정을 읽을 수 없을 때는 문자 그래프를 표시합니다. `env_beam`은 기본 CS2 Hammer에서 제외됐고, 이 맵의 로프 방식에서는 엔티티가 생성돼도 선이 보이지 않아 모델 방식으로 전환했습니다. 모델 템플릿이 있으면 우선 사용합니다.
- 속도 그래프는 최근 **40틱**을 표시하고 오른쪽 `0`에 최신 샘플을 둡니다. 매 틱 속도를 기록하며 표시 갱신 간격은 `!hud`에서 **1·2·4틱** 중 고릅니다. 기본값은 **4틱**입니다. 정지·정확도 기준선과 사격 `X`·명중 `O`·반대 키 입력 표식이 있습니다.
- 기본 CS2의 가운데 버튼은 위치 핑을 보내고, 스크립트는 이 이벤트로 속도 그래프를 일시정지·재개합니다. 핑에는 재사용 제한이 있습니다. `!speedpause`와 `!hud`의 **Pause speed graph**도 사용 가능합니다. 멈춘 동안 샘플 기록과 히스토그램 집계는 계속됩니다.
- `!hud`에서 **Speed graph**와 **Timing histogram** 화면 오버레이를 각각 켤 수 있습니다. 둘 다 기본값은 `OFF`입니다. 히스토그램은 완료된 A/D 전환을 발사 여부와 관계없이 집계합니다. 최근 시도 기본값은 **30회**, HUD와 `!history`의 선택지는 **15·30·50·100회**입니다.
- HUD와 세션 통계는 플레이어별로 유지됩니다. 벽면 그래프와 연습 봇은 맵을 공유하는 플레이어가 같이 봅니다. `!reset`은 플레이어의 기록과 일시정지를 초기화하고 HUD, 최근 시도 범위, 속도 갱신 간격을 유지합니다.

주요 변경 커밋은 `a9f6cb4` 모델 기반 벽면 그래프, `3a3f5f9` 실시간 속도와 HUD 오버레이, `03b9331` 일시정지와 갱신 간격입니다.

## 개발과 Hammer 적용

- TypeScript 진입점은 `src/main.ts`입니다. 모드와 봇은 `src/game/botManager.ts`, 모드·레인 채팅 명령은 `src/game/chatCommands.ts`, 화면 설정은 `src/ui/hudController.ts`에 있습니다. 오버레이 그리기는 `src/ui/hudGraphs.ts`, 벽면 배치는 `src/ui/nativeWallGraph.ts`와 `src/ui/hammerGraphTemplates.ts`에서 처리합니다.
- 새 환경에서 의존성은 `npm ci`로 준비합니다. `maps/scripts/point_script.d.ts`가 없으면 `npm run types:valve`로 준비하고, 엔진 API를 수정하기 전에 선언을 확인합니다. 검사와 빌드는 `npx tsc --noEmit`, `npm test`, `npm run build`입니다.
- Windows에서 사용한 저장소 경로는 `C:\dev\cs2_cstrafeprac`입니다. 애드온은 CS2 설치 경로의 `content\csgo_addons\cstrafe_practice`에 있습니다. 빌드된 `maps/scripts/main.js`와 HUD 변경분이 들어 있는 `panorama/`를 애드온의 같은 상대 경로에 복사합니다. Hammer에서 맵을 저장하고 `F9 → Build`로 테스트합니다. 새 설치에서 모델·재질을 컴파일하는 방법은 [README의 모델 설치와 컴파일](README.md#모델-설치와-컴파일)을 따릅니다.
- 이 저장소에는 작업 중인 `.vmap`이 없습니다. 모서리, 레인, 봇 위치와 코너는 사용자의 Windows Hammer 맵에서 점검합니다. VConsole 로그는 현재 실행분을 `condump`로 저장할 수 있습니다.

### 기존 맵의 주요 엔티티

| Name | Class와 설정 |
| --- | --- |
| `cs_practice_script` | `point_script`, `cs_script`에 `maps/scripts/main.vjs` 연결 |
| `cs_practice_hud` | `custom_hud_layout`, `layout`에 `panorama/layout/custom_game/counter_strafe_hud.vxml` 연결 |
| `wt_speed_graph`, `wt_timing_histogram` | `point_worldtext`, 벽면 라벨 앞면이 플레이어를 향하도록 회전 |
| 그래프 이름에 `_bl`, `_br`, `_tl`을 붙인 점 6개 | `info_target`, 플레이어가 벽을 볼 때 왼쪽 아래·오른쪽 아래·왼쪽 위 위치. 벽 앞 같은 평면에 둠 |
| `cs_graph_label`, `cs_graph_label_template` | `point_worldtext`와 이를 **Template 1**에 담은 `point_template`. 라벨 원본은 **Start Enabled** `No` |
| `cs_graph_model`, `cs_graph_model_template` | `prop_dynamic`과 이를 **Template 1**에 담은 `point_template`. **World Model**은 `models/cstrafe_practice/graph/strip_8.vmdl`, **Collisions**는 `Not Solid`, **Start Disabled**는 `Yes` |

모델과 라벨 템플릿은 **Asynchronous Spawn**을 `No`로 두고 **Don't remove template entities**와 **Preserve entity names**를 해제합니다. 실제 화면과 함께 VConsole의 `native graph entities ready (Hammer prop model template)`를 확인합니다.

## 다음 작업 1. HUD의 STATIC, MOVING, PEEK 모드 완성

현재 세 버튼과 서버 동작의 기본 구현이 있습니다. 다음 작업은 각 버튼이 로컬 맵에서 올바른 레인과 봇 위치를 사용하는지 검증하고 실제로 실패하는 부분을 수정하는 것입니다. `!hud`에는 `STATIC`, `MOVING`, `PEEK` 버튼이 있고, 채팅에서는 `!mode static`, `!mode move`, `!mode peek`를 사용할 수 있습니다. `!lane`과 `!peek`는 레인 이동에 사용합니다.

| 모드 | 현재 코드 동작 | Hammer 배치와 확인 |
| --- | --- | --- |
| `STATIC` | 선택한 플레이어를 `spawn_lane_open`으로 보내고 봇을 `bot_spot_1`에 둡니다. `PERFECT STOP` 또는 `GOOD STOP` 사격의 헤드샷을 달성하면 1→2→3→1 순서로 이동합니다. | `spawn_lane_open`과 `bot_spot_1`·`bot_spot_2`·`bot_spot_3`를 배치합니다. 시작점에서 세 위치가 각각 잘 보이고, 캐릭터 위치가 바닥이나 벽에 끼지 않는지 확인합니다. |
| `MOVING` | 플레이어는 `spawn_lane_open`으로 이동합니다. 봇은 `bot_spot_5`와 `bot_spot_6` 사이를 약 `115 u/s`로 직선 왕복합니다. 유효 헤드샷 후 반대쪽 끝에서 경로를 다시 시작합니다. | `bot_spot_5`와 `bot_spot_6`를 수평으로 떨어뜨리고 높이 차를 `1`유닛 이내로 맞춥니다. 코드가 두 점을 직선으로 연결하므로 경로 전체에 장애물이 없는지 확인합니다. |
| `PEEK` | 플레이어는 `spawn_lane_peek`, 봇은 `bot_spot_4`에 배치됩니다. `TraceLine`으로 플레이어 눈에서 봇 눈까지 시야가 열린 첫 틱을 기록하고, 시야가 열린 뒤 첫 발까지의 시간을 표시합니다. 다시 가려졌다가 나오면 새 측정을 시작합니다. | `spawn_lane_peek`에서는 솔리드 벽이 봇을 가리고, 옆으로 이동하면 `bot_spot_4`의 봇이 보여야 합니다. 시작 마커의 방향도 사격 동선에 맞춥니다. |

위 표의 레인과 봇 마커는 모두 **`info_teleport_destination`**입니다. `Object Properties → Name`에 정확한 이름을 입력합니다. 맵에는 CT·T 스폰을 두고, 로컬 테스트에서는 CT 플레이어와 T 연습 봇 한 명으로 시작합니다. 봇이 생성되지 않으면 `bot_add_t`와 VConsole을 확인합니다.

### Codex가 할 일

1. `main.ts`의 `OnCustomHudClicked` → `setMode` → `BotManager` 흐름을 기준으로, HUD 버튼과 채팅 명령의 결과를 비교합니다. 버튼을 눌렀을 때 모드 이름이 바뀌고 설정 메뉴의 마우스 입력이 해제되는지 확인합니다.
2. `BotManager.resetRound`에서 레인·타겟 마커를 읽는 부분과 `isExposed`의 시야 판정을 확인합니다. 실제 맵에 마커가 빠졌을 때 모드가 어떻게 보이는지 재현한 뒤, 필요하면 HUD에 누락된 마커나 경로 문제를 표시합니다. VConsole에는 누락 마커 진단이 이미 있습니다.
3. STATIC에서 몸통 명중과 이동 중 헤드샷은 봇 위치를 순환시키지 않는지 확인합니다. MOVING에서는 헤드샷 후 경로를 다시 시작하는 위치를 확인합니다. PEEK에서는 첫 발이 빗나가도 반응 시간이 기록되고, 다시 가려졌다가 나오면 측정이 재시작되는지 확인합니다. 모드 전환 전후의 세션 통계도 비교합니다.

### Hammer에서 할 일

1. 기존 레인과 `bot_spot_1`~`bot_spot_6`의 이름, 클래스, 위치를 위 표와 대조합니다.
2. `F9 → Build` 후 `!hud`에서 모드를 하나씩 선택해 플레이어가 올바른 레인으로 이동하는지 확인합니다.
3. STATIC에서 헤드샷 후 위치 순환을 확인하고, MOVING은 한 왕복을 지켜봅니다. PEEK는 코너 안에서 먼저 시야가 막히는지, 나온 뒤 첫 발에 `Peek ... ms`가 표시되는지 확인합니다. 재현에 필요한 화면과 최신 VConsole 메시지를 남깁니다.

## 다음 작업 2. HUD 그래프 글꼴 크기 설정

첫 구현 범위는 **화면 속도·히스토그램 오버레이의 글자 크기**입니다. `!hud`에 **Graph text size** 행을 추가하고 `Small`, `Default`, `Large` 세 값을 두는 안으로 시작합니다. `Default`는 현재 크기이며 두 오버레이에 같은 선택을 적용합니다.

### Codex가 할 일

1. `main.ts`의 플레이어 상태와 리로드 스냅샷에 글자 크기 설정을 추가합니다. 기존 `OnCustomHudClicked` 흐름을 사용해 버튼 선택을 처리하고 `!reset`과 스크립트 리로드 뒤에도 설정을 복원합니다.
2. `counter_strafe_hud.xml`에 버튼을 추가하고 `hudController.ts`에서 기존 사용자별 클래스 갱신을 활용합니다. 기존 `SpeedGraphOverlay`와 `HistogramOverlay`에 크기 클래스를 적용합니다.
3. `counter_strafe_graphs.css`의 제목, 축 눈금, 범례, 히스토그램 카운트와 틱 라벨 크기를 크기 클래스별로 조절합니다. 숫자 3자리, 양끝 구간 `<−7`과 `>+7`, `PAUSED`를 포함한 상태에서도 겹치지 않도록 확인합니다. 큰 글자가 현재 20px 너비의 히스토그램 열에서 잘리면 열과 카드 너비를 함께 조절합니다.
4. 같은 맵에서 두 플레이어가 다른 크기를 쓸 수 있는지 확인합니다. 오버레이를 켠 채 설정 메뉴를 닫거나 스크립트를 리로드하고, 두 오버레이를 동시에 표시해 작은 화면에서도 잘리지 않는지 봅니다.

### Hammer에서 할 일

- 화면 HUD 설정은 `cs_practice_hud`와 기존 레이아웃을 사용합니다. 변경된 `main.js`와 `panorama/`를 복사하고 `F9 → Build`한 뒤 **Graph text size**를 테스트합니다.
- 벽면 글자 크기도 설정 범위에 포함하려면 별도로 다룹니다. 벽면 `cs_graph_label`의 크기는 Hammer의 **Font Size**와 **World Units Per Pixel**로 정합니다. 현재 공개 `point_worldtext` 입력은 메시지·색·표시 상태를 조작할 수 있습니다. HUD의 CSS 크기 선택을 월드 라벨에 적용하려면 먼저 지원되는 런타임 방법을 확인합니다. 크기가 다른 라벨 템플릿을 미리 배치하는 방식도 검토할 수 있습니다. 벽면 그래프는 플레이어들이 공유하므로 크기 선택의 적용 범위도 함께 정합니다. [Valve의 `point_worldtext` 정의](https://github.com/SteamTracking/GameTracking-CS2/blob/980913a311f4f425dc4fdd2f01571d135aa04472/game/core/base.fgd#L6771-L6811)
