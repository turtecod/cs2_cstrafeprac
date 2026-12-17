import assert from "node:assert/strict";
import { test } from "node:test";
import { PracticeHistory } from "../src/core/practiceHistory";
import { StrafeTracker, TICK_MS } from "../src/core/strafeTracker";

test("the history counts completed A/D switches without a shot", () => {
  const tracker = new StrafeTracker();
  const history = new PracticeHistory();
  const inputs = ["A", "D", "both", "D", "none", "none", "A", "both", "both", "D"];

  for (const [tick, keys] of inputs.entries()) {
    const complete = tracker.update({
      left: keys === "A" || keys === "both",
      right: keys === "D" || keys === "both",
      speed2D: 140,
      timeMs: tick * TICK_MS,
    });
    if (complete && complete.counterPressTime !== null) {
      history.recordAttempt(complete.deltaTicks, complete.counterPressTime / TICK_MS, tick);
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
    history.recordAttempt(deltaTicks, tick, tick);
  }

  assert.deepEqual(history.recentAttempts(), attempts.slice(-10));
  assert.deepEqual(history.recentAttempts(3), attempts.slice(-3));
  assert.deepEqual(history.recentAttempts(16), attempts.slice(-16));
  assert.deepEqual(history.recentAttempts(500), attempts.slice(-200));
});

test("the speed trace freezes after eight post ticks while pre-roll keeps collecting", () => {
  const history = new PracticeHistory();
  const threshold = 73.1;
  for (let tick = 1; tick <= 50; tick++) history.recordSample(tick, tick * 2, threshold);

  history.recordAttempt(-2, 48, 50);
  for (let tick = 51; tick <= 57; tick++) {
    assert.equal(history.recordSample(tick, tick * 2, threshold), false);
  }
  assert.equal(history.recordSample(58, 116, threshold), true);
  const firstCapture = history.speedTrace();
  assert.deepEqual(firstCapture, {
    startTick: 19,
    endTick: 58,
    threshold,
    samples: Array.from({ length: 40 }, (_, index) => ({ tick: index + 19, speed: (index + 19) * 2 })),
    counterTicks: [48],
    shots: [],
  });

  for (let tick = 59; tick <= 90; tick++) {
    assert.equal(history.recordSample(tick, tick * 2, threshold), false);
  }
  assert.deepEqual(history.speedTrace(), firstCapture);

  history.recordShot(90, 25, 34, false);
  const nextCapture = history.speedTrace();
  assert.equal(nextCapture?.startTick, 59);
  assert.equal(nextCapture?.endTick, 98);
  assert.equal(nextCapture?.threshold, 34);
  assert.equal(nextCapture?.samples.length, 32);
  assert.deepEqual(nextCapture?.samples[0], { tick: 59, speed: 118 });
  assert.deepEqual(nextCapture?.shots, [{ tick: 90, speed: 25, hit: false }]);
  assert.deepEqual(nextCapture?.counterTicks, []);
});

test("reloading an active capture preserves its samples and leaves independent history", () => {
  const original = new PracticeHistory();
  original.recordSample(10, 145, 73.1);
  original.recordAttempt(0, 10, 10);
  original.recordShot(11, 12, 73.1, true);
  original.recordSample(11, 145, 73.1);
  const restored = new PracticeHistory(JSON.parse(JSON.stringify(original.snapshot())));

  assert.deepEqual(restored.recentAttempts(), [0]);
  assert.deepEqual(restored.speedTrace(), original.speedTrace());
  assert.equal(restored.recordSample(19, 50, 73.1), true);
  assert.deepEqual(restored.speedTrace()?.samples.at(-1), { tick: 19, speed: 50 });
  assert.deepEqual(original.speedTrace()?.samples.at(-1), { tick: 11, speed: 145 });

  original.resetSpeed();
  assert.equal(original.speedTrace(), null);
  assert.deepEqual(original.recentAttempts(), [0]);
  assert.deepEqual(restored.speedTrace()?.shots, [{ tick: 11, speed: 12, hit: true }]);
});
