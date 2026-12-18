import assert from "node:assert/strict";
import { test } from "node:test";
import { HISTORY_LIMIT_OPTIONS, isHistoryLimit, PracticeHistory } from "../src/core/practiceHistory";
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
