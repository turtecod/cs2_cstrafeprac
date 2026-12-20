# Hammer에서 PEEK 레인 연결

기존 `spawn_lane_peek`을 연습 시작점으로 사용합니다. 가변 벽에는 플레이어와 가까워지거나 멀어지는 축 하나를 두고, 벽에 난 개구부의 셔터는 그 축과 직각으로 움직이게 합니다. 벽을 가까이 두었을 때부터 가장 멀리 보냈을 때까지 연습자와 봇의 이동 구역을 분리합니다.

## 고정 경계와 봇 위치

```text
연습자 · 사격 버튼 | Player Clip | Near ← 벽 이동 범위 → Far | peek_bot_boundary → 봇 위치 · T 스폰
```

1. 벽의 가장 가까운 위치보다 플레이어 쪽에 월드 지오메트리로 **Player Clip** 면을 만듭니다. `materials/tools/toolsplayerclip.vmat`을 사용하고 바닥부터 천장까지, 한쪽 고정 벽에서 반대쪽 고정 벽까지 이어 붙입니다. 벽, 셔터와 봇이 움직이는 범위는 모두 클립 반대편에 둡니다. 이 클립이 보행 경계를 유지하고 총알은 개구부를 지날 수 있습니다. [Valve 클립 구분](https://github.com/SteamTracking/GameTracking-CS2/blob/cce7bf1f190144c1c08fb0fe75fd3c9514f2637f/game/core/base.fgd#L11-L15) · [CS2 충돌 설정](https://github.com/SteamTracking/GameTracking-CS2/blob/cce7bf1f190144c1c08fb0fe75fd3c9514f2637f/game/csgo/pak01_dir/scripts/collision_properties.txt#L77-L84)
2. 가장 멀리 이동한 벽보다 봇 쪽에 `info_target`인 `peek_bot_boundary`를 배치합니다. 마커의 yaw를 벽에서 봇 구역 안쪽을 바라보도록 맞춥니다.
3. 모든 `bot_peek_spot`과 T 스폰을 이 마커가 향하는 쪽에 배치합니다. 봇 마커는 모두 `info_teleport_destination`으로 만들고 **Name**을 똑같이 `bot_peek_spot`으로 지정합니다. 각 마커를 경계에서 수평으로 32유닛 이상 안쪽에 두고, 서로 128유닛 이상 간격을 둡니다. **Strafe**에서는 봇이 배치점에서 경계와 평행하게 최대 좌우 32유닛씩 움직이므로 그 경로에 여유 공간을 둡니다.
4. 목표 봇 수만큼 `info_player_terrorist`를 봇 구역에 배치해 활성화합니다. `info_player_counterterrorist`는 연습자 쪽에 따로 배치합니다. 라운드가 시작되면 실제 스폰에서도 양쪽이 분리되어 있는지 확인합니다.

## 벽과 셔터

| Name | Class | Hammer 배치 |
| --- | --- | --- |
| `peek_wall` | `func_movelinear` 한 개 | 벽 모양과 개구부를 만들고 벽을 **Near** 위치에 놓습니다. **Move Direction (Pitch Yaw Roll)**을 봇 구역 쪽으로, **Move Distance**를 **Near**에서 **Far**까지의 거리로 설정합니다. |
| `peek_gap` | `func_movelinear` 한 개 이상 | 셔터를 개구부의 **Narrow** 위치에 놓고 **Parent**를 `peek_wall`로 설정합니다. **Move Direction (Pitch Yaw Roll)**과 **Move Distance**로 **Wide**까지의 이동을 정합니다. 양쪽 셔터를 쓰면 두 이동 방향이 개구부 중앙에서 서로 멀어지도록 맞춥니다. |

두 엔티티 종류에서 **Not Solid** 플래그를 끕니다. **Authored position**은 **Closed position (position = 0)**, **Start Position**은 `0`으로 둡니다. **Speed**에는 양의 이동 속도를 지정하고 **Block Damage**는 `0`으로 둡니다. 스크립트는 **Near** / **Narrow**에 `SetPosition 0`, **Mid**에 `SetPosition 0.5`, **Far** / **Wide**에 `SetPosition 1`을 보냅니다. 벽과 셔터는 해당 위치까지 이동합니다. [Valve `func_movelinear` 정의](https://github.com/SteamTracking/GameTracking-CS2/blob/cce7bf1f190144c1c08fb0fe75fd3c9514f2637f/game/core/base.fgd#L2811-L2850)

예를 들어 **Narrow**의 폭을 12유닛으로 만들고 셔터 한 장을 벽을 따라 16유닛 이동시키면, 개구부 폭은 12·20·28유닛이 됩니다. 세 거리에서 벽의 양끝이 고정 측벽과 맞물리는지 확인해, 개구부 외에 옆으로 사선이 열리는 곳이 없는지 점검합니다.

## 사격 버튼

기존 `cs_practice_script`를 대상으로 다음 출력이 연결된 `func_button` 네 개를 연습자 쪽에 둡니다. 버튼은 명확히 구분하고 봇을 향한 평소 사격선 밖에 배치합니다.

| 기능 | Output | Target entity | Target input | Parameter |
| --- | --- | --- | --- | --- |
| 벽 가까이 | `OnPressed` | `cs_practice_script` | `RunScriptInput` | `peek_distance_nearer` |
| 벽 멀리 | `OnPressed` | `cs_practice_script` | `RunScriptInput` | `peek_distance_farther` |
| 개구부 좁게 | `OnPressed` | `cs_practice_script` | `RunScriptInput` | `peek_gap_narrower` |
| 개구부 넓게 | `OnPressed` | `cs_practice_script` | `RunScriptInput` | `peek_gap_wider` |

**Flags**에서 **Don't move**와 **Damage Activates**를 켜고 **Use Activates**, **Touch Activates**, **Toggle**, **Non-solid**를 끕니다. **Delay Before Reset (-1 stay)**은 `0.25`초처럼 짧은 양수로 둡니다. 출력 지연은 `0`, **Fire once only**는 해제합니다. 각 버튼의 **Damage Filter**에 **Damage type**이 **BULLET**인 `filter_damage_type`을 연결하면 총알만 버튼을 활성화합니다. [Valve 버튼 정의](https://github.com/SteamTracking/GameTracking-CS2/blob/cce7bf1f190144c1c08fb0fe75fd3c9514f2637f/game/core/base.fgd#L2997-L3055) · [피해 유형 필터](https://github.com/SteamTracking/GameTracking-CS2/blob/cce7bf1f190144c1c08fb0fe75fd3c9514f2637f/game/core/base.fgd#L4376-L4392) · [`RunScriptInput`](https://github.com/SteamTracking/GameTracking-CS2/blob/cce7bf1f190144c1c08fb0fe75fd3c9514f2637f/game/csgo/csgo.fgd#L1689-L1694)

## 인게임 확인

1. 빌드한 `maps/scripts/main.js`와 `panorama/`를 애드온의 같은 상대 경로에 복사한 뒤 Hammer에서 **F9 → Build**합니다. 연습자와 봇을 분리하는 Player Clip을 걷기·점프·웅크린 채 이동으로 먼저 점검합니다.
2. CT로 들어가 `!hud`에서 **PEEK**를 고른 뒤 `!hud`를 다시 열면 **PEEK Settings**에서 **Wall distance**, **Gap width**, **PEEK bots**, **Bot movement**를 설정할 수 있습니다. **HUD Settings**로 기존 HUD 설정을 엽니다. 벽 거리와 개구부 폭을 각각 세 단계로 바꾸고, 바깥쪽 사격 버튼도 쏴서 한 단계씩 같은 설정이 움직이는지 확인합니다.
3. 세 거리 모두에서 개구부 뒤 봇이 보일 때 총알이 통과하고 `Peek … ms`가 첫 발에 표시되는지 확인합니다. 몸을 숨겼다가 다시 나오면 새 측정이 시작되어야 합니다. 벽과 셔터를 움직인 후에도 플레이어가 이동 경계를 넘을 수 없는지 점검합니다.
4. 봇 수를 **1 / 5 / 10 / 20**으로 바꾸고 **Static**과 **Strafe**를 각각 확인합니다. 기본값은 한 명과 **Static**입니다. 유효한 `bot_peek_spot`이 부족하면 실제 봇 배치 수가 줄어듭니다. 20명을 쓰려면 서버에 CT 한 명과 봇 20명이 들어갈 슬롯이 필요합니다. 설정은 맵을 공유하는 모든 플레이어에게 적용됩니다. 다른 연습 모드로 바꾼 뒤 다시 PEEK로 돌아오거나 Tools에서 스크립트를 리로드해 선택이 유지되는지 확인합니다.

`bot_peek_spot`과 `peek_bot_boundary`가 모두 없는 기존 맵은 `bot_spot_4`에서 한 명을 고정 타겟으로 사용합니다. 새 이름을 하나라도 배치한 맵에서 유효한 경계나 봇 위치를 읽을 수 없으면 HUD에 확인할 마커가 표시되고 PEEK 봇 수가 0명이 됩니다.
