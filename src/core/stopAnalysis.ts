import { PERFECT_STOP_SPEED } from "./shotAnalyzer";

export const STOP_ANALYSIS_PRE_TICKS = 32;
export const STOP_ANALYSIS_POST_TICKS = 12;

export interface StopSample {
  tick: number;
  x: number;
  y: number;
  left: boolean;
  right: boolean;
  grounded: boolean;
}

export type StopAnalysisKind =
  | "INSUFFICIENT"
  | "CLEAN"
  | "NO_CLEAR_EVIDENCE"
  | "UNDERLAP_SLOWDOWN"
  | "OVERLAP_SLOWDOWN"
  | "REVERSE_REBOUND"
  | "SUSTAINED_REVERSE"
  | "RELEASE_PLATEAU";

export interface StopAnalysis {
  readonly kind: StopAnalysisKind;
  readonly label: string;
  readonly detail: string;
}

type Input = "left" | "right" | "neutral" | "both";
type Direction = { x: number; y: number };
type Shot = { tick: number; speed: number; threshold: number };
type ProjectedSample = { input: Input; along: number; speed: number; aligned: boolean };

const results: Record<StopAnalysisKind, StopAnalysis> = {
  INSUFFICIENT: { kind: "INSUFFICIENT", label: "Insufficient data", detail: "Need consecutive grounded samples" },
  CLEAN: { kind: "CLEAN", label: "Clean stop", detail: "Counter-key braking brought speed down" },
  NO_CLEAR_EVIDENCE: { kind: "NO_CLEAR_EVIDENCE", label: "No clear pattern", detail: "No matching key and velocity pattern" },
  UNDERLAP_SLOWDOWN: { kind: "UNDERLAP_SLOWDOWN", label: "Underlap slowed braking", detail: "Speed fell faster after the key gap" },
  OVERLAP_SLOWDOWN: { kind: "OVERLAP_SLOWDOWN", label: "Overlap slowed braking", detail: "Speed fell faster after both keys were down" },
  REVERSE_REBOUND: { kind: "REVERSE_REBOUND", label: "Short reverse rebound", detail: "Crossed zero, released, then slowed" },
  SUSTAINED_REVERSE: { kind: "SUSTAINED_REVERSE", label: "Reverse key held", detail: "Accelerated back through zero" },
  RELEASE_PLATEAU: { kind: "RELEASE_PLATEAU", label: "Counter-key released early", detail: "Speed stayed above accuracy after release" },
};

export function analyzeStop(samples: readonly StopSample[], shot: Shot): StopAnalysis {
  if (!Number.isSafeInteger(shot.tick) || !Number.isFinite(shot.speed) || shot.speed < 0 ||
    !Number.isFinite(shot.threshold) || shot.threshold <= 0) return results.INSUFFICIENT;
  const { run, shotIndex } = groundedRun(samples, shot.tick);
  if (shotIndex < 3 || run.length - shotIndex < 4) return results.INSUFFICIENT;

  for (let before = shotIndex - 1; before >= Math.max(2, shotIndex - 20); before--) {
    const from = inputOf(run[before]!);
    if (from !== "left" && from !== "right") continue;
    if (inputOf(run[before + 1]!) === from) continue;
    const direction = approachDirection(run.slice(before - 2, before + 1), from);
    if (!direction) continue;

    const frames = run.map((sample) => project(sample, direction));
    const opposite = from === "left" ? "right" : "left";
    const delay = frames[before + 1]!.input;
    let reverseStart = before + 1;
    if (delay === "neutral" || delay === "both") reverseStart = runEnd(frames, reverseStart, delay);
    if (frames[reverseStart]?.input !== opposite || reverseStart - shotIndex > 6) continue;
    const reverseEnd = runEnd(frames, reverseStart, opposite);
    if (shotIndex >= reverseEnd + 6) continue;

    const stopped = reversePattern(frames, reverseStart, reverseEnd);
    const release = releasePlateau(frames, reverseStart, reverseEnd, shotIndex, shot);
    const slowed = delayedBraking(frames, before, reverseStart, reverseEnd);
    const kind = stopped ?? release ?? slowed;
    if (kind) return results[kind];
    if (cleanStop(frames, reverseStart, reverseEnd, shotIndex, shot)) return results.CLEAN;
    break;
  }

  return results.NO_CLEAR_EVIDENCE;
}

function groundedRun(samples: readonly StopSample[], shotTick: number): { run: StopSample[]; shotIndex: number } {
  const byTick = new Map<number, StopSample>();
  for (const sample of samples) {
    if (Number.isSafeInteger(sample.tick)) byTick.set(sample.tick, sample);
  }
  const run: StopSample[] = [];
  let first = shotTick;
  while (first > shotTick - STOP_ANALYSIS_PRE_TICKS && usable(byTick.get(first - 1))) first--;
  for (let tick = first; tick <= shotTick + STOP_ANALYSIS_POST_TICKS; tick++) {
    const sample = byTick.get(tick);
    if (!usable(sample)) break;
    run.push(sample);
  }
  return { run, shotIndex: shotTick - first };
}

function usable(sample: StopSample | undefined): sample is StopSample {
  return sample?.grounded === true && Number.isFinite(sample.x) && Number.isFinite(sample.y);
}

function inputOf({ left, right }: StopSample): Input {
  if (left && right) return "both";
  if (left) return "left";
  return right ? "right" : "neutral";
}

function approachDirection(samples: readonly StopSample[], from: Input): Direction | null {
  if (!samples.every((sample) => inputOf(sample) === from)) return null;
  const x = samples.reduce((sum, sample) => sum + sample.x, 0);
  const y = samples.reduce((sum, sample) => sum + sample.y, 0);
  const length = Math.hypot(x, y);
  if (length < 60 * samples.length) return null;
  const direction = { x: x / length, y: y / length };
  const motion = samples.map((sample) => project(sample, direction));
  return motion.every(({ along, aligned }) => aligned && along >= 45) ? direction : null;
}

function project(sample: StopSample, { x, y }: Direction): ProjectedSample {
  // Preserve direction through zero and reject changes dominated by motion across the approach.
  const along = sample.x * x + sample.y * y;
  const across = Math.abs(sample.x * y - sample.y * x);
  return {
    input: inputOf(sample),
    along,
    speed: Math.hypot(sample.x, sample.y),
    aligned: across <= Math.max(10, Math.abs(along) * 0.35),
  };
}

function runEnd(frames: readonly ProjectedSample[], start: number, input: Input): number {
  let end = start;
  while (frames[end]?.input === input) end++;
  return end;
}

function reversePattern(
  frames: readonly ProjectedSample[], start: number, end: number,
): "REVERSE_REBOUND" | "SUSTAINED_REVERSE" | undefined {
  const brakingStart = Math.max(0, start - 1);
  const nearStop = frames.findIndex(({ speed }, index) =>
    index >= brakingStart && index < end && speed <= PERFECT_STOP_SPEED);
  if (nearStop < 0 || !frames.slice(brakingStart, nearStop + 1).every(({ aligned }) => aligned)) return;

  const reverseMotion = frames.findIndex(({ along }, index) => index > nearStop && index < end && along <= -8);
  if (reverseMotion < 0 || !frames.slice(nearStop + 1, reverseMotion).every(({ aligned, speed }) =>
    aligned && speed <= PERFECT_STOP_SPEED)) return;
  const reversed = frames.slice(reverseMotion, end);
  if (!reversed.every(({ aligned, along }) => aligned && along <= -8)) return;
  const peak = Math.min(...reversed.map(({ along }) => along));
  if (reversed.length >= 4 && peak <= -38 && reversed.at(-1)!.along <= -30) return "SUSTAINED_REVERSE";
  if (end - nearStop - 1 > 5 || reversed.length > 4 || peak > -12) return;

  const recovery = frames.slice(end, end + 3);
  if (recovery.length < 3 || !recovery.every(({ input, aligned, along }) =>
    input === "neutral" && aligned && along <= 0 && along >= peak - 3)) return;
  if (recovery.at(-1)!.along >= peak + 5) return "REVERSE_REBOUND";
}

function releasePlateau(
  frames: readonly ProjectedSample[], start: number, end: number, shotIndex: number, shot: Shot,
): "RELEASE_PLATEAU" | undefined {
  if (end - start < 2 || shotIndex < end || shot.speed <= shot.threshold) return;
  const neutralEnd = runEnd(frames, end, "neutral");
  if (shotIndex >= neutralEnd || neutralEnd - end < 4) return;
  const braking = frames.slice(start - 1, end);
  const plateau = frames.slice(end, Math.min(neutralEnd, Math.max(end + 4, shotIndex + 1)));
  const first = braking[0]!;
  const last = braking.at(-1)!;
  const brakingRate = (first.along - last.along) / (end - start);
  if (!braking.every(({ aligned, along }) => aligned && along > shot.threshold) || brakingRate < 7) return;
  if (!plateau.every(({ aligned, along, speed }) => aligned && along > 0 && speed > shot.threshold)) return;
  if (plateau.some(({ along }, index) => along > frames[end + index - 1]!.along + 3)) return;
  const releaseRate = Math.max(0, last.along - plateau.at(-1)!.along) / plateau.length;
  if (releaseRate <= brakingRate * 2 / 3 && brakingRate - releaseRate >= 4) return "RELEASE_PLATEAU";
}

function cleanStop(frames: readonly ProjectedSample[], start: number, end: number, shotIndex: number, shot: Shot): boolean {
  if (shot.speed > Math.min(shot.threshold, PERFECT_STOP_SPEED) || shotIndex <= start || shotIndex >= end + 3) return false;
  const before = frames[start - 1]!;
  const lastBraking = frames[Math.min(shotIndex, end - 1)]!;
  if (lastBraking.speed > PERFECT_STOP_SPEED + 5 || before.along - lastBraking.along < 20 || before.along < 30) return false;
  return frames[shotIndex]!.speed <= PERFECT_STOP_SPEED + 5 &&
    frames.slice(start - 1, shotIndex + 1).every(({ aligned, along }) => aligned && along >= -8) &&
    frames.slice(end, shotIndex + 1).every(({ input }) => input === "neutral");
}

function delayedBraking(
  frames: readonly ProjectedSample[], before: number, start: number, end: number,
): "UNDERLAP_SLOWDOWN" | "OVERLAP_SLOWDOWN" | undefined {
  const delayedTicks = start - before - 1;
  if (delayedTicks < 2 || end - start < 2) return;
  const after = Math.min(end - 1, start + 3);
  const evidence = frames.slice(before, after + 1);
  if (!evidence.every(({ aligned }) => aligned)) return;
  const initial = frames[before]!.along;
  const beforeReverse = frames[start - 1]!.along;
  if (beforeReverse < 30) return;
  const delayRate = Math.max(0, initial - beforeReverse) / delayedTicks;
  const reverseRate = (beforeReverse - Math.max(0, frames[after]!.along)) / (after - start + 1);
  if (reverseRate < 7 || reverseRate - delayRate < 4 || delayRate > reverseRate * 0.65) return;
  return frames[before + 1]!.input === "neutral" ? "UNDERLAP_SLOWDOWN" : "OVERLAP_SLOWDOWN";
}
