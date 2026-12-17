import { SHOT_GRADES, isSuccessfulShot, type ShotGrade, type ShotResult } from "./shotAnalyzer";
import { STRAFE_PATTERNS, type Direction, type ShotTransition, type StrafePattern } from "./strafeTracker";

const RECENT_SHOTS = 10;

interface StatsBucket {
  shots: number;
  grades: Record<ShotGrade, number>;
  patterns: Record<StrafePattern, number>;
  abortedOverlaps: number;
  speedSum: number;
  underlapMsSum: number;
  overlapMsSum: number;
  timeToShotMsSum: number;
  timedShots: number;
  currentStreak: number;
  bestStreak: number;
}

export interface StatsSnapshot {
  overall: StatsBucket;
  directions: Record<Direction, StatsBucket>;
  recentSpeeds: number[];
  validHits: number;
}

export interface StatsBucketSummary {
  shots: number;
  successfulShots: number;
  attempts: number;
  successRate: number;
  gradePercent: Record<ShotGrade, number>;
  patternPercent: Record<StrafePattern, number>;
  abortedOverlaps: number;
  avgUnderlapMs: number | null;
  avgOverlapMs: number | null;
  avgSpeed2D: number;
  avgTimeToShotMs: number | null;
  currentStreak: number;
  bestStreak: number;
}

export interface StatsSummary {
  overall: StatsBucketSummary;
  directions: Record<Direction, StatsBucketSummary>;
  recentAvgSpeed2D: number;
  validHits: number;
}

export class StatsManager {
  private data: StatsSnapshot;

  constructor(snapshot?: StatsSnapshot) {
    this.data = snapshot ? copySnapshot(snapshot) : emptySnapshot();
  }

  recordShot(shot: ShotResult, transition: ShotTransition): void {
    const { overall, directions, recentSpeeds } = this.data;
    recordInBucket(overall, shot, transition);
    if (transition.direction && transition.type !== "NONE" && transition.type !== "ABORTED_OVERLAP") {
      recordInBucket(directions[transition.direction], shot, transition);
    }

    recentSpeeds.push(shot.speed2D);
    if (recentSpeeds.length > RECENT_SHOTS) recentSpeeds.shift();
  }

  recordValidHit(): void {
    this.data.validHits++;
  }

  reset(): void {
    this.data = emptySnapshot();
  }

  summary(): StatsSummary {
    const { overall, directions, recentSpeeds, validHits } = this.data;
    return {
      overall: summarize(overall),
      directions: {
        "A->D": summarize(directions["A->D"]),
        "D->A": summarize(directions["D->A"]),
      },
      recentAvgSpeed2D: average(recentSpeeds.reduce((sum, speed) => sum + speed, 0), recentSpeeds.length) ?? 0,
      validHits,
    };
  }

  snapshot(): StatsSnapshot {
    return copySnapshot(this.data);
  }
}

function emptyBucket(): StatsBucket {
  return {
    shots: 0,
    grades: { PERFECT_STOP: 0, GOOD_STOP: 0, FAIL_MOVING: 0, FAIL_AIRBORNE: 0 },
    patterns: { PERFECT: 0, UNDERLAP: 0, OVERLAP: 0, COASTING: 0 },
    abortedOverlaps: 0,
    speedSum: 0,
    underlapMsSum: 0,
    overlapMsSum: 0,
    timeToShotMsSum: 0,
    timedShots: 0,
    currentStreak: 0,
    bestStreak: 0,
  };
}

function emptySnapshot(): StatsSnapshot {
  return {
    overall: emptyBucket(),
    directions: { "A->D": emptyBucket(), "D->A": emptyBucket() },
    recentSpeeds: [],
    validHits: 0,
  };
}

function copyBucket(bucket: StatsBucket): StatsBucket {
  return { ...bucket, grades: { ...bucket.grades }, patterns: { ...bucket.patterns } };
}

function copySnapshot({ overall, directions, recentSpeeds, validHits }: StatsSnapshot): StatsSnapshot {
  return {
    overall: copyBucket(overall),
    directions: {
      "A->D": copyBucket(directions["A->D"]),
      "D->A": copyBucket(directions["D->A"]),
    },
    recentSpeeds: [...recentSpeeds],
    validHits,
  };
}

function recordInBucket(bucket: StatsBucket, shot: ShotResult, transition: ShotTransition): void {
  bucket.shots++;
  bucket.grades[shot.grade]++;
  bucket.speedSum += shot.speed2D;
  bucket.currentStreak = isSuccessfulShot(shot.grade) ? bucket.currentStreak + 1 : 0;
  bucket.bestStreak = Math.max(bucket.bestStreak, bucket.currentStreak);

  const { type, deltaMs, timeToShotMs } = transition;
  if (type === "NONE") return;
  if (type === "ABORTED_OVERLAP") {
    bucket.abortedOverlaps++;
    return;
  }

  bucket.patterns[type]++;
  if (type === "UNDERLAP") bucket.underlapMsSum += deltaMs;
  if (type === "OVERLAP") bucket.overlapMsSum += deltaMs;
  if (timeToShotMs !== null) {
    bucket.timeToShotMsSum += timeToShotMs;
    bucket.timedShots++;
  }
}

function summarize(bucket: StatsBucket): StatsBucketSummary {
  const successfulShots = bucket.grades.PERFECT_STOP + bucket.grades.GOOD_STOP;
  const attempts = STRAFE_PATTERNS.reduce((sum, pattern) => sum + bucket.patterns[pattern], 0);
  return {
    shots: bucket.shots,
    successfulShots,
    attempts,
    successRate: percentage(successfulShots, bucket.shots),
    gradePercent: percentages(SHOT_GRADES, bucket.grades, bucket.shots),
    patternPercent: percentages(STRAFE_PATTERNS, bucket.patterns, attempts),
    abortedOverlaps: bucket.abortedOverlaps,
    avgUnderlapMs: average(bucket.underlapMsSum, bucket.patterns.UNDERLAP),
    avgOverlapMs: average(bucket.overlapMsSum, bucket.patterns.OVERLAP),
    avgSpeed2D: average(bucket.speedSum, bucket.shots) ?? 0,
    avgTimeToShotMs: average(bucket.timeToShotMsSum, bucket.timedShots),
    currentStreak: bucket.currentStreak,
    bestStreak: bucket.bestStreak,
  };
}

function percentage(count: number, total: number): number {
  return total === 0 ? 0 : count / total * 100;
}

function percentages<Key extends string>(
  keys: readonly Key[], counts: Record<Key, number>, total: number,
): Record<Key, number> {
  return Object.fromEntries(keys.map((key) => [key, percentage(counts[key], total)])) as Record<Key, number>;
}

function average(sum: number, count: number): number | null {
  return count === 0 ? null : sum / count;
}
