import {
  Console,
  CSDamageFlags,
  Entities,
  Instance,
  type CSPlayerPawn,
  type Entity,
} from "cs_script/point_script";
import { AnalysisTrial, makeAnalysisRoute, type AnalysisRoute } from "./analysisTrial";
import {
  advanceLateralMotion,
  advancePeekMotion,
  isPeekBotSpot,
  makePeekBoundary,
  startLateralMotion,
  type PeekBoundary,
  type LateralMotion,
} from "./lateralMovement";

export type PracticeMode = "OPEN" | "PEEK_CORNER" | "ANALYSIS";
export const STATIC_BOT_COUNTS = [1, 5, 10, 20] as const;
export type StaticBotCount = (typeof STATIC_BOT_COUNTS)[number];

type Lane = "open" | "peek" | "analysis";
type Position = ReturnType<Entity["GetAbsOrigin"]>;
type Marker = { position: Position; angles: ReturnType<Entity["GetAbsAngles"]> };
type GroupedTarget = { marker: Marker; active: boolean; motion?: LateralMotion };
type TraineeView = { team: number; eye: Position };

const zeroVelocity: Position = { x: 0, y: 0, z: 0 };
const botLookupInterval = 0.5;
const laneMarkers: Record<Lane, string> = {
  open: "spawn_lane_open",
  peek: "spawn_lane_peek",
  analysis: "spawn_lane_analysis",
};
const legacyStaticMarkers = ["bot_spot_1", "bot_spot_2", "bot_spot_3"];
const groupedStaticMarker = "bot_static_spot";
const peekMarker = "bot_spot_4";
const groupedPeekMarker = "bot_peek_spot";
const peekBoundaryMarker = "peek_bot_boundary";
const modeLanes: Record<PracticeMode, Lane> = {
  OPEN: "open",
  PEEK_CORNER: "peek",
  ANALYSIS: "analysis",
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
  private currentMode: PracticeMode = "OPEN";
  private requestedStaticCount: StaticBotCount = 1;
  private requestedPeekCount: StaticBotCount = 1;
  private strafeOpen = false;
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
  private analysisTrial: AnalysisTrial | undefined;
  private analysisLayoutIssue = "";
  private trainees: CSPlayerPawn[] = [];
  private target: CSPlayerPawn | undefined;
  private spotIndex = 0;
  private openMotion: LateralMotion | undefined;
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

  get openStrafeEnabled(): boolean {
    return this.strafeOpen;
  }

  get peekStrafeEnabled(): boolean {
    return this.strafePeek;
  }

  get analysisStatus(): string {
    return this.currentMode === "ANALYSIS" ? this.analysisTrial?.status ?? "" : "";
  }

  private get groupedSpots(): readonly Marker[] {
    if (this.currentMode === "OPEN") return this.groupedStaticSpots;
    if (this.currentMode === "PEEK_CORNER") return this.groupedPeekSpots;
    return [];
  }

  private get effectiveBotCount(): number {
    if (this.currentMode === "ANALYSIS") return this.analysisTrial ? 1 : 0;
    if (this.currentMode === "PEEK_CORNER" && this.peekLayoutIssue) return 0;
    const requested = this.currentMode === "OPEN" ? this.requestedStaticCount : this.requestedPeekCount;
    return Math.min(requested, this.groupedSpots.length || 1);
  }

  get modeIssue(): string {
    const laneMarker = laneMarkers[modeLanes[this.currentMode]];
    if (this.missingMarkers.has(laneMarker)) return `Missing ${laneMarker}`;
    if (this.currentMode === "OPEN") {
      const effective = this.effectiveBotCount;
      if (effective < this.requestedStaticCount) {
        return `OPEN limited to ${effective}/${this.requestedStaticCount} (add ${groupedStaticMarker} markers)`;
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
    return this.currentMode === "ANALYSIS" ? this.analysisLayoutIssue : "";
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
    if (!this.markersLoaded || this.currentMode !== "OPEN") return;
    this.applyBotQuota();
    this.reconcileTargets();
  }

  setPeekBotCount(count: StaticBotCount): void {
    this.requestedPeekCount = count;
    if (!this.markersLoaded || this.currentMode !== "PEEK_CORNER") return;
    this.applyBotQuota();
    this.reconcileTargets();
  }

  setOpenStrafeEnabled(enabled: boolean): void {
    this.strafeOpen = enabled;
    if (!enabled && this.currentMode === "OPEN") {
      this.openMotion = undefined;
      for (const target of this.groupedTargets.values()) delete target.motion;
    }
  }

  setPeekStrafeEnabled(enabled: boolean): void {
    this.strafePeek = enabled;
    if (!enabled && this.currentMode === "PEEK_CORNER") {
      for (const target of this.groupedTargets.values()) delete target.motion;
    }
  }

  resetRound(): void {
    this.lanes.clear();
    this.missingMarkers.clear();
    for (const lane of ["open", "peek", "analysis"] as const) {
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
    this.readAnalysisLayout();
    this.markersLoaded = true;
    this.resetTargets();
  }

  update(gameTimeSeconds: number): void {
    if (!this.markersLoaded) return;
    if (gameTimeSeconds >= this.nextBotLookup) {
      this.nextBotLookup = gameTimeSeconds + botLookupInterval;
      this.reconcileTargets();
    }
    switch (this.currentMode) {
      case "OPEN": this.updateOpenMotion(gameTimeSeconds); break;
      case "PEEK_CORNER": this.updatePeekMotion(gameTimeSeconds); break;
      case "ANALYSIS":
        if (this.targetIsAvailable(this.target)) {
          this.analysisTrial?.update(this.target, this.trainees, gameTimeSeconds);
        } else {
          this.target = undefined;
          this.analysisTrial?.clear();
        }
        break;
    }
  }

  teleportPlayer(pawn: CSPlayerPawn, lane: Lane): boolean {
    const marker = this.lanes.get(lane);
    if (!marker) return false;
    placePlayer(pawn, marker);
    return true;
  }

  onPlayerReset(pawn: CSPlayerPawn): void {
    if (this.currentMode === "ANALYSIS") {
      if (pawn === this.target) {
        this.target = undefined;
        this.analysisTrial?.clear();
      }
      this.nextBotLookup = 0;
      return;
    }
    if (this.currentMode === "OPEN" && this.target === pawn) {
      this.target = undefined;
      this.nextBotLookup = 0;
      return;
    }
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

  isAnalysisTargetReady(pawn: CSPlayerPawn): boolean {
    return this.currentMode === "ANALYSIS" && this.target === pawn &&
      this.targetIsAvailable(pawn) && this.analysisTrial?.ready === true;
  }

  finishAnalysisTrial(pawn: CSPlayerPawn): boolean {
    return this.isAnalysisTargetReady(pawn) && this.analysisTrial?.finish(Instance.GetGameTime()) === true;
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
    if (this.currentMode === "ANALYSIS") return;
    if (this.groupedTargets.has(pawn)) {
      if (this.currentMode === "OPEN") this.placeGroupedTarget(pawn);
      else pawn.SetHealth(100);
      return;
    }
    if (this.legacyStaticSpots.length > 0) {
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

  private readAnalysisLayout(): void {
    this.analysisTrial = undefined;
    this.analysisLayoutIssue = "";
    if (!this.lanes.has("analysis")) return;
    const left = this.readAnalysisRoute("left");
    const right = this.readAnalysisRoute("right");
    if (left && right) this.analysisTrial = new AnalysisTrial(left, right);
  }

  private readAnalysisRoute(side: "left" | "right"): AnalysisRoute | undefined {
    const hideName = `bot_analysis_${side}_hide`;
    const stopName = `bot_analysis_${side}_stop`;
    const hide = this.readMarker(hideName);
    const stop = this.readMarker(stopName);
    if (!hide || !stop) {
      this.analysisLayoutIssue ||= `Missing ${hide ? stopName : hideName}`;
      return undefined;
    }
    const route = makeAnalysisRoute(hide, stop);
    if (!route) {
      const issue = `${hideName} / ${stopName} need distinct, level endpoints`;
      this.analysisLayoutIssue ||= issue;
      this.warn(issue);
    }
    return route;
  }

  private updateOpenMotion(time: number): void {
    if (!this.strafeOpen) return;
    const views: TraineeView[] = [];
    for (const trainee of this.trainees) {
      if (trainee.IsValid() && trainee.IsAlive()) {
        views.push({ team: trainee.GetTeamNumber(), eye: trainee.GetEyePosition() });
      }
    }
    if (views.length === 0) return;
    for (const [pawn, target] of this.groupedTargets) {
      if (!target.active || !this.targetIsAvailable(pawn)) continue;
      target.motion ??= startLateralMotion(time);
      this.strafeTowardTrainee(pawn, target.marker, target.motion, views, time);
    }
    const legacy = this.legacyStaticSpots[this.spotIndex];
    if (legacy && this.targetIsAvailable(this.target)) {
      this.openMotion ??= startLateralMotion(time);
      this.strafeTowardTrainee(this.target, legacy, this.openMotion, views, time);
    }
  }

  private strafeTowardTrainee(
    pawn: CSPlayerPawn,
    home: Marker,
    motion: LateralMotion,
    views: readonly TraineeView[],
    time: number,
  ): void {
    const eye = pawn.GetEyePosition();
    const team = pawn.GetTeamNumber();
    let nearest: Position | undefined;
    let bestDistance = Infinity;
    for (const view of views) {
      if (view.team === team) continue;
      const distance = (view.eye.x - eye.x) ** 2 + (view.eye.y - eye.y) ** 2 + (view.eye.z - eye.z) ** 2;
      if (distance < bestDistance) {
        nearest = view.eye;
        bestDistance = distance;
      }
    }
    if (!nearest) return;
    const dx = nearest.x - eye.x;
    const dy = nearest.y - eye.y;
    const horizontal = Math.hypot(dx, dy);
    if (horizontal === 0) return;
    pawn.SetEyeAngles({
      pitch: -Math.atan2(nearest.z - eye.z, horizontal) * 180 / Math.PI,
      yaw: Math.atan2(dy, dx) * 180 / Math.PI,
      roll: 0,
    });
    advanceLateralMotion(pawn, home.position, { x: -dy / horizontal, y: dx / horizontal }, motion, time);
  }

  private updatePeekMotion(time: number): void {
    const boundary = this.peekBoundary;
    if (!this.strafePeek || !boundary) return;
    for (const [pawn, target] of this.groupedTargets) {
      if (!target.active || !this.targetIsAvailable(pawn)) continue;
      target.motion ??= startLateralMotion(time);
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
    this.openMotion = undefined;
    this.analysisTrial?.clear();
    this.nextBotLookup = 0;
    this.applyBotQuota();
  }

  private applyBotQuota(): void {
    Console.SetConvar("bot_quota", this.effectiveBotCount);
  }

  private reconcileTargets(): void {
    if (this.effectiveBotCount === 0) return;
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
    const trainees = controllers.filter((controller) => !controller.IsBot() && !controller.IsObserving());
    this.trainees = [];
    for (const trainee of trainees) {
      const pawn = trainee.GetPlayerPawn();
      if (pawn) this.trainees.push(pawn);
    }
    const preferredTeam = trainees[0]?.GetTeamNumber();
    const available: CSPlayerPawn[] = [];
    for (const controller of controllers) {
      if (!controller.IsBot() || controller.GetTeamNumber() === preferredTeam) continue;
      const pawn = controller.GetPlayerPawn();
      if (this.targetIsAvailable(pawn)) available.push(pawn);
    }
    return available;
  }

  private placeTarget(): void {
    this.openMotion = undefined;
    this.analysisTrial?.clear();
    if (!this.targetIsAvailable(this.target)) return;
    if (this.currentMode === "ANALYSIS") {
      this.analysisTrial?.start(this.target);
      return;
    }
    const fixed = this.legacyStaticSpots[this.spotIndex] ?? this.groupedStaticSpots[0];
    const marker = this.currentMode === "PEEK_CORNER" ? this.peekSpot ?? fixed : fixed ?? this.peekSpot;
    if (marker) placePlayer(this.target, marker);
    this.target.SetHealth(100);
  }

  private warn(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    Console.Log(`[Counter-Strafe] ${message}`);
  }
}
