import { Instance, type CSPlayerPawn, type Entity } from "cs_script/point_script";

type Position = ReturnType<Entity["GetAbsOrigin"]>;
type LateralAxis = Pick<Position, "x" | "y">;
type StrafeDirection = -1 | 1;

export interface PeekBoundary {
  origin: Position;
  forwardX: number;
  forwardY: number;
}

export interface LateralMotion {
  goal: number | null;
  speed: number;
  resumeAt: number;
  lastUpdate: number;
  nextDirection: StrafeDirection | null;
}

const minimumDepth = 32;
const strafeRadius = 32;
const zeroVelocity = { x: 0, y: 0, z: 0 };

export function makePeekBoundary(origin: Position, yaw: number): PeekBoundary | undefined {
  if (![origin.x, origin.y, yaw].every(Number.isFinite)) return undefined;
  const radians = yaw * Math.PI / 180;
  return { origin, forwardX: Math.cos(radians), forwardY: Math.sin(radians) };
}

function depth(boundary: PeekBoundary, position: Position): number {
  return (position.x - boundary.origin.x) * boundary.forwardX +
    (position.y - boundary.origin.y) * boundary.forwardY;
}

export function isPeekBotSpot(boundary: PeekBoundary, position: Position): boolean {
  const distance = depth(boundary, position);
  return Number.isFinite(distance) && distance >= minimumDepth - 0.000001;
}

export function startLateralMotion(time: number): LateralMotion {
  return { goal: null, speed: 0, resumeAt: time + Math.random() * 0.3, lastUpdate: time, nextDirection: null };
}

export function advancePeekMotion(
  pawn: CSPlayerPawn,
  home: Position,
  boundary: PeekBoundary,
  motion: LateralMotion,
  time: number,
): void {
  advanceLateralMotion(pawn, home, { x: -boundary.forwardY, y: boundary.forwardX }, motion, time, boundary);
}

export function advanceLateralMotion(
  pawn: CSPlayerPawn,
  home: Position,
  axis: LateralAxis,
  motion: LateralMotion,
  time: number,
  boundary?: PeekBoundary,
): void {
  const elapsed = Math.min(1 / 16, time - motion.lastUpdate);
  motion.lastUpdate = time;
  if (elapsed <= 0 || time < motion.resumeAt) return;

  const start = pawn.GetAbsOrigin();
  if (boundary && !isPeekBotSpot(boundary, start)) return;
  const dx = start.x - home.x;
  const dy = start.y - home.y;
  const offset = dx * axis.x + dy * axis.y;
  // OPEN's facing and sideways direction change as the trainee moves.
  const across = dx * axis.y - dy * axis.x;
  const extent = boundary ? strafeRadius : Math.sqrt(Math.max(0, strafeRadius ** 2 - across ** 2));
  if (Math.abs(offset) > extent + 0.000001) return;

  if (motion.goal === null) {
    const direction = motion.nextDirection ?? (Math.random() < 0.5 ? -1 : 1);
    const distance = 14 + Math.random() * 24;
    const goal = clampOffset(offset + direction * distance, extent);
    motion.goal = Math.abs(goal - offset) >= 8 ? goal : clampOffset(offset - direction * distance, extent);
    motion.speed = 65 + Math.random() * 45;
  }

  const remainder = clampOffset(motion.goal, extent) - offset;
  if (Math.abs(remainder) < 0.000001) {
    finishLeg(motion, time, null);
    return;
  }
  const distanceThisTick = Math.min(Math.abs(remainder), motion.speed * elapsed);
  const nextOffset = clampOffset(offset + Math.sign(remainder) * distanceThisTick, extent);
  const step = nextOffset - offset;
  const end = { x: start.x + axis.x * step, y: start.y + axis.y * step, z: start.z };
  const trace = Instance.TracePlayer({ player: pawn, start, end });
  if (trace.didHit || trace.startedInSolid) {
    finishLeg(motion, time, remainder < 0 ? 1 : -1);
    return;
  }
  pawn.Move({ position: end, velocity: zeroVelocity });
  if (distanceThisTick === Math.abs(remainder)) finishLeg(motion, time, null);
}

function clampOffset(offset: number, extent: number): number {
  return Math.max(-extent, Math.min(extent, offset));
}

function finishLeg(motion: LateralMotion, time: number, nextDirection: StrafeDirection | null): void {
  motion.goal = null;
  motion.resumeAt = time + 0.1 + Math.random() * 0.25;
  motion.nextDirection = nextDirection;
}
