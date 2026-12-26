import { Console, CSInputs, Instance, type CSPlayerPawn, type Entity } from "cs_script/point_script";
import { MIN_ATTEMPT_SPEED } from "../core/strafeTracker";

type Position = ReturnType<Entity["GetAbsOrigin"]>;
type Marker = { position: Position; angles: ReturnType<Entity["GetAbsAngles"]> };
export type AnalysisRoute = { hide: Marker; stop: Marker; duration: number };

type TrialState =
  | { kind: "hidden"; route: AnalysisRoute }
  | { kind: "waiting"; route: AnalysisRoute; startAt: number }
  | { kind: "moving"; route: AnalysisRoute; progress: number; lastUpdate: number; blocked: boolean }
  | { kind: "ready" }
  | { kind: "cooldown"; until: number };

const emergeSpeed = 115;
const zeroVelocity: Position = { x: 0, y: 0, z: 0 };

export function makeAnalysisRoute(hide: Marker, stop: Marker): AnalysisRoute | undefined {
  const distance = Math.hypot(stop.position.x - hide.position.x, stop.position.y - hide.position.y);
  if (!Number.isFinite(distance) || distance === 0 ||
    !Number.isFinite(hide.position.z) || stop.position.z !== hide.position.z) {
    return undefined;
  }
  return { hide, stop, duration: distance / emergeSpeed };
}

function isStrafing(pawn: CSPlayerPawn): boolean {
  if (pawn.IsInputPressed(CSInputs.LEFT) === pawn.IsInputPressed(CSInputs.RIGHT)) return false;
  const yaw = pawn.GetEyeAngles().yaw * Math.PI / 180;
  const { x, y } = pawn.GetAbsVelocity();
  return Math.abs(-Math.sin(yaw) * x + Math.cos(yaw) * y) >= MIN_ATTEMPT_SPEED;
}

export class AnalysisTrial {
  private state: TrialState | undefined;

  constructor(
    private readonly left: AnalysisRoute,
    private readonly right: AnalysisRoute,
  ) {}

  get ready(): boolean {
    return this.state?.kind === "ready";
  }

  get status(): string {
    switch (this.state?.kind) {
      case "hidden": return "Move with A/D";
      case "waiting": return "Target moving";
      case "moving": return this.state.blocked ? "Target path blocked" : "Target moving";
      case "ready": return "Target ready";
      case "cooldown": return "Resetting target";
      default: return "Waiting for target";
    }
  }

  clear(): void {
    this.state = undefined;
  }

  start(pawn: CSPlayerPawn): void {
    const route = Math.random() < 0.5 ? this.left : this.right;
    pawn.Teleport({ ...route.hide, velocity: zeroVelocity });
    pawn.SetEyeAngles(route.hide.angles);
    pawn.SetHealth(100);
    this.state = { kind: "hidden", route };
  }

  finish(time: number): boolean {
    if (!this.ready) return false;
    this.state = { kind: "cooldown", until: time + 0.4 + Math.random() * 0.35 };
    return true;
  }

  update(pawn: CSPlayerPawn, trainees: readonly CSPlayerPawn[], time: number): void {
    const trial = this.state;
    if (!trial) return;
    switch (trial.kind) {
      case "hidden": {
        const team = pawn.GetTeamNumber();
        if (trainees.some((trainee) => trainee.IsValid() && trainee.IsAlive() &&
          trainee.GetTeamNumber() !== team && isStrafing(trainee))) {
          this.state = { kind: "waiting", route: trial.route, startAt: time + 0.15 + Math.random() * 0.3 };
        }
        return;
      }
      case "waiting":
        if (time >= trial.startAt) {
          this.state = { kind: "moving", route: trial.route, progress: 0, lastUpdate: time, blocked: false };
        }
        return;
      case "moving":
        this.advance(pawn, trial, time);
        return;
      case "cooldown":
        if (time >= trial.until) this.start(pawn);
        return;
      case "ready":
        return;
    }
  }

  private advance(pawn: CSPlayerPawn, trial: Extract<TrialState, { kind: "moving" }>, time: number): void {
    const elapsed = Math.min(1 / 16, time - trial.lastUpdate);
    trial.lastUpdate = time;
    if (elapsed <= 0) return;
    const progress = Math.min(1, trial.progress + elapsed / trial.route.duration);
    const { hide, stop } = trial.route;
    const start = pawn.GetAbsOrigin();
    // Once the bot settles, tracing down to the marker height can hit the floor.
    const end = progress === 1 ? { ...stop.position, z: start.z } : {
      x: hide.position.x + (stop.position.x - hide.position.x) * progress,
      y: hide.position.y + (stop.position.y - hide.position.y) * progress,
      z: start.z,
    };
    const trace = Instance.TracePlayer({ player: pawn, start, end });
    const blocked = trace.didHit || trace.startedInSolid;
    if (blocked && !trial.blocked) {
      const side = trial.route === this.left ? "left" : "right";
      const hitEntity = trace.hitEntity;
      const hit = hitEntity?.IsValid()
        ? `${hitEntity.GetClassName()}/${hitEntity.GetEntityName() || "unnamed"}` : "no entity reported";
      Console.Log(`[Counter-Strafe] ANALYSIS ${side} path blocked ` +
        `start=${formatPosition(start)} end=${formatPosition(end)} markerZ=${hide.position.z.toFixed(2)} ` +
        `startedInSolid=${trace.startedInSolid} fraction=${trace.fraction.toFixed(3)} ` +
        `contact=${formatPosition(trace.end)} normal=${formatPosition(trace.normal)} hit=${hit}`);
    }
    trial.blocked = blocked;
    if (blocked) return;
    pawn.Move({ position: end, velocity: zeroVelocity });
    trial.progress = progress;
    if (progress === 1) {
      pawn.SetEyeAngles(stop.angles);
      this.state = { kind: "ready" };
    }
  }
}

function formatPosition({ x, y, z }: Position): string {
  return `(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`;
}
