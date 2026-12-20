import {
  Console,
  CSDamageFlags,
  Entities,
  Instance,
  type CSPlayerPawn,
  type Entity,
} from "cs_script/point_script";
import {
  advancePeekMotion,
  isPeekBotSpot,
  makePeekBoundary,
  startPeekMotion,
  type PeekBoundary,
  type PeekMotion,
} from "./peekMovement";

export type PracticeMode = "STATIC" | "PEEK_CORNER" | "MOVING_TARGET";
export const STATIC_BOT_COUNTS = [1, 5, 10, 20] as const;
export type StaticBotCount = (typeof STATIC_BOT_COUNTS)[number];

type Lane = "open" | "peek";
type Position = ReturnType<Entity["GetAbsOrigin"]>;
type Marker = { position: Position; angles: ReturnType<Entity["GetAbsAngles"]> };
type MovingRoute = { start: Marker; end: Marker; duration: number };
type GroupedTarget = { marker: Marker; active: boolean; motion?: PeekMotion };

const zeroVelocity: Position = { x: 0, y: 0, z: 0 };
const movingSpeed = 115;
const botLookupInterval = 0.5;
const laneMarkers = { open: "spawn_lane_open", peek: "spawn_lane_peek" } as const;
const legacyStaticMarkers = ["bot_spot_1", "bot_spot_2", "bot_spot_3"];
const groupedStaticMarker = "bot_static_spot";
const peekMarker = "bot_spot_4";
const groupedPeekMarker = "bot_peek_spot";
const peekBoundaryMarker = "peek_bot_boundary";
const movingMarkers = ["bot_spot_5", "bot_spot_6"] as const;
const modeMarkers: Record<PracticeMode, readonly string[]> = {
  STATIC: [laneMarkers.open],
  PEEK_CORNER: [laneMarkers.peek],
  MOVING_TARGET: [laneMarkers.open, ...movingMarkers],
};

function placePlayer(pawn: CSPlayerPawn, marker: Marker): void {
  pawn.Teleport({ position: marker.position, angles: marker.angles, velocity: zeroVelocity });
  pawn.SetEyeAngles(marker.angles);
}

function isBotPawn(pawn: CSPlayerPawn | undefined): pawn is CSPlayerPawn {
  return pawn !== undefined && pawn.IsValid() && pawn.GetOriginalPlayerController()?.IsBot() === true;
}

/** The server has one shared course and roster of targets. Player stats live elsewhere. */
export class BotManager {
  private currentMode: PracticeMode = "STATIC";
  private requestedStaticCount: StaticBotCount = 1;
  private requestedPeekCount: StaticBotCount = 1;
  private strafePeek = false;
  private readonly warned = new Set<string>();
  private readonly missingMarkers = new Set<string>();
  private readonly lanes = new Map<Lane, Marker>();
  private markersLoaded = false;
  private legacyStaticSpots: Marker[] = [];
  private groupedStaticSpots: Marker[] = [];
  private groupedPeekSpots: Marker[] = [];
  private readonly groupedTargets = new Map<CSPlayerPawn, GroupedTarget>();
  private peekSpot: Marker | undefined;
  private peekBoundary: PeekBoundary | undefined;
  private peekLayoutIssue = "";
  private movingRoute: MovingRoute | undefined;
  private target: CSPlayerPawn | undefined;
  private spotIndex = 0;
  private movingStart: number | undefined;
  private reverseRoute = false;
  private nextBotLookup = 0;

  get mode(): PracticeMode {
    return this.currentMode;
  }

  get staticBotCount(): StaticBotCount {
    return this.requestedStaticCount;
  }

  get peekBotCount(): StaticBotCount {
    return this.requestedPeekCount;
  }

  get peekStrafeEnabled(): boolean {
    return this.strafePeek;
  }

  private get groupedSpots(): readonly Marker[] {
    if (this.currentMode === "STATIC") return this.groupedStaticSpots;
    if (this.currentMode === "PEEK_CORNER") return this.groupedPeekSpots;
    return [];
  }

  private get effectiveBotCount(): number {
    if (this.currentMode === "MOVING_TARGET") return 1;
    if (this.currentMode === "PEEK_CORNER" && this.peekLayoutIssue) return 0;
    const requested = this.currentMode === "STATIC" ? this.requestedStaticCount : this.requestedPeekCount;
    return Math.min(requested, this.groupedSpots.length || 1);
  }

  get modeIssue(): string {
    const missing = modeMarkers[this.currentMode].find((name) => this.missingMarkers.has(name));
    if (missing) return `Missing ${missing}`;
    if (this.currentMode === "STATIC") {
      const effective = this.effectiveBotCount;
      if (effective < this.requestedStaticCount) {
        return `STATIC limited to ${effective}/${this.requestedStaticCount} (add ${groupedStaticMarker} markers)`;
      }
      const missingLegacy = legacyStaticMarkers.find((name) => this.missingMarkers.has(name));
      if (missingLegacy) return `Missing ${missingLegacy}`;
    }
    if (this.currentMode === "PEEK_CORNER") {
      if (this.peekLayoutIssue) return this.peekLayoutIssue;
      const effective = this.effectiveBotCount;
      if (effective < this.requestedPeekCount) {
        return `PEEK limited to ${effective}/${this.requestedPeekCount} (valid ${groupedPeekMarker} markers)`;
      }
      if (this.missingMarkers.has(peekMarker)) return `Missing ${peekMarker}`;
      if (this.strafePeek && this.groupedPeekSpots.length === 0) {
        return `PEEK strafe needs ${groupedPeekMarker} and ${peekBoundaryMarker}`;
      }
    }
    if (this.currentMode === "MOVING_TARGET" && !this.movingRoute) {
      return "bot_spot_5 / bot_spot_6 need distinct, level endpoints";
    }
    return "";
  }

  setMode(mode: PracticeMode): void {
    const trimmingRoster = mode === this.currentMode && this.groupedTargets.size > this.effectiveBotCount;
    this.currentMode = mode;
    if (!this.markersLoaded) return;
    if (!trimmingRoster) this.resetTargets();
    this.reconcileTargets();
  }

  setStaticBotCount(count: StaticBotCount): void {
    this.requestedStaticCount = count;
    if (!this.markersLoaded || this.currentMode !== "STATIC") return;
    this.applyBotQuota();
    this.reconcileTargets();
  }

  setPeekBotCount(count: StaticBotCount): void {
    this.requestedPeekCount = count;
    if (!this.markersLoaded || this.currentMode !== "PEEK_CORNER") return;
    this.applyBotQuota();
    this.reconcileTargets();
  }

  setPeekStrafeEnabled(enabled: boolean): void {
    this.strafePeek = enabled;
    if (!enabled) {
      for (const target of this.groupedTargets.values()) delete target.motion;
    }
  }

  resetRound(): void {
    this.lanes.clear();
    this.missingMarkers.clear();
    for (const lane of ["open", "peek"] as const) {
      const marker = this.readMarker(laneMarkers[lane]);
      if (marker) this.lanes.set(lane, marker);
    }
    this.groupedStaticSpots = this.readGroupedSpots(Entities.FindByName(groupedStaticMarker));
    this.legacyStaticSpots = [];
    if (this.groupedStaticSpots.length === 0) {
      for (const name of legacyStaticMarkers) {
        const marker = this.readMarker(name);
        if (marker) this.legacyStaticSpots.push(marker);
      }
    }
    this.readPeekLayout();
    const start = this.readMarker(movingMarkers[0]);
    const end = this.readMarker(movingMarkers[1]);
    this.movingRoute = undefined;
    if (start && end) {
      const distance = Math.hypot(
        end.position.x - start.position.x,
        end.position.y - start.position.y,
      );
      if (distance > 0 && Math.abs(end.position.z - start.position.z) <= 1) {
        this.movingRoute = { start, end, duration: distance / movingSpeed };
      } else {
        this.warn("bot_spot_5 and bot_spot_6 must be distinct, level endpoints for moving targets");
      }
    }
    this.markersLoaded = true;
    this.resetTargets();
  }

  update(gameTimeSeconds: number): void {
    if (!this.markersLoaded) return;
    if (gameTimeSeconds >= this.nextBotLookup) {
      this.nextBotLookup = gameTimeSeconds + botLookupInterval;
      this.reconcileTargets();
    }
    if (this.currentMode === "PEEK_CORNER") this.updatePeekMotion(gameTimeSeconds);

    const route = this.movingRoute;
    if (this.currentMode !== "MOVING_TARGET" || !route || !this.targetIsAvailable(this.target)) return;
    this.movingStart ??= gameTimeSeconds;
    const elapsed = Math.max(0, gameTimeSeconds - this.movingStart);
    const phase = (elapsed / route.duration) % 2;
    const progress = phase <= 1 ? phase : 2 - phase;
    const fraction = this.reverseRoute ? 1 - progress : progress;
    const start = route.start.position;
    const end = route.end.position;
    this.target.Move({
      position: {
        x: start.x + (end.x - start.x) * fraction,
        y: start.y + (end.y - start.y) * fraction,
        z: start.z + (end.z - start.z) * fraction,
      },
      velocity: zeroVelocity,
    });
  }

  teleportPlayer(pawn: CSPlayerPawn, lane: Lane): boolean {
    const marker = this.lanes.get(lane);
    if (!marker) return false;
    placePlayer(pawn, marker);
    return true;
  }

  onPlayerReset(pawn: CSPlayerPawn): void {
    if (this.groupedSpots.length === 0 || !isBotPawn(pawn)) return;
    this.groupedTargets.delete(pawn);
    this.nextBotLookup = 0;
  }

  isExposed(pawn: CSPlayerPawn): boolean {
    if (this.currentMode !== "PEEK_CORNER") return false;
    const start = pawn.GetEyePosition();
    const team = pawn.GetTeamNumber();
    if (this.groupedPeekSpots.length === 0) {
      return this.peekSpot !== undefined && this.canSeeTarget(start, team, this.target);
    }
    for (const [target, placement] of this.groupedTargets) {
      if (placement.active && this.canSeeTarget(start, team, target)) return true;
    }
    return false;
  }

  isManagedTarget(pawn: CSPlayerPawn): boolean {
    return (this.target === pawn || this.groupedTargets.get(pawn)?.active === true) &&
      this.targetIsAvailable(pawn);
  }

  protectTarget(event: { player: CSPlayerPawn; damageFlags: CSDamageFlags }): { damageFlags: CSDamageFlags } | void {
    const pawn = event.player;
    if (!this.isManagedTarget(pawn)) return;
    Instance.QueueAfterThinks(() => {
      // The next hit should still take damage after a lethal hit was prevented.
      if (this.isManagedTarget(pawn)) pawn.SetHealth(100);
    });
    return { damageFlags: event.damageFlags | CSDamageFlags.PREVENT_DEATH };
  }

  rewardHeadshot(pawn: CSPlayerPawn): void {
    if (!this.isManagedTarget(pawn)) return;
    if (this.groupedTargets.has(pawn)) {
      if (this.currentMode === "STATIC") this.placeGroupedTarget(pawn);
      else pawn.SetHealth(100);
      return;
    }
    if (this.currentMode === "MOVING_TARGET" && this.movingRoute) {
      this.reverseRoute = !this.reverseRoute;
    } else if (this.legacyStaticSpots.length > 0) {
      this.spotIndex = (this.spotIndex + 1) % this.legacyStaticSpots.length;
    }
    this.placeTarget();
  }

  private readMarker(name: string): Marker | undefined {
    const marker = Entities.FindByName(name).find(
      (entity) => entity.IsValid() && entity.GetClassName() === "info_teleport_destination",
    );
    if (marker) return { position: marker.GetAbsOrigin(), angles: marker.GetAbsAngles() };
    this.missingMarkers.add(name);
    this.warn(`missing info_teleport_destination ${name}`);
    return undefined;
  }

  private readGroupedSpots(entities: readonly Entity[]): Marker[] {
    const spots = new Map<string, Marker>();
    for (const entity of entities) {
      if (!entity.IsValid() || entity.GetClassName() !== "info_teleport_destination") continue;
      const position = entity.GetAbsOrigin();
      const key = `${position.x},${position.y},${position.z}`;
      if (!spots.has(key)) spots.set(key, { position, angles: entity.GetAbsAngles() });
    }
    return [...spots.values()];
  }

  private readPeekLayout(): void {
    this.peekSpot = undefined;
    this.peekBoundary = undefined;
    this.groupedPeekSpots = [];
    this.peekLayoutIssue = "";
    const spots = Entities.FindByName(groupedPeekMarker);
    const boundaries = Entities.FindByName(peekBoundaryMarker);
    if (spots.length === 0 && boundaries.length === 0) {
      this.peekSpot = this.readMarker(peekMarker);
      return;
    }

    const marker = boundaries[0];
    if (boundaries.length === 1 && marker?.IsValid() && marker.GetClassName() === "info_target") {
      this.peekBoundary = makePeekBoundary(marker.GetAbsOrigin(), marker.GetAbsAngles().yaw);
    }
    if (!this.peekBoundary) {
      this.peekLayoutIssue = `PEEK needs one ${peekBoundaryMarker} info_target`;
    } else {
      const boundary = this.peekBoundary;
      const candidates = this.readGroupedSpots(spots);
      this.groupedPeekSpots = candidates.filter((spot) => isPeekBotSpot(boundary, spot.position));
      if (this.groupedPeekSpots.length < candidates.length) {
        this.warn(`Ignoring ${groupedPeekMarker} positions less than 32 units into the bot side of ${peekBoundaryMarker}`);
      }
      if (this.groupedPeekSpots.length === 0) {
        this.peekLayoutIssue = `PEEK needs ${groupedPeekMarker} at least 32 units into the bot side`;
      }
    }
    if (this.peekLayoutIssue) this.warn(this.peekLayoutIssue);
  }

  private updatePeekMotion(time: number): void {
    const boundary = this.peekBoundary;
    if (!this.strafePeek || !boundary) return;
    for (const [pawn, target] of this.groupedTargets) {
      if (!target.active || !this.targetIsAvailable(pawn)) continue;
      target.motion ??= startPeekMotion(time);
      advancePeekMotion(pawn, target.marker.position, boundary, target.motion, time);
    }
  }

  private canSeeTarget(start: Position, team: number, target: CSPlayerPawn | undefined): boolean {
    if (!this.targetIsAvailable(target) || target.GetTeamNumber() === team) return false;
    const trace = Instance.TraceLine({ start, end: target.GetEyePosition(), ignorePlayers: true });
    return !trace.didHit && !trace.startedInSolid;
  }

  private resetTargets(): void {
    this.target = undefined;
    this.groupedTargets.clear();
    this.spotIndex = 0;
    this.movingStart = undefined;
    this.reverseRoute = false;
    this.nextBotLookup = 0;
    this.applyBotQuota();
  }

  private applyBotQuota(): void {
    Console.SetConvar("bot_quota", this.effectiveBotCount);
  }

  private reconcileTargets(): void {
    if (this.currentMode === "PEEK_CORNER" && this.peekLayoutIssue) return;
    const available = this.findTargets();
    if (this.groupedSpots.length > 0) {
      this.reconcileGroupedTargets(available);
    } else if (!this.target || !available.includes(this.target)) {
      this.target = available[0];
      this.placeTarget();
    }
  }

  private reconcileGroupedTargets(available: CSPlayerPawn[]): void {
    const eligible = new Set(available);
    for (const pawn of this.groupedTargets.keys()) {
      if (!eligible.has(pawn)) this.groupedTargets.delete(pawn);
    }
    let vacancies = this.effectiveBotCount;
    // Surplus bots reserve their placed spots until the engine removes them.
    for (const target of this.groupedTargets.values()) {
      target.active = vacancies > 0;
      if (target.active) vacancies--;
    }
    for (const pawn of available) {
      if (vacancies === 0) break;
      if (this.groupedTargets.has(pawn)) continue;
      this.placeGroupedTarget(pawn);
      vacancies--;
    }
  }

  private placeGroupedTarget(pawn: CSPlayerPawn): void {
    const occupied = new Set([...this.groupedTargets.values()].map(({ marker }) => marker));
    const choices = this.groupedSpots.filter((spot) => !occupied.has(spot));
    const marker = choices[Math.floor(Math.random() * choices.length)];
    if (marker) {
      this.groupedTargets.set(pawn, { marker, active: true });
      placePlayer(pawn, marker);
    }
    pawn.SetHealth(100);
  }

  private targetIsAvailable(pawn: CSPlayerPawn | undefined): pawn is CSPlayerPawn {
    return isBotPawn(pawn) && pawn.IsAlive() && pawn.GetPlayerController()?.IsBot() !== false;
  }

  private findTargets(): CSPlayerPawn[] {
    const controllers = Instance.GetAllPlayerControllers().filter(
      (controller) => controller.IsValid() && controller.IsConnected(),
    );
    const trainee = controllers.find((controller) => !controller.IsBot() && !controller.IsObserving());
    const preferredTeam = trainee?.GetTeamNumber();
    const available: CSPlayerPawn[] = [];
    for (const controller of controllers) {
      if (!controller.IsBot() || controller.GetTeamNumber() === preferredTeam) continue;
      const pawn = controller.GetPlayerPawn();
      if (this.targetIsAvailable(pawn)) available.push(pawn);
    }
    return available;
  }

  private placeTarget(): void {
    this.movingStart = undefined;
    if (!this.targetIsAvailable(this.target)) return;
    const fixed = this.legacyStaticSpots[this.spotIndex] ?? this.groupedStaticSpots[0];
    let marker = fixed ?? this.peekSpot ?? this.movingRoute?.start;
    if (this.currentMode === "PEEK_CORNER") {
      marker = this.peekSpot ?? marker;
    } else if (this.currentMode === "MOVING_TARGET" && this.movingRoute) {
      marker = this.reverseRoute ? this.movingRoute.end : this.movingRoute.start;
    }
    if (marker) placePlayer(this.target, marker);
    this.target.SetHealth(100);
  }

  private warn(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    Console.Log(`[Counter-Strafe] ${message}`);
  }
}
