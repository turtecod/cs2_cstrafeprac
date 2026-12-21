import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeStop, type StopSample } from "../src/core/stopAnalysis";

type Frame = readonly [input: "A" | "D" | "AD" | "-", velocity: number, across?: number];

function makeSamples(frames: readonly Frame[], mirror = false): StopSample[] {
  return frames.map(([input, velocity, across = 0], index) => ({
    tick: 100 + index,
    x: 0.8 * velocity - 0.6 * across,
    y: 0.6 * velocity + 0.8 * across,
    left: input.includes(mirror ? "D" : "A"),
    right: input.includes(mirror ? "A" : "D"),
    grounded: true,
  }));
}

function analyze(samples: readonly StopSample[], index: number, threshold = 75) {
  const frame = samples.find(({ tick }) => tick === 100 + index);
  assert.ok(frame);
  return analyzeStop(samples, { tick: frame.tick, speed: Math.hypot(frame.x, frame.y), threshold });
}

const approach: Frame[] = [["A", 112], ["A", 115], ["A", 116]];
const reversal: Frame[] = [
  ["D", 99], ["D", 80], ["D", 60], ["D", 38], ["D", 21], ["D", 8],
];

test("underlap and overlap need measured braking to strengthen when the opposite key acts alone", () => {
  for (const [input, kind] of [["-", "UNDERLAP_SLOWDOWN"], ["AD", "OVERLAP_SLOWDOWN"]] as const) {
    const delayed: Frame[] = [[input, 114], [input, 112], [input, 110]];
    for (const mirror of [false, true]) {
      const samples = makeSamples([...approach, ...delayed, ...reversal], mirror);
      assert.equal(analyze(samples, 4).kind, kind);
      assert.equal(analyze(samples, 7).kind, kind);
    }
  }

  const noRelativeSlowdown = makeSamples([
    ...approach, ["-", 102], ["-", 88], ["-", 74],
    ["D", 64], ["D", 56], ["D", 48], ["D", 40], ["D", 32], ["D", 24],
  ]);
  assert.equal(analyze(noRelativeSlowdown, 7).kind, "NO_CLEAR_EVIDENCE");
});

test("reversing across zero briefly and releasing is distinct from sustained reverse movement", () => {
  const throughZero: Frame[] = [["D", 94], ["D", 71], ["D", 51], ["D", 29], ["D", 12], ["D", -3], ["D", -9], ["D", -23]];
  const rebound = makeSamples([...approach, ...throughZero, ["-", -21], ["-", -18], ["-", -16], ["-", -15]]);
  const sustained = makeSamples([...approach, ...throughZero, ["D", -41], ["D", -56], ["D", -72], ["D", -88]]);
  assert.equal(analyze(rebound, 10).kind, "REVERSE_REBOUND");
  assert.equal(analyze(sustained, 10).kind, "SUSTAINED_REVERSE");

  const noReverseInput = rebound.map((sample) => ({ ...sample, left: false, right: false }));
  assert.equal(analyze(noReverseInput, 10).kind, "NO_CLEAR_EVIDENCE");
});

test("an early counter-key release requires an above-accuracy plateau at the shot", () => {
  const braking: Frame[] = [...approach, ["D", 100], ["D", 88], ["D", 83]];
  const plateau = makeSamples([...braking, ["-", 82], ["-", 81], ["-", 80], ["-", 79], ["-", 78], ["-", 77]]);
  assert.equal(analyze(plateau, 8).kind, "RELEASE_PLATEAU");
  assert.equal(analyze(plateau, 5).kind, "NO_CLEAR_EVIDENCE");
  assert.equal(analyze(plateau, 8, 85).kind, "NO_CLEAR_EVIDENCE");

  const stillDecelerating = makeSamples([
    ...braking, ["-", 80], ["-", 70], ["-", 60], ["-", 51], ["-", 44], ["-", 39],
  ]);
  assert.equal(analyze(stillDecelerating, 6).kind, "NO_CLEAR_EVIDENCE");
});

test("early release allows ground friction but needs a slower positive-direction velocity decline", () => {
  const strongCounterBrake: Frame[] = [
    ["A", 205], ["A", 207], ["A", 207], ["D", 184], ["D", 162], ["D", 141],
  ];
  const friction = makeSamples([
    ...strongCounterBrake, ["-", 130], ["-", 120], ["-", 111], ["-", 103], ["-", 97], ["-", 92], ["-", 86],
  ]);
  assert.equal(analyze(friction, 7).kind, "RELEASE_PLATEAU");

  const continuousBraking = makeSamples([
    ["A", 192], ["A", 191], ["A", 190], ["D", 176], ["D", 162], ["D", 148],
    ["-", 134], ["-", 120], ["-", 106], ["-", 92], ["-", 78], ["-", 64], ["-", 50],
  ]);
  assert.equal(analyze(continuousBraking, 7).kind, "NO_CLEAR_EVIDENCE");
  const changedDirection = makeSamples([
    ...strongCounterBrake, ["-", -130], ["-", -120], ["-", -111], ["-", -103], ["-", -97], ["-", -92],
  ]);
  assert.equal(analyze(changedDirection, 7).kind, "NO_CLEAR_EVIDENCE");
});

test("a low-speed shot qualifies as clean only after evidence of counter-key braking", () => {
  const stationary = makeSamples(Array.from({ length: 9 }, () => ["-", 0]));
  assert.equal(analyze(stationary, 5).kind, "NO_CLEAR_EVIDENCE");

  const justReleasedMovement = makeSamples([
    ...approach, ["-", 91], ["-", 62], ["-", 38], ["-", 12], ["-", 8], ["-", 7], ["-", 6],
  ]);
  assert.equal(analyze(justReleasedMovement, 6).kind, "NO_CLEAR_EVIDENCE");

  const cleanBrake = makeSamples([...approach, ...reversal, ["-", 8], ["-", 7], ["-", 6], ["-", 5]]);
  assert.equal(analyze(cleanBrake, 8).kind, "CLEAN");
  assert.equal(analyze(cleanBrake, 9).kind, "CLEAN");
});

test("an off-axis turn and tiny sign fluctuation do not qualify as reverse movement", () => {
  const turned = makeSamples([
    ...approach, ["D", 90, 50], ["D", 62, 52], ["D", 22, 49], ["D", -10, 42],
    ["D", -31, 41], ["D", -46, 50], ["D", -55, 55], ["D", -70, 60],
  ]);
  assert.equal(analyze(turned, 7).kind, "NO_CLEAR_EVIDENCE");
  const noise = makeSamples([
    ...approach, ["D", 90], ["D", 60], ["D", 34], ["D", 12], ["D", -3],
    ["-", -4], ["-", -3], ["-", -2], ["-", 0],
  ]);
  assert.equal(analyze(noise, 7).kind, "CLEAN");
});

test("grounded samples that do not cover the shot leave the cause insufficient", () => {
  const samples = makeSamples([...approach, ...reversal, ["-", 8], ["-", 7], ["-", 6]]);
  assert.equal(analyze(samples, 8).kind, "CLEAN");
  assert.equal(analyze(samples.slice(0, 10), 8).kind, "INSUFFICIENT");
  assert.equal(analyze(samples.filter(({ tick }) => tick !== 107), 8).kind, "INSUFFICIENT");
  const airborne = samples.map((sample) => ({ ...sample, grounded: sample.tick !== 108 }));
  assert.equal(analyze(airborne, 8).kind, "INSUFFICIENT");
  assert.equal(analyzeStop(samples, { tick: 108, speed: NaN, threshold: 75 }).kind, "INSUFFICIENT");
});
