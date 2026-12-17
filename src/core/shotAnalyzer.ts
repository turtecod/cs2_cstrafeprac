import { getAccuracyThreshold } from "../config/weapons";

export const SHOT_GRADES = [
  "PERFECT_STOP",
  "GOOD_STOP",
  "FAIL_MOVING",
  "FAIL_AIRBORNE",
] as const;

export type ShotGrade = typeof SHOT_GRADES[number];

export interface ShotSample {
  weaponName: string;
  velocity: { x: number; y: number; z?: number };
  grounded: boolean;
  scoped: boolean;
  crouching: boolean;
}

export interface ShotResult {
  weaponName: string;
  grounded: boolean;
  scoped: boolean;
  crouching: boolean;
  speed2D: number;
  threshold: number;
  grade: ShotGrade;
}

export const PERFECT_STOP_SPEED = 15;

export function analyzeShot({ velocity, ...sample }: ShotSample): ShotResult {
  const speed2D = Math.hypot(velocity.x, velocity.y);
  const threshold = getAccuracyThreshold(sample.weaponName, sample.scoped);
  let grade: ShotGrade;

  if (!sample.grounded) {
    grade = "FAIL_AIRBORNE";
  } else if (speed2D <= PERFECT_STOP_SPEED) {
    grade = "PERFECT_STOP";
  } else if (speed2D <= threshold) {
    grade = "GOOD_STOP";
  } else {
    grade = "FAIL_MOVING";
  }

  return { ...sample, speed2D, threshold, grade };
}

export function isSuccessfulShot(grade: ShotGrade): boolean {
  return grade === "PERFECT_STOP" || grade === "GOOD_STOP";
}
