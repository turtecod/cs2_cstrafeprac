import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HISTOGRAM_FILTERS,
  HISTORY_LIMIT_OPTIONS,
  HUD_SPEED_WINDOW_TICKS,
  SPEED_WINDOW_TICKS,
  isHistogramFilter,
  isHistoryLimit,
  PracticeHistory,
  sliceSpeedTrace,
} from "../src/core/practiceHistory";
import { StrafeTracker, TICK_MS } from "../src/core/strafeTracker";

test("the history counts completed A/D switches without a shot", () => {
  const tracker = new StrafeTracker();
  const history = new PracticeHistory();
  const inputs = ["A", "D", "both", "D", "none", "none", "A", "both", "both", "D"];

  for (const [tick, keys] of inputs.entries()) {
    history.recordSample(tick, 140);
    const complete = tracker.update({
      left: keys === "A" || keys === "both",
      right: keys === "D" || keys === "both",
      speed2D: 140,
      timeMs: tick * TICK_MS,
    });
    if (complete && complete.counterPressTime !== null) {
      history.recordAttempt(complete.deltaTicks, complete.counterPressTime / TICK_MS);
    }
  }

  assert.deepEqual(history.recentAttempts(), [0, 2, -2]);
  assert.deepEqual(history.speedTrace()?.counterTicks, [1, 6, 7]);
  assert.equal(tracker.consumeShot(10 * TICK_MS).type, "OVERLAP");
  assert.deepEqual(history.recentAttempts(), [0, 2, -2]);
});

test("histogram filters count distinct completed switches linked to firing and hitting", () => {
  const history = new PracticeHistory();
  history.recordAttempt(-2, 10, 12);
  history.recordAttempt(0, 20);
  history.recordAttempt(2, 30);
  history.recordAttempt(3, 40);

  history.recordAttemptResult(10, 11, true);
  history.recordAttemptResult(9, 30, true);
  assert.deepEqual(history.recentAttempts(30, "shots"), []);
  assert.deepEqual(history.recentAttempts(30, "hits"), []);

  history.recordAttemptResult(20, 20, false);
  history.recordAttemptResult(40, 41, true);
  history.recordAttemptResult(10, 12, false);
  history.recordAttemptResult(10, 13, true);
  history.recordAttemptResult(10, 13, true);
  history.recordAttemptResult(10, 14, false);

  assert.deepEqual(history.recentAttempts(), [-2, 0, 2, 3]);
  assert.deepEqual(history.recentAttempts(30, "shots"), [-2, 0, 3]);
  assert.deepEqual(history.recentAttempts(30, "hits"), [-2, 3]);
  assert.deepEqual(history.recentAttempts(2, "shots"), [0, 3]);
  assert.deepEqual(history.recentAttempts(1, "hits"), [3]);
  assert.deepEqual(history.recentAttempts(0.5, "hits"), []);
  assert.deepEqual(HISTOGRAM_FILTERS, ["all", "shots", "hits"]);
  assert.ok(HISTOGRAM_FILTERS.every(isHistogramFilter));
  assert.equal(isHistogramFilter("misses"), false);
});

test("old shots and hits remain available after they leave the recent All attempts", () => {
  const history = new PracticeHistory();
  for (let tick = 0; tick < 205; tick++) {
    history.recordAttempt(tick, tick);
    history.recordAttemptResult(tick, tick, tick % 2 === 0);
  }
  for (let tick = 205; tick < 410; tick++) history.recordAttempt(-1, tick);

  const restored = new PracticeHistory(JSON.parse(JSON.stringify(history.snapshot())));
  const expectedShots = Array.from({ length: 200 }, (_, index) => index + 5);
  const expectedHits = Array.from({ length: 103 }, (_, index) => index * 2);
  for (const state of [history, restored]) {
    assert.deepEqual(state.recentAttempts(5), [-1, -1, -1, -1, -1]);
    assert.deepEqual(state.recentAttempts(500, "shots"), expectedShots);
    assert.deepEqual(state.recentAttempts(500, "hits"), expectedHits);
    assert.deepEqual(state.recentAttempts(2, "hits"), [202, 204]);
  }

  restored.recordAttemptResult(409, 410, true);
  assert.deepEqual(restored.recentAttempts(2, "hits"), [204, -1]);
  assert.deepEqual(history.recentAttempts(2, "hits"), [202, 204]);
});

test("legacy numeric attempt snapshots restore All without guessing shots or hits", () => {
  const history = new PracticeHistory({
    attempts: [-2, 0, 4],
    samples: [],
    counterTicks: [5, 8, 14],
    shots: [{ tick: 15, speed: 0, hit: true }],
    threshold: null,
  });

  history.recordAttemptResult(14, 15, true);
  assert.deepEqual(history.recentAttempts(30, "all"), [-2, 0, 4]);
  assert.deepEqual(history.recentAttempts(30, "shots"), []);
  assert.deepEqual(history.recentAttempts(30, "hits"), []);
});

test("enlarging the recent window recovers stored attempts up to the retention limit", () => {
  const history = new PracticeHistory();
  const attempts = Array.from({ length: 203 }, (_, index) => index % 21 - 10);
  for (const [tick, deltaTicks] of attempts.entries()) {
    history.recordAttempt(deltaTicks, tick);
  }

  assert.deepEqual(history.recentAttempts(), attempts.slice(-30));
  assert.deepEqual(history.recentAttempts(3), attempts.slice(-3));
  assert.deepEqual(history.recentAttempts(16), attempts.slice(-16));
  assert.deepEqual(history.recentAttempts(500), attempts.slice(-200));
  assert.deepEqual(HISTORY_LIMIT_OPTIONS, [15, 30, 50, 100]);
  assert.ok(HISTORY_LIMIT_OPTIONS.every(isHistoryLimit));
  for (const invalid of [0, 10, 50.5, 200, Number.NaN]) assert.equal(isHistoryLimit(invalid), false);
});

test("the speed trace scrolls without actions and expires individual marks as they leave it", () => {
  const history = new PracticeHistory();
  const threshold = 73.1;
  assert.equal(history.speedTrace(), null);
  for (let tick = 1; tick <= 50; tick++) history.recordSample(tick, tick * 2, threshold);

  assert.deepEqual(history.speedTrace(), {
    startTick: 11,
    endTick: 50,
    threshold,
    samples: Array.from({ length: 40 }, (_, index) => ({ tick: index + 11, speed: (index + 11) * 2 })),
    counterTicks: [],
    shots: [],
    timingSpans: [],
  });

  history.recordAttempt(-2, 48);
  history.recordShot(51, 25, threshold, false);
  assert.equal(history.speedTrace()?.endTick, 50);
  assert.deepEqual(history.speedTrace()?.shots, []);

  history.recordSample(51, 102, 34);
  assert.equal(history.speedTrace()?.endTick, 51);
  assert.equal(history.speedTrace()?.threshold, 34);
  assert.deepEqual(history.speedTrace()?.counterTicks, [48]);
  assert.deepEqual(history.speedTrace()?.shots, [{ tick: 51, speed: 25, hit: false }]);

  history.recordShot(48, 17, threshold, true);
  assert.equal(history.speedTrace()?.threshold, 34);
  for (let tick = 52; tick <= 88; tick++) history.recordSample(tick, tick * 2, 34);
  assert.equal(history.speedTrace()?.startTick, 49);
  assert.deepEqual(history.speedTrace()?.counterTicks, []);
  assert.deepEqual(history.speedTrace()?.shots, [{ tick: 51, speed: 25, hit: false }]);
  history.recordSample(91, 182);
  assert.equal(history.speedTrace()?.threshold, null);
  assert.deepEqual(history.speedTrace()?.shots, []);
  assert.deepEqual(history.recentAttempts(), [-2]);
});

test("speed timing spans survive pause and snapshots, clip to the plot, and expire or reset", () => {
  const history = new PracticeHistory();
  const spans = [
    { kind: "underlap", startTick: 10, endTick: 13 },
    { kind: "overlap", startTick: 13, endTick: 15 },
  ] as const;
  for (let tick = 7; tick <= 15; tick++) history.recordSample(tick, 200);
  history.recordAttempt(3, 13, 15, spans);
  const frozen = history.speedTrace(HUD_SPEED_WINDOW_TICKS);
  assert.ok(frozen);
  assert.deepEqual(frozen.timingSpans, spans);
  assert.deepEqual(sliceSpeedTrace(frozen, 4).timingSpans, [{ ...spans[0], startTick: 12 }, spans[1]]);
  assert.deepEqual(sliceSpeedTrace(frozen, 1).timingSpans, []);

  const snapshot = JSON.parse(JSON.stringify(history.snapshot()));
  const restored = new PracticeHistory(snapshot);
  assert.deepEqual(restored.speedTrace(HUD_SPEED_WINDOW_TICKS), frozen);
  delete snapshot.timingSpans;
  assert.deepEqual(new PracticeHistory(snapshot).speedTrace()?.timingSpans, []);
  history.recordSample(15 + HUD_SPEED_WINDOW_TICKS, 0);
  assert.deepEqual(history.snapshot().timingSpans, []);
  assert.deepEqual(frozen.timingSpans, spans);
  restored.resetSpeed();
  restored.recordSample(16, 0);
  assert.deepEqual(restored.speedTrace()?.timingSpans, []);
  assert.deepEqual(restored.recentAttempts(), [3]);
});

test("reloading preserves rolling samples and ignores an older frozen capture", () => {
  const original = new PracticeHistory();
  original.recordSample(10, 145, 73.1);
  original.recordAttempt(0, 10);
  original.recordShot(11, 12, 73.1, true);
  original.recordSample(11, 145, 73.1);
  const legacy = {
    ...original.snapshot(),
    trace: { startTick: -20, endTick: 19, threshold: 34, samples: [], shots: [], counterTicks: [] },
  };
  const restored = new PracticeHistory(JSON.parse(JSON.stringify(legacy)));

  assert.deepEqual(restored.recentAttempts(), [0]);
  assert.deepEqual(restored.speedTrace(), original.speedTrace());
  restored.recordSample(19, 50, 73.1);
  assert.equal(restored.speedTrace()?.endTick, 19);
  assert.deepEqual(restored.speedTrace()?.samples.at(-1), { tick: 19, speed: 50 });
  assert.deepEqual(original.speedTrace()?.samples.at(-1), { tick: 11, speed: 145 });

  original.resetSpeed();
  assert.equal(original.speedTrace(), null);
  assert.deepEqual(original.recentAttempts(), [0]);
  assert.deepEqual(restored.speedTrace()?.shots, [{ tick: 11, speed: 12, hit: true }]);
});

test("the wide HUD capture keeps 128 ticks and can be clipped to the compact wall graph", () => {
  const history = new PracticeHistory();
  for (let tick = 1; tick <= 150; tick++) {
    history.recordSample(tick, tick);
    if ([22, 23, 110, 111].includes(tick)) {
      history.recordAttempt(0, tick);
      history.recordShot(tick, tick, 73, true);
    }
  }

  const wide = history.speedTrace(HUD_SPEED_WINDOW_TICKS);
  assert.ok(wide);
  assert.equal(wide.startTick, 23);
  assert.equal(wide.endTick, 150);
  assert.equal(wide.samples.length, 128);
  assert.deepEqual(wide.counterTicks, [23, 110, 111]);
  assert.deepEqual(wide.shots.map(({ tick }) => tick), [23, 110, 111]);

  const wall = sliceSpeedTrace(wide, SPEED_WINDOW_TICKS);
  assert.deepEqual(wall, history.speedTrace());
  assert.equal(wall.samples.length, 40);
  assert.deepEqual(wall.counterTicks, [111]);
  assert.deepEqual(wall.shots.map(({ tick }) => tick), [111]);
  assert.deepEqual(new PracticeHistory(history.snapshot()).speedTrace(HUD_SPEED_WINDOW_TICKS), wide);
});
