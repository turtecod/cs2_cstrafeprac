# CS2 Counter-Strafe Practice

Counter-Strike 2 Workshop 모드에서 카운터 스트레이프를 연습하는 애드온입니다. 발사 순간의 수평 속도로 정지 등급을 판정하고, 64틱 A/D 입력으로 키 전환을 진단합니다. 플레이어별 세션에서 `A→D`와 `D→A` 성공률, 평균 딜레이와 사격 속도를 비교할 수 있습니다.

## 빌드와 테스트

Node.js 24.5 이상과 npm이 필요합니다. CS2 Workshop Tools가 설치되어 있으면 함께 제공되는 `point_script.d.ts`를 사용합니다.

```sh
npm ci
npm run types:valve -- "/path/to/Counter-Strike Global Offensive/content/csgo_addons/cs_script_demo/maps/scripts/point_script.d.ts"
npx tsc --noEmit
npm test
npm run build
```

CS2가 설치되지 않은 빌드 환경에서는 `npm run types:valve`를 실행하면 SteamTracking의 게임 파일 미러에 고정한 Valve 선언을 SHA-256으로 검증한 뒤 복사합니다. CS2 업데이트 후에는 설치된 Workshop Tools의 선언으로 같은 검사를 다시 실행하세요. [고정된 Valve 선언](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/cce7bf1f190144c1c08fb0fe75fd3c9514f2637f/content/csgo_addons/cs_script_demo/maps/scripts/point_script.d.ts)

`npm run build`는 ES2022 ESM 번들 `maps/scripts/main.js`를 생성합니다. 외부 import는 CS2 엔진이 제공하는 `cs_script/point_script` 하나입니다. 생성한 JS와 Valve 선언은 로컬 빌드 파일입니다.

## Hammer에서 맵 연결

저장소를 `Counter-Strike Global Offensive/content/csgo_addons/<addon_name>/`에 두거나, `npm run build` 후 `maps/scripts/main.js`와 `panorama/`의 XML/CSS를 해당 애드온의 같은 상대 경로에 복사합니다. Hammer에서 맵, 오픈 레인, 시야를 막는 피킹 코너, CT와 T 스폰을 생성합니다.

| `targetname` | `classname` | 설정 |
| --- | --- | --- |
| `cs_practice_script` | `point_script` | `cs_script`에 `maps/scripts/main.vjs` 연결 |
| `cs_practice_hud` | `custom_hud_layout` | `layout`에 `panorama/layout/custom_game/counter_strafe_hud.vxml` 연결 |
| `wt_feedback` | `point_worldtext` | 최근 사격의 속도, 등급, 키 전환 및 반응 시간 |
| `wt_stats` | `point_worldtext` | 최근 사격자의 세션 요약. 벽면에 표시하려면 Hammer에서 텍스트 엔티티를 배치 |
| `snd_perfect` | `point_soundevent` | `PERFECT STOP`과 `PERFECT` 키 전환을 함께 달성했을 때 재생 |
| `snd_fail` | `point_soundevent` | 이동 중 또는 공중 사격 시 재생 |
| `spawn_lane_open` | `info_teleport_destination` | 오픈 레인 시작점 |
| `spawn_lane_peek` | `info_teleport_destination` | 타겟 시야가 차단되는 코너 뒤 시작점 |
| `bot_spot_1`–`bot_spot_3` | `info_teleport_destination` | 거리별 고정 타겟, 유효 헤드샷마다 다음 위치로 순환 |
| `bot_spot_4` | `info_teleport_destination` | 코너를 나왔을 때 보이는 피킹 타겟 |
| `bot_spot_5`, `bot_spot_6` | `info_teleport_destination` | 같은 높이의 무빙 타겟 왕복 구간. 두 지점 사이에 장애물이 없어야 함 |

Hammer에서 `F9`로 맵과 리소스를 빌드한 뒤 Tools 모드에서 CT로 입장합니다. 스크립트는 연습용 T 봇 한 명을 설정합니다. 현재 게임 모드가 봇 쿼터를 적용하지 않으면 로컬 Tools 콘솔에서 `bot_add_t`로 추가할 수 있습니다. 봇이나 마커가 빠져도 사격 판정은 동작하며, 누락된 엔티티는 서버 콘솔에 표시됩니다. HUD가 없는 경우 `point_worldtext`와 서버 콘솔에서 피드백을 볼 수 있습니다.

## 연습 명령어

| 채팅 | 동작 |
| --- | --- |
| `!ak`, `!m4`, `!m4a1`, `!awp`, `!deagle`, `!usp` | 기존 무기를 제거하고 선택한 무기 지급. `!m4`는 M4A4, `!m4a1`은 M4A1-S |
| `!lane`, `!peek` | 오픈 레인 또는 피킹 코너로 이동 |
| `!mode static` | 고정 타겟. 유효한 헤드샷 후 타겟이 다음 위치로 이동 |
| `!mode peek` | 코너 피킹. 타겟 시야가 열린 뒤 첫 발까지의 시간을 측정 |
| `!mode move` | 두 지점 사이를 왕복하는 타겟 |
| `!reset` | 명령을 입력한 플레이어의 세션 통계 초기화 |
| `!hud` | 상세 HUD와 마우스 입력을 토글. `CLOSE` 버튼으로도 조작 복귀 |

봇과 월드 텍스트는 같은 맵을 사용하는 플레이어에게 공유됩니다. 모드를 바꾸면 공유 타겟의 동작이 바뀌고, 모드를 선택한 플레이어가 해당 레인으로 이동합니다. 등급, 통계, 상세 HUD는 플레이어 슬롯별로 관리하며 Tools 모드에서 스크립트를 다시 불러올 때 세션 통계와 연습 모드를 복원합니다.

## 세션 전환 시간

| 항목 | 집계 기준 |
| --- | --- |
| `All attempts` | 모든 사격 중 해당 전환으로 분류된 발. 이동 중·공중 사격도 포함하며 언더랩·오버랩 평균은 ms로 표시 |
| `Valid C-strafe` | `PERFECT STOP` 또는 `GOOD STOP`이면서 `PERFECT`, `UNDERLAP`, `OVERLAP` 전환을 완료한 발. 명중 여부와 관계없이 집계 |
| `Hit C-strafe` | 유효 카운터 스트레이프를 한 발 중 연습 봇의 몸이나 머리에 명중한 발. 한 발에서 여러 피해 이벤트가 발생해도 한 번 집계 |

유효 사격과 명중한 유효 사격은 언더랩·오버랩의 횟수와 평균을 틱과 ms로 표시합니다. 틱의 평균을 먼저 내고 `15.625 ms/틱`으로 환산합니다. 표본이 없으면 평균은 `—`로 표시합니다.

플레이어별 평균은 `!hud`로 여는 화면 오버레이에서 확인할 수 있습니다. Hammer에서 `wt_stats`를 배치하면 최근 사격자의 세 집계가 맵에도 표시됩니다. 벽면 텍스트의 용량이 부족하면 전환 통계부터 표시합니다. 글자 위치, 방향과 크기는 Hammer에서 정하고, 내용은 스크립트가 사격과 세션 초기화에 맞춰 갱신합니다.

## 판정 기준

- 사격 등급은 발사 이벤트의 수평 속도와 지면 상태를 사용합니다. 지상에서 `15 u/s` 이하는 `PERFECT STOP`, 무기별 한계 속도 이하는 `GOOD STOP`입니다. 한계는 무기 최대 이동 속도의 약 34%이며 줌 상태 AWP는 `34.0 u/s`입니다. 공중이나 사다리 위의 발사는 `FAIL (AIRBORNE)`입니다.
- 입력 전환은 직전 단일 A/D 입력 샘플의 속도가 `135.2 u/s` 이상일 때 추적합니다. `PERFECT`는 0틱, `UNDERLAP`은 두 키를 뗀 틱 수, `OVERLAP`은 두 키를 함께 누른 틱 수입니다. 입력 1틱은 `15.625 ms`입니다. 반대 키 없이 쏘거나 12틱을 기다리면 `COASTING`입니다. 원래 키로 돌아간 오버랩은 별도 중단 건수로 표시합니다.
- `PERFECT STOP` 또는 `GOOD STOP`으로 연습 봇의 머리를 맞히면 유효 명중입니다. 움직이며 맞힌 헤드샷은 경고를 표시합니다.

## 검증 범위

`npm test`는 무기별 속도 한계, 입력 전환의 틱 경계, 방향별 통계, 최근 10발 평균, 상태 스냅샷을 검증합니다. `npx tsc --noEmit`은 Valve 선언과의 타입 호환성을, `npm run build`는 단일 번들의 import 구성을 검사합니다.

Hammer 빌드 후에는 고정 타겟의 사격 등급과 사운드, 피킹 시간, 무빙 봇의 왕복, HUD 버튼의 커서 해제, Tools 리로드 뒤 통계 보존을 인게임에서 확인하세요. 맵 지형과 `.vmap` 제작, Workshop 게시에는 Valve Workshop Tools가 필요합니다.
