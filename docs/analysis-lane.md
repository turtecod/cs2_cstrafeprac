# ANALYSIS 레인 Hammer 설정

플레이어가 A 또는 D로 이동하면 봇 한 명이 왼쪽이나 오른쪽 엄폐물에서 나옵니다. 봇이 멈춘 뒤 맞히면 HUD가 발사 앞뒤의 속도와 A/D 입력을 분석합니다.

## 1. 연습 레인과 엄폐 배치

1. 기존 OPEN과 별개로 평평한 방을 만들고 플레이어가 A/D로 달릴 공간을 확보합니다.
2. 플레이어 앞 왼쪽과 오른쪽에 각각 벽을 둡니다. `hide` 지점은 플레이어의 이동 구간에서 벽에 가려지고, `stop` 지점은 열린 사격 공간에서 보이도록 잡습니다.
3. 각 `hide`에서 같은 쪽 `stop`까지 봇이 직선으로 움직입니다. Hammer의 **Top** 뷰에서 두 점 사이에 벽이나 클립이 없는지 확인하고, 옆면 뷰에서 각 쌍의 높이를 같게 맞춥니다. 봇 몸통이 벽 모서리를 지나갈 여유를 둡니다.

```text
왼쪽 엄폐 뒤                                    오른쪽 엄폐 뒤
left_hide ───→ left_stop       right_stop ←─── right_hide

                     ↑ 플레이어 시선
          ← A    spawn_lane_analysis    D →
```

## 2. 위치 마커 만들기

Hammer 왼쪽의 **Entity Tool**(전구 아이콘)에서 `info_teleport_destination`을 선택해 다섯 개를 놓습니다. 각 엔티티의 **Object Properties → Name**에 아래 이름을 입력합니다.

| Name | 위치와 방향 |
| --- | --- |
| `spawn_lane_analysis` | 플레이어 시작점. 벽 두 곳과 사격 구간이 있는 쪽을 바라보게 배치 |
| `bot_analysis_left_hide` | 왼쪽 벽 뒤. 봇이 가려지는 위치 |
| `bot_analysis_left_stop` | 왼쪽 경로 끝. 봇이 멈춘 뒤 플레이어 쪽을 바라보게 배치 |
| `bot_analysis_right_hide` | 오른쪽 벽 뒤. 봇이 가려지는 위치 |
| `bot_analysis_right_stop` | 오른쪽 경로 끝. 봇이 멈춘 뒤 플레이어 쪽을 바라보게 배치 |

마커 다섯 개는 이동 위치입니다. 기존 맵의 CT/T 스폰과 HUD, `point_script` 연결을 사용합니다. 빌드한 `maps/scripts/main.js`와 `panorama/`를 애드온 폴더에 복사한 뒤 Hammer에서 **F9 → Build**를 실행합니다.

## 3. 인게임 확인

1. CT로 입장해서 `!mode analysis`를 입력하거나 `!hud`의 **ANALYSIS**를 누른 뒤 메뉴를 닫습니다.
2. `Move with A/D`가 보이면 A 또는 D로 속도를 내고, `Target moving`이 보이는 동안 출현 위치를 확인합니다. `Target path blocked`가 뜨면 VConsole의 `[Counter-Strafe] ANALYSIS … path blocked` 줄에서 막힌 쪽, 이동 시작 좌표, 충돌 노멀과 감지된 엔티티를 확인할 수 있습니다. `startedInSolid=true`이면 해당 위치에서 봇이 바닥이나 클립 등과 이미 겹치는지 확인합니다.
3. 봇이 `Target ready`에서 멈추면 카운터 스트레이프 후 쏩니다. 몸통과 머리 명중 모두 분석됩니다. 빗나가면 같은 봇에 다시 시도할 수 있습니다.
4. 명중 후 HUD 하단에 `CAPTURED` 속도 그래프와 결과가 표시됩니다. 그래프는 최근 128틱 구간에 명중과 발사 직후 기록을 포함합니다. 다음 명중에서 새 그래프로 바뀝니다. `!speedpause`나 기본 핑 버튼으로 실시간 속도 그래프로 돌아갈 수 있습니다. 봇은 짧은 대기 후 다시 양쪽 엄폐 중 한 곳을 고릅니다.

| HUD 결과 | 기록에서 확인한 변화 |
| --- | --- |
| `Underlap slowed braking` / `Overlap slowed braking` | 반대 키만 누르기 전, 두 키가 모두 떼어졌거나 겹친 동안의 초기 감속이 이후보다 느렸습니다. |
| `Short reverse rebound` | 거의 정지한 뒤 잠깐 역방향 속도가 생겼고 반대 키를 놓았습니다. |
| `Reverse key held` | 반대 키가 계속 눌린 상태에서 뚜렷한 역방향 속도가 이어졌습니다. |
| `Counter-key released early` | 반대 키를 뗀 뒤에도 무기의 정확도 한계보다 빠른 속도가 남아 있고, 감속이 약해졌습니다. |
| `Clean stop` | A/D로 방향을 전환해 발사 시 정지 기준인 `15 u/s` 이하에 도달했습니다. |

입력과 속도가 여러 설명에 걸치거나 지상 기록이 부족하면 HUD에 판정 근거가 부족하다고 표시합니다. 결과는 현재 멈춤 구간에서 가장 뚜렷한 패턴 하나를 표시합니다.
