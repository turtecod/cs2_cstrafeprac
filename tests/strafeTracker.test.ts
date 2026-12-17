import assert from "node:assert/strict";
import { test } from "node:test";
import { StrafeTracker } from "../src/core/strafeTracker";

type Keys = "A" | "D" | "both" | "none";
const tickMs = 1000 / 64;

function sample(tracker: StrafeTracker, tick: number, keys: Keys, speed2D = 140): void {
  tracker.update({
    left: keys === "A" || keys === "both",
    right: keys === "D" || keys === "both",
    speed2D,
    timeMs: tick * tickMs,
  });
}

test("a same-tick switch qualifies at the minimum eligible speed", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "A", 135.2);
  sample(tracker, 1, "D", 110);

  assert.deepEqual(tracker.consumeShot(2 * tickMs), {
    type: "PERFECT",
    direction: "A->D",
    deltaTicks: 0,
    deltaMs: 0,
    counterPressTime: tickMs,
    timeToShotMs: tickMs,
  });
  assert.equal(tracker.consumeShot(2 * tickMs).type, "NONE");
});

test("a microtap below 135.2 u/s does not register a transition", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "D", 135.199);
  sample(tracker, 1, "A", 140);

  assert.equal(tracker.consumeShot(2 * tickMs).type, "NONE");
});

test("one and two empty ticks give positive underlap in both directions", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "D");
  sample(tracker, 1, "none");
  sample(tracker, 2, "A");

  assert.deepEqual(tracker.consumeShot(3 * tickMs), {
    type: "UNDERLAP",
    direction: "D->A",
    deltaTicks: 1,
    deltaMs: 16,
    counterPressTime: 2 * tickMs,
    timeToShotMs: tickMs,
  });

  sample(tracker, 3, "none");
  sample(tracker, 4, "none");
  sample(tracker, 5, "D");
  const transition = tracker.consumeShot(5 * tickMs);
  assert.equal(transition.type, "UNDERLAP");
  assert.equal(transition.direction, "A->D");
  assert.equal(transition.deltaTicks, 2);
  assert.equal(transition.deltaMs, 31);
  assert.equal(transition.timeToShotMs, 0);
});

test("overlap uses the first counter-key press and reports negative delay", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "D");
  sample(tracker, 1, "both");
  sample(tracker, 2, "both");
  sample(tracker, 3, "A");

  assert.deepEqual(tracker.consumeShot(4 * tickMs), {
    type: "OVERLAP",
    direction: "D->A",
    deltaTicks: -2,
    deltaMs: -31,
    counterPressTime: tickMs,
    timeToShotMs: 3 * tickMs,
  });
});

test("releasing the counter-key first aborts overlap", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "A");
  sample(tracker, 1, "both");
  sample(tracker, 2, "A");

  const transition = tracker.consumeShot(2 * tickMs);
  assert.equal(transition.type, "ABORTED_OVERLAP");
  assert.equal(transition.direction, "A->D");
  assert.equal(transition.timeToShotMs, null);

  sample(tracker, 3, "D");
  assert.equal(tracker.consumeShot(3 * tickMs).type, "PERFECT");
});

test("firing during an empty interval records coasting immediately", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "D");
  sample(tracker, 1, "none", 100);

  assert.deepEqual(tracker.consumeShot(tickMs), {
    type: "COASTING",
    direction: "D->A",
    deltaTicks: 0,
    deltaMs: 0,
    counterPressTime: null,
    timeToShotMs: null,
  });
  sample(tracker, 2, "A");
  assert.equal(tracker.consumeShot(2 * tickMs).type, "NONE");
});

test("twelve neutral ticks end the attempt as coasting before a late counter-key", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "A");
  for (let tick = 1; tick <= 12; tick++) sample(tracker, tick, "none", 0);
  sample(tracker, 13, "D", 0);

  const transition = tracker.consumeShot(13 * tickMs);
  assert.equal(transition.type, "COASTING");
  assert.equal(transition.direction, "A->D");
});

test("hot reload preserves a pending overlap through serialization", () => {
  const tracker = new StrafeTracker();
  sample(tracker, 0, "A");
  sample(tracker, 1, "both");

  const restored = new StrafeTracker(JSON.parse(JSON.stringify(tracker.snapshot())));
  sample(restored, 2, "D");
  const transition = restored.consumeShot(2 * tickMs);
  assert.equal(transition.type, "OVERLAP");
  assert.equal(transition.deltaTicks, -1);
  assert.equal(transition.deltaMs, -16);
  assert.equal(transition.counterPressTime, tickMs);
});
