import { Instance, type CSPlayerPawn, type Entity } from "cs_script/point_script";

type Position = ReturnType<Entity["GetAbsOrigin"]>;
type StrafeDirection = -1 | 1;

export interface PeekBoundary {
  origin: Position;
  forwardX: number;
  forwardY: number;
}

export interface PeekMotion {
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

export function startPeekMotion(time: number): PeekMotion {
  return { goal: null, speed: 0, resumeAt: time + Math.random() * 0.3, lastUpdate: time, nextDirection: null };
}

export function advancePeekMotion(
  pawn: CSPlayerPawn,
  home: Position,
  boundary: PeekBoundary,
  motion: PeekMotion,
  time: number,
): void {
  const elapsed = Math.min(1 / 16, time - motion.lastUpdate);
  motion.lastUpdate = time;
  if (elapsed <= 0 || time < motion.resumeAt) return;

  const start = pawn.GetAbsOrigin();
  if (!isPeekBotSpot(boundary, start)) return;
  const tangentX = -boundary.forwardY;
  const tangentY = boundary.forwardX;
  const offset = (start.x - home.x) * tangentX + (start.y - home.y) * tangentY;
  if (Math.abs(offset) > strafeRadius + 0.000001) return;

  if (motion.goal === null) {
    const direction = motion.nextDirection ?? (Math.random() < 0.5 ? -1 : 1);
    const distance = 14 + Math.random() * 24;
    const goal = clampOffset(offset + direction * distance);
    motion.goal = Math.abs(goal - offset) >= 8 ? goal : clampOffset(offset - direction * distance);
    motion.speed = 65 + Math.random() * 45;
  }

  const remainder = motion.goal - offset;
  const distanceThisTick = Math.min(Math.abs(remainder), motion.speed * elapsed);
  const nextOffset = clampOffset(offset + Math.sign(remainder) * distanceThisTick);
  const step = nextOffset - offset;
  const end = { x: start.x + tangentX * step, y: start.y + tangentY * step, z: start.z };
  const trace = Instance.TracePlayer({ player: pawn, start, end });
  if (trace.didHit || trace.startedInSolid) {
    finishLeg(motion, time, remainder < 0 ? 1 : -1);
    return;
  }
  pawn.Move({ position: end, velocity: zeroVelocity });
  if (distanceThisTick === Math.abs(remainder)) finishLeg(motion, time, null);
}

function clampOffset(offset: number): number {
  return Math.max(-strafeRadius, Math.min(strafeRadius, offset));
}

function finishLeg(motion: PeekMotion, time: number, nextDirection: StrafeDirection | null): void {
  motion.goal = null;
  motion.resumeAt = time + 0.1 + Math.random() * 0.25;
  motion.nextDirection = nextDirection;
}
