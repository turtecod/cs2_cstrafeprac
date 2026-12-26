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
| `wt_timing_histogram` | `point_worldtext` | 히스토그램 라벨 방향과 문자 표시를 위한 기준 엔티티 |
| `wt_speed_graph` | `point_worldtext` | 속도 그래프 라벨 방향과 문자 표시를 위한 기준 엔티티 |
| `snd_perfect` | `point_soundevent` | `PERFECT STOP`과 `PERFECT` 키 전환을 함께 달성했을 때 재생 |
| `snd_fail` | `point_soundevent` | 이동 중 또는 공중 사격 시 재생 |
| `spawn_lane_open` | `info_teleport_destination` | 오픈 레인 시작점 |
| `spawn_lane_peek` | `info_teleport_destination` | 타겟 시야가 차단되는 코너 뒤 시작점 |
| `spawn_lane_analysis` | `info_teleport_destination` | 양쪽 엄폐물이 보이는 정지 분석 레인 시작점 |
| `bot_static_spot` | `info_teleport_destination` | OPEN 타겟의 배치 위치와 스트레이프 시작점. 모든 마커에 같은 이름을 쓰고 위치를 각각 다르게 배치 |
| `bot_spot_1`–`bot_spot_3` | `info_teleport_destination` | `bot_static_spot`이 없는 기존 맵의 고정 타겟 위치. 유효 헤드샷마다 다음 위치로 순환 |
| `bot_spot_4` | `info_teleport_destination` | 코너를 나왔을 때 보이는 피킹 타겟 |
| `bot_analysis_left_hide`, `bot_analysis_left_stop`, `bot_analysis_right_hide`, `bot_analysis_right_stop` | `info_teleport_destination` | 분석 레인의 왼쪽·오른쪽 엄폐 및 정지 위치 |

Hammer에서 `F9`로 맵과 리소스를 빌드한 뒤 Tools 모드에서 CT로 입장합니다. OPEN의 기본값은 고정된 T 봇 한 명입니다. `!hud`의 **OPEN bots**에서 `1`, `5`, `10`, `20`명을 선택하면 `bot_static_spot` 중 서로 다른 위치에 무작위로 배치됩니다. 빈 마커가 있으면 유효 헤드샷을 맞은 봇만 빈자리로 옮겨집니다. **Static / Strafe** 버튼을 누르면 봇들이 각자 배치 위치 근처에서 플레이어를 향한 채 좌우로 움직입니다. 속도와 방향을 바꾸는 간격은 봇마다 달라집니다. 마커가 부족하면 배치 수가 줄어듭니다. 20명으로 연습하려면 CT 플레이어를 포함해 서버에 최소 21개 플레이어 슬롯이 필요합니다.

현재 게임 모드가 봇 쿼터를 적용하지 않으면 로컬 Tools 콘솔에서 `bot_add_t`로 추가할 수 있습니다. 봇이나 마커가 빠져도 사격 판정은 동작하며, 누락된 엔티티는 서버 콘솔에 표시됩니다. HUD가 없는 경우 `point_worldtext`와 서버 콘솔에서 피드백을 볼 수 있습니다.

움직이는 벽과 사격 갭, 벽면 사격 버튼, 무작위 타겟을 쓰는 피킹 레인은 [PEEK 레인 Hammer 설정](docs/peek-lane.md)을 따릅니다.

엄폐물에서 나온 봇 한 명을 맞히고 정지 패턴을 확인하는 레인은 [ANALYSIS 레인 Hammer 설정](docs/analysis-lane.md)을 따릅니다.

## 연습 명령어

| 채팅 | 동작 |
| --- | --- |
| `!ak`, `!m4`, `!m4a1`, `!awp`, `!deagle`, `!usp` | 기존 무기를 제거하고 선택한 무기 지급. `!m4`는 M4A4, `!m4a1`은 M4A1-S |
| `!lane`, `!peek` | 오픈 레인 또는 피킹 코너로 이동 |
| `!mode open` | 고정과 스트레이프를 HUD에서 전환하는 오픈 레인 |
| `!mode peek` | 코너 피킹. 타겟 시야가 열린 뒤 첫 발까지의 시간을 측정 |
| `!mode analysis` | 봇이 엄폐에서 나와 멈춘 뒤 맞힌 발의 감속 구간 분석 |
| `!mode static`, `!mode move` | OPEN으로 이동하며 봇 동작을 각각 Static, Strafe로 설정 |
| `!reset` | 명령을 입력한 플레이어의 세션 통계 초기화 |
| `!hud` | 설정 메뉴와 마우스 입력 토글. 고급 통계 고정, 속도 그래프와 히스토그램 오버레이, 최근 시도 횟수를 설정. `CLOSE` 버튼으로 조작 복귀 |
| `!advanced on`, `!advanced off` | 연습 중 상세 세션 통계 상시 표시 켜기·끄기. `!advanced`만 입력하면 토글 |
| `!speedpause` | 속도 그래프 일시정지·재개 |
| `!history <횟수>` | 히스토그램에 표시할 최근 전환 횟수 `15`, `30`, `50`, `100` 중 선택. 기본값은 `30` |

봇과 월드 텍스트는 같은 맵을 사용하는 플레이어에게 공유됩니다. 모드를 바꾸면 공유 타겟의 동작이 바뀌고, 모드를 선택한 플레이어가 해당 레인으로 이동합니다. 필요한 마커가 빠졌거나 ANALYSIS 경로의 양 끝점이 유효하지 않으면 HUD에 확인할 항목이 표시됩니다. 등급, 통계, 상세 HUD는 플레이어 슬롯별로 관리하며 Tools 모드에서 스크립트를 다시 불러올 때 세션 통계와 연습 모드를 복원합니다.

`!hud`에서 **Speed graph**를 켜면 화면 아래 중앙에 최근 128틱(약 2초)의 수평 속도가 표시됩니다. **Timing histogram**은 화면 오른쪽에 표시됩니다. 두 그래프는 각각 켤 수 있고 기본값은 `OFF`입니다. `CLOSE`로 메뉴를 닫아도 켜 둔 그래프는 표시됩니다. **Graph text size**의 `Small`, `Default`, `Large`는 두 화면 그래프에 함께 적용됩니다. HUD 변경을 적용하려면 빌드한 `maps/scripts/main.js`와 저장소의 `panorama/`를 애드온의 같은 상대 경로에 복사한 뒤 Hammer에서 맵을 다시 빌드합니다.

**Timing histogram** 행의 **All**은 완료된 A/D 전환 전체, **Shots**는 발사와 연결된 전환, **Hits**는 그 발이 연습 봇에 명중한 전환을 집계합니다. 몸통 명중도 포함되며 전환 한 번은 각 필터에서 한 번만 셉니다. **Recent attempts**는 선택한 필터에 해당하는 최근 전환 수입니다. 필터와 글자 크기는 플레이어별이며 `!reset`과 스크립트 리로드 후에도 유지됩니다. 벽면 히스토그램은 현재 벽면 그래프를 갱신하는 플레이어의 필터와 범위를 사용합니다.

기본 CS2 설정에서는 마우스 가운데 버튼의 위치 핑이 속도 그래프를 일시정지하거나 재개합니다. 핑에는 게임의 재사용 제한이 있습니다. `!hud`의 **Pause speed graph**와 채팅의 `!speedpause`도 같은 동작을 합니다. 가운데 버튼을 일시정지에 전용으로 쓰려면 로컬 콘솔에 `bind "MOUSE3" "say !speedpause"`를 입력합니다. 이 명령은 기존 가운데 버튼 바인딩을 바꿉니다. [Valve 기본 키 설정](https://github.com/SteamTracking/GameTracking-CS2/blob/980913a311f4f425dc4fdd2f01571d135aa04472/game/csgo/cfg/user_keys_default.vcfg#L49-L55)

## 세션 전환 시간

| 항목 | 집계 기준 |
| --- | --- |
| `All attempts` | 모든 사격 중 해당 전환으로 분류된 발. 이동 중·공중 사격도 포함하며 언더랩·오버랩 평균은 ms로 표시 |
| `Valid C-strafe` | `PERFECT STOP` 또는 `GOOD STOP`이면서 `PERFECT`, `UNDERLAP`, `OVERLAP` 전환을 완료한 발. 명중 여부와 관계없이 집계 |
| `Hit C-strafe` | 유효 카운터 스트레이프를 한 발 중 연습 봇의 몸이나 머리에 명중한 발. 한 발에서 여러 피해 이벤트가 발생해도 한 번 집계 |

유효 사격과 명중한 유효 사격은 언더랩·오버랩의 횟수와 평균을 틱과 ms로 표시합니다. 틱의 평균을 먼저 내고 `15.625 ms/틱`으로 환산합니다. 표본이 없으면 평균은 `—`로 표시합니다.

플레이어별 평균은 `!hud` 메뉴에서 확인할 수 있습니다. `ADVANCED`를 켜면 메뉴를 닫고 움직이는 동안에도 통계를 볼 수 있습니다. Hammer에서 `wt_stats`를 배치하면 최근 사격자의 세 집계가 맵에도 표시됩니다. 벽면 텍스트의 용량이 부족하면 전환 통계부터 표시합니다. 글자 위치, 방향과 크기는 Hammer에서 정하고, 내용은 스크립트가 사격과 세션 초기화에 맞춰 갱신합니다.

## 벽면 그래프

벽면 그래프는 `point_template`으로 복제한 `prop_dynamic` 모델을 회전하고 크기를 조절해 선과 막대를 그립니다. 스크립트는 선분의 양 끝에 맞춰 길이를 정하고, 칸 간격 안에 들어오는 폭의 모델을 고릅니다. 축 숫자와 범례는 `point_worldtext`로 표시합니다. [Valve의 모델 복제 예제](https://github.com/SteamTracking/GameTracking-CS2/blob/980913a311f4f425dc4fdd2f01571d135aa04472/content/csgo_addons/cs_script_demo/maps/scripts/chess.js#L3517-L3538) · [Valve의 모델 크기 조절 예제](https://github.com/SteamTracking/GameTracking-CS2/blob/980913a311f4f425dc4fdd2f01571d135aa04472/content/csgo_addons/cs_script_demo/maps/scripts/mdlchange.js#L17-L62)

### Hammer 배치

`point_worldtext`인 `wt_speed_graph`와 `wt_timing_histogram`을 각각 표시할 벽에 두고 글자가 플레이어 쪽을 향하게 합니다. 각 그래프에 `info_target` 세 개를 배치하고 Hammer의 **Object Properties → Name**에 아래 이름을 입력합니다. 왼쪽과 오른쪽은 플레이어가 벽을 바라보는 방향을 기준으로 합니다.

플레이어가 사격 위치에서 벽을 정면으로 바라봤을 때, 그래프가 차지할 직사각형에 세 점을 찍습니다. `_br`은 `_bl`에서 오른쪽으로 240유닛, `_tl`은 `_bl`에서 위로 120유닛 떨어진 곳에 둡니다. Hammer의 월드 좌표에서 위는 `Z` 증가 방향입니다.

```text
        _tl ●────────────────────────┐
            │     그래프 영역        │
        _bl ●────────────────────────● _br
```

| 그래프 | 왼쪽 아래 | 오른쪽 아래 | 왼쪽 위 |
| --- | --- | --- | --- |
| 속도 | `wt_speed_graph_bl` | `wt_speed_graph_br` | `wt_speed_graph_tl` |
| 전환 | `wt_timing_histogram_bl` | `wt_timing_histogram_br` | `wt_timing_histogram_tl` |

세 점을 벽보다 몇 유닛 앞의 같은 평면에 둡니다. 어두운 단색 배경에서 선과 라벨이 잘 보입니다.

### 모델 설치와 컴파일

아래 PowerShell은 저장소 폴더에서 실행합니다. 설치 경로나 애드온 이름이 다르면 첫 두 줄을 바꿉니다. Workshop Tools를 연 상태에서 실행하고, `Game` 애드온 경로에 `strip_0.vmdl_c`부터 `strip_13.vmdl_c`까지 생성됐는지 확인합니다. [Workshop ResourceCompiler 실행 예](https://github.com/skink52/cs2mapping/blob/159a520b09371d4d2d62d020457290e087114a68/scripts/build_maps.ps1#L149-L160)

```powershell
$cs2Path = 'C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive'
$addonName = 'cstrafe_practice'
$addonContent = Join-Path $cs2Path "content\csgo_addons\$addonName"
$resourceCompiler = Join-Path $cs2Path 'game\bin\win64\resourcecompiler.exe'

npm run build
if ($LASTEXITCODE -ne 0) { throw 'TypeScript bundle build failed' }
New-Item -ItemType Directory -Force -Path "$addonContent\models", "$addonContent\materials", "$addonContent\maps\scripts" | Out-Null
Copy-Item -Recurse -Force '.\models\*' "$addonContent\models"
Copy-Item -Recurse -Force '.\materials\*' "$addonContent\materials"
Copy-Item -Force '.\maps\scripts\main.js' "$addonContent\maps\scripts\main.js"
& $resourceCompiler -r -i ("$addonContent\materials\cstrafe_practice\graph\strip.vmat" -replace '\\', '/') -nop4
if ($LASTEXITCODE -ne 0) { throw 'Graph material compile failed' }
& $resourceCompiler -r -i ("$addonContent\models\cstrafe_practice\graph\strip_*.vmdl" -replace '\\', '/') -nop4
if ($LASTEXITCODE -ne 0) { throw 'Graph model compile failed' }
```

### 두 그래프가 공유하는 모델 템플릿

벽면의 `wt_*` 엔티티, 모서리 기준점, `cs_graph_label`과 `cs_graph_label_template`을 재사용합니다. 사격 구역 밖에 아래 두 엔티티를 한 세트 배치합니다.

| 이름 | 클래스 | Hammer 설정 |
| --- | --- | --- |
| `cs_graph_model` | `prop_dynamic` | **World Model** `models/cstrafe_practice/graph/strip_8.vmdl`, **Collisions** `Not Solid`, **Start Disabled** `Yes` |
| `cs_graph_model_template` | `point_template` | **Template 1** `cs_graph_model`, **Asynchronous Spawn** `No`, **Don't remove template entities**와 **Preserve entity names** 해제 |

맵을 저장하고 `F9`로 빌드해 실행한 뒤, 한 발 쏘거나 A/D 전환을 합니다. VConsole의 `native graph entities ready (Hammer prop model template)`는 복제본을 벽면에 배치했다는 뜻입니다. 모델을 로드하는 동안에는 문자 그래프가 표시됩니다. Workshop에 게시할 때는 스크립트가 고르는 14개 모델과 재질이 패키지에 포함됐는지 확인합니다. 컴파일러가 맵의 직접 참조만 수집한다면 사격 구역 밖의 비활성 `prop_dynamic`에 각 모델을 참조시켜 의존성을 명시할 수 있습니다.

### 기존 로프 템플릿

`cs_graph_model_template`이 없는 기존 맵에서는 아래 로프 템플릿을 사용합니다. 모델 템플릿과 기존 로프 템플릿을 모두 배치한 맵은 모델 템플릿을 우선 사용합니다.

| 이름 | 클래스 | Hammer 설정 |
| --- | --- | --- |
| `cs_graph_line_start` | `move_rope` | **Next KeyFrame** `cs_graph_line_end`, **Width (1-64)** `1` |
| `cs_graph_line_end` | `keyframe_rope` | **Next KeyFrame** 비움, **Width (1-64)** `1` |
| `cs_graph_bar_start` | `move_rope` | **Next KeyFrame** `cs_graph_bar_end`, **Width (1-64)** `8` |
| `cs_graph_bar_end` | `keyframe_rope` | **Next KeyFrame** 비움, **Width (1-64)** `8` |
| `cs_graph_label` | `point_worldtext` | **Message**에 임시 글자 입력. **Horizontal Justify**와 **Vertical Justify**는 Center, **Draw Fullbright**는 Yes, **Start Enabled**는 No. 예시 글꼴 `Arial`, **Font Size** `20`, **World Units Per Pixel** `0.25` |
| `cs_graph_line_template` | `point_template` | **Template 1** `cs_graph_line_start`, **Template 2** `cs_graph_line_end` |
| `cs_graph_bar_template` | `point_template` | **Template 1** `cs_graph_bar_start`, **Template 2** `cs_graph_bar_end` |
| `cs_graph_label_template` | `point_template` | **Template 1** `cs_graph_label` |

네 로프 엔티티에서 **Type**을 `Rigid`, **Slack**을 `0`으로 설정하고 Spawnflags의 **Auto Resize**를 체크합니다. **Collide with world**, **Start Dangling**, **Breakable**, **Use Wind**는 `No`로 둡니다. **Rope Material**에는 기본 게임의 `cable/csgo_cable_tintable.vmat`을 지정할 수 있습니다. 선과 막대의 폭은 Hammer에서 설정하며, 표의 막대 폭 `8`은 가로 240유닛 벽면을 기준으로 합니다.

세 `point_template` 모두 **Asynchronous Spawn**을 No로 두고, Spawnflags의 **Don't remove template entities**와 **Preserve entity names (Don't do name fixup)**를 해제합니다. **Preserve entity names**를 해제해야 각 로프 복제본의 시작점에 같은 복제본의 끝점이 연결됩니다. [Valve의 `point_template` 정의](https://github.com/SteamTracking/GameTracking-CS2/blob/980913a311f4f425dc4fdd2f01571d135aa04472/game/core/base.fgd#L4130-L4183)

`npm run build`로 만든 `maps/scripts/main.js`를 애드온의 `content/csgo_addons/<addon_name>/maps/scripts/main.js`에 복사합니다. 맵을 저장하고 `F9`로 빌드해 실행한 뒤, 한 발 쏘거나 A/D 전환을 합니다. VConsole의 `native graph entities ready (Hammer rope templates)`는 스크립트가 로프와 라벨 복제본을 받아 배치했다는 뜻입니다. `using text fallback`이 출력되면 같은 줄에 적힌 템플릿 이름과 설정을 확인합니다.

`ForceSpawn returned` 뒤의 `클래스/이름` 목록을 위 배치표와 대조합니다. 복제본에는 `cs_graph_label_2`처럼 숫자 접미사가 붙을 수 있습니다. 한 번의 템플릿 복제에서 전체 이름이 같은 로프 끝점이 여럿 반환되면 스크립트가 같은 위치로 옮깁니다. 막대 시작점만 반환되면 `cs_graph_bar_end`의 **Name**과 클래스, `cs_graph_bar_template`의 **Template 2**, 시작점의 **Next KeyFrame**을 확인합니다. Hammer에서 각 원본 이름을 가진 엔티티는 하나씩 배치합니다. 로프 끝점에 이름 변경이 없다는 로그가 나오면 템플릿의 **Preserve entity names** 설정을 확인합니다.

### 표시 내용

- **속도**는 벽면에 최근 40틱, 화면 HUD에 최근 128틱의 수평 속도를 표시합니다. 오른쪽 `0`이 최신 샘플입니다. 속도는 매 틱 기록하며, `!hud`의 **Speed refresh (ticks)**에서 표시 갱신 간격을 `1`, `2`, `4`틱 중 선택합니다. 기본값은 `1`틱입니다. 64틱 기준으로 각각 초당 64·32·16회의 주기 갱신에 해당합니다. 연속 표본 사이를 선으로 연결하고 빠진 틱에서는 선을 끊습니다. 모든 연습 모드에서 기본 선은 흰색입니다. A/D 전환이 완료되면 두 키를 뗀 언더랩 구간은 노란색, 함께 누른 오버랩 구간은 붉은색으로 표시합니다. 이 색상은 HUD와 모델 기반 벽면 그래프에 적용됩니다. `Stop`은 `15 u/s` 정지 기준, `Accuracy`는 무기·스코프별 정확도 기준입니다. `X`는 빗나간 발, `O`는 연습 봇에 명중한 발, 짧은 세로 눈금은 반대 방향 키를 누른 틱입니다.
- **히스토그램**은 선택한 필터에 해당하는 A/D 전환의 타이밍을 표시합니다. 가운데 `PERFECT`는 0틱, 왼쪽 `OVERLAP`과 오른쪽 `UNDERLAP`은 `-7`부터 `+7`까지 1틱마다 한 막대를 사용합니다. 더 큰 편차는 양끝에 모이며 막대 위 숫자가 해당 구간의 정확한 횟수입니다. `!history` 또는 HUD 설정으로 최근 시도 범위를 바꿉니다.

벽면 그래프는 첫 활성 플레이어의 데이터로 시작합니다. 이후 전환·발사나 범위 설정을 한 플레이어가 벽면 그래프를 갱신합니다. 화면 오버레이는 플레이어별 데이터를 표시합니다. 속도 그래프를 일시정지하면 해당 플레이어의 HUD와 같은 플레이어의 데이터를 보여 주는 벽면 속도 그래프가 멈춥니다. 속도 기록과 히스토그램은 계속 갱신되며, 재개하면 최신 속도 구간이 표시됩니다. `!reset`은 해당 기록과 일시정지를 초기화하고 HUD, 범위, 갱신 간격 설정을 유지합니다. 레인 이동과 리스폰은 새 속도 추적을 시작합니다. 기준점이나 템플릿을 읽을 수 없으면 스크립트가 해당 벽면 `point_worldtext`를 활성화해 문자 그래프를 표시합니다.

## 판정 기준

- 사격 등급은 발사 이벤트의 수평 속도와 지면 상태를 사용합니다. 지상에서 `15 u/s` 이하는 `PERFECT STOP`, 무기별 한계 속도 이하는 `GOOD STOP`입니다. 한계는 무기 최대 이동 속도의 약 34%이며 줌 상태 AWP는 `34.0 u/s`입니다. 공중이나 사다리 위의 발사는 `FAIL (AIRBORNE)`입니다.
- 입력 전환은 직전 단일 A/D 입력 샘플의 속도가 `135.2 u/s` 이상일 때 추적합니다. `PERFECT`는 0틱, `UNDERLAP`은 두 키를 뗀 틱 수, `OVERLAP`은 두 키를 함께 누른 틱 수입니다. 입력 1틱은 `15.625 ms`입니다. 반대 키 없이 쏘거나 12틱을 기다리면 `COASTING`입니다. 원래 키로 돌아간 오버랩은 별도 중단 건수로 표시합니다.
- `PERFECT STOP` 또는 `GOOD STOP`으로 연습 봇의 머리를 맞히면 유효 명중입니다. 움직이며 맞힌 헤드샷은 경고를 표시합니다.

## 검증 범위

`npm test`는 무기별 속도 한계, 입력 전환의 틱 경계, 방향별 통계, 최근 시도 구간, 그래프 표시와 상태 스냅샷을 검증합니다. `npx tsc --noEmit`은 Valve 선언과의 타입 호환성을, `npm run build`는 단일 번들의 import 구성을 검사합니다.

Hammer 빌드 후에는 OPEN의 고정·스트레이프 전환, ANALYSIS의 좌우 출현과 명중 그래프, 사격 등급과 사운드, 피킹 시간, HUD 버튼의 커서 해제, Tools 리로드 뒤 통계 보존을 인게임에서 확인하세요. 맵 지형과 `.vmap` 제작, Workshop 게시에는 Valve Workshop Tools가 필요합니다.
