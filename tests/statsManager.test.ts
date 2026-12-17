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
  original.recordShot(shot(30), {
    type: "UNDERLAP",
    direction: "D->A",
    deltaTicks: 1,
    deltaMs: 16,
    counterPressTime: 16,
    timeToShotMs: 10,
  });
  original.recordValidHit();
  const restored = new StatsManager(JSON.parse(JSON.stringify(original.snapshot())));
  assert.deepEqual(restored.summary(), original.summary());
  assert.equal(restored.summary().validHits, 1);

  restored.reset();
  assert.deepEqual(restored.summary(), new StatsManager().summary());
  assert.equal(restored.summary().overall.avgSpeed2D, 0);
  assert.equal(restored.summary().overall.avgTimeToShotMs, null);
  assert.equal(original.summary().overall.shots, 1);
});
