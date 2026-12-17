import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeShot } from "../src/core/shotAnalyzer";
import { StatsManager } from "../src/core/statsManager";

type ShotTransition = Parameters<StatsManager["recordShot"]>[1];
const noTransition: ShotTransition = {
  type: "NONE",
  direction: null,
  deltaTicks: 0,
  deltaMs: 0,
  counterPressTime: null,
  timeToShotMs: null,
};

function shot(speed: number, grounded = true) {
  return analyzeShot({
    weaponName: "weapon_ak47",
    velocity: { x: speed, y: 0 },
    grounded,
    scoped: false,
    crouching: false,
  });
}

test("session statistics keep A->D and D->A speeds, accuracy, and timing separate", () => {
  const stats = new StatsManager();
  stats.recordShot(shot(10), {
    type: "UNDERLAP",
    direction: "A->D",
    deltaTicks: 1,
    deltaMs: 16,
    counterPressTime: 16,
    timeToShotMs: 32,
  });
  stats.recordShot(shot(40), {
    type: "OVERLAP",
    direction: "D->A",
    deltaTicks: -2,
    deltaMs: -31,
    counterPressTime: 31,
    timeToShotMs: 64,
  });
  stats.recordShot(shot(100), {
    type: "UNDERLAP",
    direction: "A->D",
    deltaTicks: 3,
    deltaMs: 47,
    counterPressTime: 47,
    timeToShotMs: 96,
  });
  stats.recordShot(shot(0, false), { ...noTransition, type: "COASTING", direction: "D->A" });
  stats.recordShot(shot(30), noTransition);
  stats.recordShot(shot(5), {
    ...noTransition,
    type: "PERFECT",
    direction: "A->D",
    counterPressTime: 16,
    timeToShotMs: 16,
  });

  const { overall, directions } = stats.summary();
  const leftToRight = directions["A->D"];
  const rightToLeft = directions["D->A"];

  assert.equal(overall.shots, 6);
  assert.ok(Math.abs(overall.successRate - 400 / 6) < 1e-9);
  assert.ok(Math.abs(overall.gradePercent.PERFECT_STOP - 200 / 6) < 1e-9);
  assert.ok(Math.abs(overall.gradePercent.GOOD_STOP - 200 / 6) < 1e-9);
  assert.ok(Math.abs(overall.gradePercent.FAIL_MOVING - 100 / 6) < 1e-9);
  assert.ok(Math.abs(overall.gradePercent.FAIL_AIRBORNE - 100 / 6) < 1e-9);
  assert.equal(overall.avgSpeed2D, 185 / 6);
  assert.equal(overall.avgTimeToShotMs, 52);
  assert.deepEqual(overall.patternPercent, {
    PERFECT: 20,
    UNDERLAP: 40,
    OVERLAP: 20,
    COASTING: 20,
  });

  assert.equal(leftToRight.shots, 3);
  assert.ok(Math.abs(leftToRight.successRate - 200 / 3) < 1e-9);
  assert.equal(leftToRight.avgSpeed2D, 115 / 3);
  assert.equal(leftToRight.avgTimeToShotMs, 48);
  assert.equal(leftToRight.avgUnderlapMs, 31.5);
  assert.equal(leftToRight.avgOverlapMs, null);

  assert.equal(rightToLeft.shots, 2);
  assert.equal(rightToLeft.successRate, 50);
  assert.equal(rightToLeft.avgSpeed2D, 20);
  assert.equal(rightToLeft.avgTimeToShotMs, 64);
  assert.equal(rightToLeft.avgUnderlapMs, null);
  assert.equal(rightToLeft.avgOverlapMs, -31);
});

test("aborted overlaps count as shots without inflating completed switch statistics", () => {
  const stats = new StatsManager();
  stats.recordShot(shot(20), { ...noTransition, type: "ABORTED_OVERLAP", direction: "A->D" });
  stats.recordShot(shot(0), {
    ...noTransition,
    type: "PERFECT",
    direction: "A->D",
    counterPressTime: 0,
    timeToShotMs: 0,
  });

  const { overall, directions } = stats.summary();
  assert.equal(overall.shots, 2);
  assert.equal(overall.abortedOverlaps, 1);
  assert.equal(overall.patternPercent.PERFECT, 100);
  assert.equal(overall.patternPercent.OVERLAP, 0);
  assert.equal(overall.avgTimeToShotMs, 0);
  assert.equal(directions["A->D"].shots, 1);
});

test("valid counter-strafes count successful switches and average their signed tick delays", () => {
  const stats = new StatsManager();
  const completedGroups = [
    { type: "PERFECT", count: 40, deltaTicks: 0 },
    { type: "UNDERLAP", count: 15, deltaTicks: 1 },
    { type: "UNDERLAP", count: 15, deltaTicks: 2 },
    { type: "OVERLAP", count: 15, deltaTicks: -2 },
    { type: "OVERLAP", count: 15, deltaTicks: -3 },
  ] as const;

  for (const { type, count, deltaTicks } of completedGroups) {
    for (let index = 0; index < count; index++) {
      stats.recordShot(shot(index % 2 === 0 ? 0 : 30), {
        type,
        direction: index % 2 === 0 ? "A->D" : "D->A",
        deltaTicks,
        deltaMs: Math.sign(deltaTicks) * Math.round(Math.abs(deltaTicks) * 15.625),
        counterPressTime: 100,
        timeToShotMs: 25,
      });
    }
  }

  const expected = {
    perfectCount: 40,
    underlap: { count: 30, avgTicks: 1.5, avgMs: 23.4375 },
    overlap: { count: 30, avgTicks: -2.5, avgMs: -39.0625 },
  };
  assert.deepEqual(stats.summary().validCounterStrafes, expected);
  assert.equal(stats.summary().validHits, 0);

  stats.recordShot(shot(105), {
    type: "UNDERLAP",
    direction: "A->D",
    deltaTicks: 11,
    deltaMs: 172,
    counterPressTime: 100,
    timeToShotMs: 25,
  });
  stats.recordShot(shot(0, false), {
    ...noTransition,
    type: "PERFECT",
    direction: "D->A",
    counterPressTime: 100,
    timeToShotMs: 25,
  });
  stats.recordShot(shot(0), { ...noTransition, type: "COASTING", direction: "D->A" });
  stats.recordShot(shot(0), { ...noTransition, type: "ABORTED_OVERLAP", direction: "A->D" });
  stats.recordShot(shot(0), noTransition);

  assert.equal(stats.summary().overall.shots, 105);
  assert.deepEqual(stats.summary().validCounterStrafes, expected);
});

test("counter-strafe hit statistics require a successful switch and a target hit", () => {
  const stats = new StatsManager();
  const perfect: ShotTransition = {
    ...noTransition,
    type: "PERFECT",
    direction: "A->D",
    counterPressTime: 100,
    timeToShotMs: 25,
  };
  const underlap: ShotTransition = { ...perfect, type: "UNDERLAP", deltaTicks: 1, deltaMs: 16 };
  const lateUnderlap: ShotTransition = { ...underlap, deltaTicks: 3, deltaMs: 47 };
  const overlap: ShotTransition = {
    ...perfect,
    type: "OVERLAP",
    direction: "D->A",
    deltaTicks: -2,
    deltaMs: -31,
  };
  const coasting: ShotTransition = { ...noTransition, type: "COASTING", direction: "A->D" };
  const aborted: ShotTransition = { ...noTransition, type: "ABORTED_OVERLAP", direction: "D->A" };
  const attempts = [
    { result: shot(0), transition: perfect, hit: true },
    { result: shot(30), transition: underlap, hit: true },
    { result: shot(0), transition: lateUnderlap, hit: false },
    { result: shot(30), transition: overlap, hit: true },
    { result: shot(100), transition: overlap, hit: true },
    { result: shot(0, false), transition: perfect, hit: true },
    { result: shot(0), transition: coasting, hit: true },
    { result: shot(0), transition: aborted, hit: true },
    { result: shot(0), transition: noTransition, hit: true },
  ];
  for (const { result, transition, hit } of attempts) {
    stats.recordShot(result, transition);
    if (hit) stats.recordCounterStrafeHit(result, transition);
  }

  const expectedHits = {
    perfectCount: 1,
    underlap: { count: 1, avgTicks: 1, avgMs: 15.625 },
    overlap: { count: 1, avgTicks: -2, avgMs: -31.25 },
  };
  assert.equal(stats.summary().overall.shots, 9);
  assert.deepEqual(stats.summary().validCounterStrafes, {
    ...expectedHits,
    underlap: { count: 2, avgTicks: 2, avgMs: 31.25 },
  });
  assert.deepEqual(stats.summary().hitCounterStrafes, expectedHits);
  assert.equal(stats.summary().validHits, 0);

  stats.recordValidHit();
  assert.equal(stats.summary().validHits, 1);
  assert.deepEqual(stats.summary().hitCounterStrafes, expectedHits);
});

test("streaks break on either failure grade and retain the best run", () => {
  const stats = new StatsManager();
  stats.recordShot(shot(0), noTransition);
  stats.recordShot(shot(35), noTransition);
  stats.recordShot(shot(105), noTransition);
  assert.equal(stats.summary().overall.currentStreak, 0);
  assert.equal(stats.summary().overall.bestStreak, 2);

  stats.recordShot(shot(0), noTransition);
  assert.equal(stats.summary().overall.currentStreak, 1);
  stats.recordShot(shot(0, false), noTransition);
  assert.equal(stats.summary().overall.currentStreak, 0);
  assert.equal(stats.summary().overall.bestStreak, 2);
});

test("the recent speed average uses only the latest ten shots", () => {
  const stats = new StatsManager();
  for (let speed = 1; speed <= 12; speed++) stats.recordShot(shot(speed), noTransition);
  assert.equal(stats.summary().recentAvgSpeed2D, 7.5);
  assert.equal(stats.summary().overall.avgSpeed2D, 6.5);
});

test("session statistics survive JSON serialization and reset independently", () => {
  const original = new StatsManager();
  const result = shot(30);
  const transition: ShotTransition = {
    type: "UNDERLAP",
    direction: "D->A",
    deltaTicks: 1,
    deltaMs: 16,
    counterPressTime: 16,
    timeToShotMs: 10,
  };
  original.recordShot(result, transition);
  original.recordCounterStrafeHit(result, transition);
  original.recordValidHit();
  const restored = new StatsManager(JSON.parse(JSON.stringify(original.snapshot())));
  assert.deepEqual(restored.summary(), original.summary());
  assert.equal(restored.summary().validHits, 1);
  assert.deepEqual(restored.summary().validCounterStrafes.underlap, {
    count: 1,
    avgTicks: 1,
    avgMs: 15.625,
  });
  assert.deepEqual(restored.summary().hitCounterStrafes, restored.summary().validCounterStrafes);

  restored.reset();
  assert.deepEqual(restored.summary(), new StatsManager().summary());
  assert.equal(restored.summary().overall.avgSpeed2D, 0);
  assert.equal(restored.summary().overall.avgTimeToShotMs, null);
  assert.deepEqual(restored.summary().validCounterStrafes, {
    perfectCount: 0,
    underlap: { count: 0, avgTicks: null, avgMs: null },
    overlap: { count: 0, avgTicks: null, avgMs: null },
  });
  assert.deepEqual(restored.summary().hitCounterStrafes, restored.summary().validCounterStrafes);
  assert.equal(original.summary().overall.shots, 1);
  assert.equal(original.summary().validCounterStrafes.underlap.count, 1);
  assert.equal(original.summary().hitCounterStrafes.underlap.count, 1);
});

test("legacy snapshots keep session totals and start the new switch counters empty", () => {
  const original = new StatsManager();
  const perfectSwitch: ShotTransition = {
    ...noTransition,
    type: "PERFECT",
    direction: "A->D",
    counterPressTime: 100,
    timeToShotMs: 25,
  };
  const result = shot(20);
  original.recordShot(result, perfectSwitch);
  original.recordCounterStrafeHit(result, perfectSwitch);
  const legacySnapshot = original.snapshot();
  const emptySwitches = new StatsManager().summary().hitCounterStrafes;

  delete legacySnapshot.hitCounterStrafes;
  const restoredWithoutHits = new StatsManager(legacySnapshot);
  assert.equal(restoredWithoutHits.summary().validCounterStrafes.perfectCount, 1);
  assert.deepEqual(restoredWithoutHits.summary().hitCounterStrafes, emptySwitches);

  delete legacySnapshot.validCounterStrafes;
  const restored = new StatsManager(legacySnapshot);
  assert.equal(restored.summary().overall.shots, 1);
  assert.equal(restored.summary().directions["A->D"].patternPercent.PERFECT, 100);
  assert.deepEqual(restored.summary().validCounterStrafes, emptySwitches);
  assert.deepEqual(restored.summary().hitCounterStrafes, emptySwitches);
  restored.recordShot(result, perfectSwitch);
  restored.recordCounterStrafeHit(result, perfectSwitch);
  assert.equal(restored.summary().overall.shots, 2);
  assert.equal(restored.summary().validCounterStrafes.perfectCount, 1);
  assert.equal(restored.summary().hitCounterStrafes.perfectCount, 1);
});
