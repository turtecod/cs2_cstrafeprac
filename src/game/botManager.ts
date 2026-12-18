import {
  Console,
  CSDamageFlags,
  Entities,
  Instance,
  type CSPlayerPawn,
  type Entity,
} from "cs_script/point_script";

export type PracticeMode = "STATIC" | "PEEK_CORNER" | "MOVING_TARGET";
type Lane = "open" | "peek";
type Position = ReturnType<Entity["GetAbsOrigin"]>;
type Marker = { position: Position; angles: ReturnType<Entity["GetAbsAngles"]> };
type MovingRoute = { start: Marker; end: Marker; duration: number };

const zeroVelocity: Position = { x: 0, y: 0, z: 0 };
const movingSpeed = 115;
const botLookupInterval = 0.5;
const laneMarkers = { open: "spawn_lane_open", peek: "spawn_lane_peek" } as const;
const staticMarkers = ["bot_spot_1", "bot_spot_2", "bot_spot_3"];
const peekMarker = "bot_spot_4";
const movingMarkers = ["bot_spot_5", "bot_spot_6"] as const;
const modeMarkers: Record<PracticeMode, readonly string[]> = {
  STATIC: [laneMarkers.open, ...staticMarkers],
  PEEK_CORNER: [laneMarkers.peek, peekMarker],
  MOVING_TARGET: [laneMarkers.open, ...movingMarkers],
};

function placePlayer(pawn: CSPlayerPawn, marker: Marker): void {
  pawn.Teleport({ position: marker.position, angles: marker.angles, velocity: zeroVelocity });
  pawn.SetEyeAngles(marker.angles);
}

function isBotPawn(pawn: CSPlayerPawn | undefined): pawn is CSPlayerPawn {
  return pawn !== undefined && pawn.IsValid() && pawn.GetOriginalPlayerController()?.IsBot() === true;
}

/** The server has one shared course and one active target. Player stats live elsewhere. */
export class BotManager {
  private currentMode: PracticeMode = "STATIC";
  private readonly warned = new Set<string>();
  private readonly missingMarkers = new Set<string>();
  private readonly lanes = new Map<Lane, Marker>();
  private staticSpots: Marker[] = [];
  private peekSpot: Marker | undefined;
  private movingRoute: MovingRoute | undefined;
  private target: CSPlayerPawn | undefined;
  private spotIndex = 0;
  private movingStart: number | undefined;
  private reverseRoute = false;
  private nextBotLookup = 0;

  get mode(): PracticeMode {
    return this.currentMode;
  }

  get modeIssue(): string {
    const missing = modeMarkers[this.currentMode].find((name) => this.missingMarkers.has(name));
    if (missing) return `Missing ${missing}`;
    if (this.currentMode === "MOVING_TARGET" && !this.movingRoute) {
      return "bot_spot_5 / bot_spot_6 need distinct, level endpoints";
    }
    return "";
  }

  setMode(mode: PracticeMode): void {
    this.currentMode = mode;
    this.spotIndex = 0;
    this.reverseRoute = false;
    this.placeTarget();
  }

  resetRound(): void {
    this.lanes.clear();
    this.missingMarkers.clear();
    for (const lane of ["open", "peek"] as const) {
      const marker = this.readMarker(laneMarkers[lane]);
      if (marker) this.lanes.set(lane, marker);
    }
    this.staticSpots = [];
    for (const name of staticMarkers) {
      const marker = this.readMarker(name);
      if (marker) this.staticSpots.push(marker);
    }
    this.peekSpot = this.readMarker(peekMarker);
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
    this.target = undefined;
    this.spotIndex = 0;
    this.movingStart = undefined;
    this.reverseRoute = false;
    this.nextBotLookup = 0;
  }

  update(gameTimeSeconds: number): void {
    if (!this.targetIsAvailable(this.target)) {
      this.target = undefined;
      if (gameTimeSeconds < this.nextBotLookup) return;
      this.nextBotLookup = gameTimeSeconds + botLookupInterval;
      this.target = this.findTarget();
      if (!this.target) return;
      this.placeTarget();
    }

    const route = this.movingRoute;
    if (this.currentMode !== "MOVING_TARGET" || !route) return;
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

  isExposed(pawn: CSPlayerPawn): boolean {
    if (!this.peekSpot || !this.targetIsAvailable(this.target) || this.target.GetTeamNumber() === pawn.GetTeamNumber()) {
      return false;
    }
    const trace = Instance.TraceLine({
      start: pawn.GetEyePosition(),
      end: this.target.GetEyePosition(),
      ignorePlayers: true,
    });
    return !trace.didHit && !trace.startedInSolid;
  }

  isManagedTarget(pawn: CSPlayerPawn): boolean {
    return this.target === pawn && this.targetIsAvailable(pawn);
  }

  protectTarget(event: { player: CSPlayerPawn; damageFlags: CSDamageFlags }): { damageFlags: CSDamageFlags } | void {
    const pawn = event.player;
    if (!isBotPawn(pawn) || pawn.GetPlayerController()?.IsBot() === false) return;
    if (this.isManagedTarget(pawn)) {
      Instance.QueueAfterThinks(() => {
        // The next hit should still take damage after a lethal hit was prevented.
        if (this.isManagedTarget(pawn)) pawn.SetHealth(100);
      });
    }
    return { damageFlags: event.damageFlags | CSDamageFlags.PREVENT_DEATH };
  }

  rewardHeadshot(pawn: CSPlayerPawn): void {
    if (!this.isManagedTarget(pawn)) return;
    if (this.currentMode === "MOVING_TARGET" && this.movingRoute) {
      this.reverseRoute = !this.reverseRoute;
    } else if (this.staticSpots.length > 0) {
      this.spotIndex = (this.spotIndex + 1) % this.staticSpots.length;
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

  private targetIsAvailable(pawn: CSPlayerPawn | undefined): pawn is CSPlayerPawn {
    return isBotPawn(pawn) && pawn.IsAlive() && pawn.GetPlayerController()?.IsBot() !== false;
  }

  private findTarget(): CSPlayerPawn | undefined {
    const controllers = Instance.GetAllPlayerControllers().filter(
      (controller) => controller.IsValid() && controller.IsConnected(),
    );
    const trainee = controllers.find((controller) => !controller.IsBot() && !controller.IsObserving());
    const preferredTeam = trainee?.GetTeamNumber();
    for (const controller of controllers) {
      if (!controller.IsBot() || controller.GetTeamNumber() === preferredTeam) continue;
      const pawn = controller.GetPlayerPawn();
      if (this.targetIsAvailable(pawn)) return pawn;
    }
    return undefined;
  }

  private placeTarget(): void {
    this.movingStart = undefined;
    if (!this.targetIsAvailable(this.target)) return;
    const fixed = this.staticSpots[this.spotIndex];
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
