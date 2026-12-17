import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeShot, isSuccessfulShot } from "../src/core/shotAnalyzer";

function shoot(speed: number, options: Partial<Parameters<typeof analyzeShot>[0]> = {}) {
  return analyzeShot({
    weaponName: "weapon_ak47",
    velocity: { x: speed, y: 0 },
    grounded: true,
    scoped: false,
    crouching: false,
    ...options,
  });
}

test("a stop at 15 u/s qualifies as perfect using horizontal speed", () => {
  const shot = shoot(0, { velocity: { x: -9, y: 12, z: 200 } });
  assert.equal(shot.speed2D, 15);
  assert.equal(shot.grade, "PERFECT_STOP");
  assert.equal(shoot(15.001).grade, "GOOD_STOP");
  assert.equal(shoot(0).grade, "PERFECT_STOP");
});

test("movement thresholds are inclusive for supported weapons and the fallback", () => {
  const thresholds: ReadonlyArray<readonly [string, number]> = [
    ["weapon_ak47", 73.1],
    ["weapon_m4a1", 76.5],
    ["weapon_m4a1_silencer", 76.5],
    ["weapon_awp", 68],
    ["weapon_ssg08", 78.2],
    ["weapon_deagle", 78.2],
    ["weapon_usp_silencer", 81.6],
    ["weapon_glock", 81.6],
    ["weapon_hkp2000", 81.6],
    ["weapon_galilar", 73.1],
    ["weapon_famas", 74.8],
    ["weapon_unlisted", 74.8],
  ];

  for (const [weaponName, threshold] of thresholds) {
    const atLimit = shoot(threshold, { weaponName });
    assert.ok(Math.abs(atLimit.threshold - threshold) < 1e-9, weaponName);
    assert.equal(atLimit.grade, "GOOD_STOP", weaponName);
    assert.equal(shoot(threshold + 0.001, { weaponName }).grade, "FAIL_MOVING", weaponName);
  }
});

test("the scoped AWP has a 34 u/s limit and crouching is recorded", () => {
  const weaponName = "weapon_awp";
  const scopedShot = shoot(34, { weaponName, scoped: true, crouching: true });
  assert.equal(scopedShot.grade, "GOOD_STOP");
  assert.equal(scopedShot.threshold, 34);
  assert.equal(scopedShot.scoped, true);
  assert.equal(scopedShot.crouching, true);
  assert.equal(shoot(34.001, { weaponName, scoped: true, crouching: true }).grade, "FAIL_MOVING");
  assert.equal(shoot(34.001, { weaponName }).grade, "GOOD_STOP");
  assert.equal(shoot(40, { weaponName: "weapon_ssg08", scoped: true }).grade, "GOOD_STOP");
});

test("airborne shots always fail even when stationary or crouched", () => {
  const stationaryAirborne = shoot(0, { grounded: false, crouching: true });
  assert.equal(stationaryAirborne.grade, "FAIL_AIRBORNE");
  assert.equal(stationaryAirborne.crouching, true);
  assert.equal(shoot(200, { grounded: false }).grade, "FAIL_AIRBORNE");
});

test("both stop grades count as successful shots", () => {
  assert.equal(isSuccessfulShot("PERFECT_STOP"), true);
  assert.equal(isSuccessfulShot("GOOD_STOP"), true);
  assert.equal(isSuccessfulShot("FAIL_MOVING"), false);
  assert.equal(isSuccessfulShot("FAIL_AIRBORNE"), false);
});
