import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SPEED_REFRESH_TICKS,
  SPEED_REFRESH_OPTIONS,
  isSpeedRefreshTicks,
  type SpeedTrace,
} from "../src/core/practiceHistory";
import { parseChatCommand } from "../src/game/chatCommands";
import { buildSpeedPlot } from "../src/ui/practiceGeometry";
import { formatSpeedGraph } from "../src/ui/practiceGraphs";

test("speed graph refresh accepts 1, 2, or 4 ticks and defaults to 4", () => {
  assert.deepEqual(SPEED_REFRESH_OPTIONS, [1, 2, 4]);
  assert.equal(DEFAULT_SPEED_REFRESH_TICKS, 4);
  assert.deepEqual([0, 1, 1.5, 2, 3, 4, 5, 8, NaN, Infinity].filter(isSpeedRefreshTicks), [1, 2, 4]);
});

test("the speed pause chat command requires the exact token after normalization", () => {
  assert.deepEqual(parseChatCommand("!speedpause"), { type: "speed-pause" });
  assert.deepEqual(parseChatCommand("  !SpeedPause  "), { type: "speed-pause" });
  for (const text of ["speedpause", "!speed pause", "!speedpaused", "!speedpause on"]) {
    assert.equal(parseChatCommand(text), undefined);
  }
});

test("both wall graphs mark paused titles and preserve the rest of the display", () => {
  const trace: SpeedTrace = {
    startTick: 110,
    endTick: 149,
    threshold: 76.5,
    samples: [{ tick: 147, speed: 100 }, { tick: 148, speed: 40 }, { tick: 149, speed: 15 }],
    counterTicks: [147],
    shots: [{ tick: 149, speed: 15, hit: true }],
  };
  for (const input of [null, trace]) {
    const live = buildSpeedPlot(input);
    const paused = buildSpeedPlot(input, true);
    const [title, ...labels] = live.labels;
    assert.ok(title);
    assert.deepEqual(paused.labels, [{ ...title, text: `${title.text} [PAUSED]` }, ...labels]);
    assert.deepEqual(paused.strokes, live.strokes);

    const [textTitle, ...body] = formatSpeedGraph(input).split("\n");
    assert.deepEqual(formatSpeedGraph(input, true).split("\n"), [`${textTitle} [PAUSED]`, ...body]);
  }
});
