import {
  Console,
  CSHitGroup,
  CSInputs,
  CSMoveType,
  Instance,
  type CSPlayerController,
  type CSPlayerPawn,
  type CSWeaponBase,
} from "cs_script/point_script";
import { getAccuracyThreshold } from "./config/weapons";
import { analyzeShot, isSuccessfulShot, type ShotResult } from "./core/shotAnalyzer";
import { StatsManager, type StatsSnapshot } from "./core/statsManager";
import { StrafeTracker, TICK_MS, type ShotTransition, type StrafeTrackerSnapshot } from "./core/strafeTracker";
import { BotManager, type PracticeMode } from "./game/botManager";
import { givePracticeWeapon, parseChatCommand, type PracticeCommand } from "./game/chatCommands";
import { configurePracticeEnvironment, prepareRound } from "./game/envSetup";
import { HudController, type ShotFeedback } from "./ui/hudController";

interface PlayerState {
  tracker: StrafeTracker;
  stats: StatsManager;
  details: boolean;
  latest: ShotFeedback | null;
  notice: string;
  pawn: CSPlayerPawn | null;
  exposed: boolean;
  exposedSinceMs: number | null;
  dirty: boolean;
}

interface PlayerMemory {
  tracker: StrafeTrackerSnapshot;
  stats: StatsSnapshot;
  details: boolean;
  latest: ShotFeedback | null;
  notice: string;
  exposed: boolean;
  exposedSinceMs: number | null;
}

interface ReloadMemory {
  version: 1;
  mode: PracticeMode;
  players: [number, PlayerMemory][];
}

interface GunFire {
  slot: number;
  pawn: CSPlayerPawn;
  weapon: CSWeaponBase;
  tracker: StrafeTracker;
  stats: StatsManager;
  timeMs: number;
  shot: ShotResult;
}

interface TargetHit {
  target: CSPlayerPawn;
  attacker: CSPlayerPawn;
  weapon: CSWeaponBase;
  timeMs: number;
  headshot: boolean;
}

const modesByButton: ReadonlyMap<string, PracticeMode> = new Map([
  ["ModeStatic", "STATIC"], ["ModePeek", "PEEK_CORNER"], ["ModeMoving", "MOVING_TARGET"],
]);
const players = new Map<number, PlayerState>();
const bots = new BotManager();
const hud = new HudController();
const pendingShots: GunFire[] = [];
const pendingHits: TargetHit[] = [];
let flushQueued = false;
let sampledTick = -1;

function newState(memory?: PlayerMemory): PlayerState {
  return {
    tracker: new StrafeTracker(memory?.tracker),
    stats: new StatsManager(memory?.stats),
    details: memory?.details ?? false,
    latest: memory?.latest ?? null,
    notice: memory?.notice ?? "",
    pawn: null,
    exposed: memory?.exposed ?? false,
    exposedSinceMs: memory?.exposedSinceMs ?? null,
    dirty: true,
  };
}

function stateFor(slot: number): PlayerState {
  let state = players.get(slot);
  if (!state) {
    state = newState();
    players.set(slot, state);
  }
  return state;
}

function isTrainee(controller: CSPlayerController | undefined): controller is CSPlayerController {
  return Boolean(controller?.IsValid() && controller.IsConnected() && !controller.IsBot());
}

function livingPawn(controller: CSPlayerController): CSPlayerPawn | undefined {
  const pawn = controller.GetControlledBotPawn() ?? controller.GetPlayerPawn();
  return pawn?.IsValid() && pawn.IsAlive() ? pawn : undefined;
}

function clearExposure(state: PlayerState): void {
  state.exposed = false;
  state.exposedSinceMs = null;
}

function resetTracking(state: PlayerState, pawn: CSPlayerPawn | null): void {
  state.pawn = pawn;
  state.tracker = new StrafeTracker();
  clearExposure(state);
}

function renderPlayer(slot: number, state: PlayerState): void {
  hud.renderSession(slot, bots.mode, state.details, state.stats.summary(), state.latest, state.notice);
  state.dirty = false;
}

function samplePlayers(timeMs: number): void {
  bots.update(timeMs / 1000);
  for (const controller of Instance.GetAllPlayerControllers()) {
    if (!isTrainee(controller)) continue;
    const slot = controller.GetPlayerSlot();
    const state = stateFor(slot);
    const pawn = livingPawn(controller);
    if (state.pawn !== (pawn ?? null)) resetTracking(state, pawn ?? null);
    if (state.dirty) renderPlayer(slot, state);
    if (!pawn) {
      hud.renderLive(slot, false, false, 0, undefined);
      continue;
    }

    const { x, y } = pawn.GetAbsVelocity();
    const left = pawn.IsInputPressed(CSInputs.LEFT);
    const right = pawn.IsInputPressed(CSInputs.RIGHT);
    const speed2D = Math.hypot(x, y);
    state.tracker.update({ left, right, speed2D, timeMs });
    const weapon = pawn.GetActiveWeapon();
    const threshold = weapon?.IsValid() ? getAccuracyThreshold(weapon.GetData().GetName(), pawn.IsScoped()) : undefined;
    hud.renderLive(slot, left, right, speed2D, threshold);

    const visible = bots.mode === "PEEK_CORNER" && bots.isExposed(pawn);
    if (!visible) clearExposure(state);
    else if (!state.exposed) {
      state.exposed = true;
      state.exposedSinceMs = timeMs;
    }
  }
}

function queueTick(): void {
  if (flushQueued) return;
  flushQueued = true;
  Instance.QueueAfterThinks(flushTick);
}

function tickOf(timeMs: number): number {
  return Math.round(timeMs / TICK_MS);
}

function flushTick(): void {
  flushQueued = false;
  const timeMs = Instance.GetGameTime() * 1000;
  const tick = tickOf(timeMs);
  if (tick !== sampledTick) {
    sampledTick = tick;
    samplePlayers(timeMs);
  }

  // Gun-fire and damage callbacks can arrive in either order during a tick.
  const fired = new Map<CSWeaponBase, { fire: GunFire; transition: ShotTransition }>();
  const changed = new Map<number, CSPlayerController>();
  for (const fire of pendingShots.splice(0)) {
    const controller = Instance.GetPlayerController(fire.slot);
    const state = players.get(fire.slot);
    if (!state || state.stats !== fire.stats || !isTrainee(controller)) continue;
    const transition = fire.tracker.consumeShot(fire.timeMs);
    const exposedSince = state.pawn === fire.pawn ? state.exposedSinceMs : null;
    const peekReactionMs = exposedSince === null ? null : Math.max(0, fire.timeMs - exposedSince);
    if (state.pawn === fire.pawn) state.exposedSinceMs = null;
    state.latest = { shot: fire.shot, transition, peekReactionMs };
    state.notice = "";
    state.stats.recordShot(fire.shot, transition);
    fired.set(fire.weapon, { fire, transition });
    changed.set(fire.slot, controller);
    hud.publishShot(controller.GetPlayerName(), state.latest);
  }

  const countedHits = new Set<GunFire>();
  for (const hit of pendingHits.splice(0)) {
    const firedShot = fired.get(hit.weapon);
    if (!firedShot) continue;
    const { fire, transition } = firedShot;
    if (fire.pawn !== hit.attacker || tickOf(fire.timeMs) !== tickOf(hit.timeMs)) continue;
    const state = players.get(fire.slot);
    if (!state || state.stats !== fire.stats || !bots.isManagedTarget(hit.target)) continue;
    if (!countedHits.has(fire)) {
      countedHits.add(fire);
      state.stats.recordCounterStrafeHit(fire.shot, transition);
    }
    if (!hit.headshot) continue;
    fired.delete(hit.weapon);
    if (isSuccessfulShot(fire.shot.grade)) {
      state.stats.recordValidHit();
      state.notice = "Valid headshot";
      bots.rewardHeadshot(hit.target);
    } else if (fire.shot.grade === "FAIL_MOVING") {
      state.notice = "Moving Lucky Shot - 무효";
      Console.Log(`[Counter-Strafe] ${state.notice}`);
    }
  }

  for (const [slot, controller] of changed) {
    const state = players.get(slot);
    if (!state) continue;
    renderPlayer(slot, state);
    hud.publishStats(controller.GetPlayerName(), state.stats.summary());
  }
}

function resetRound(): void {
  bots.resetRound();
  hud.refreshEntities();
  pendingShots.length = 0;
  pendingHits.length = 0;
  for (const state of players.values()) {
    resetTracking(state, null);
    state.dirty = true;
  }
  sampledTick = -1;
}

function setMode(controller: CSPlayerController, mode: PracticeMode): void {
  bots.setMode(mode);
  for (const state of players.values()) {
    clearExposure(state);
    state.dirty = true;
  }
  const slot = controller.GetPlayerSlot();
  const state = stateFor(slot);
  state.details = false;
  const pawn = livingPawn(controller);
  const lane = mode === "PEEK_CORNER" ? "peek" : "open";
  const teleported = pawn && bots.teleportPlayer(pawn, lane);
  if (teleported) resetTracking(state, pawn);
  state.notice = pawn && !teleported ? `Lane ${lane} unavailable` : "";
  renderPlayer(slot, state);
}

function applyCommand(controller: CSPlayerController, command: PracticeCommand): void {
  const slot = controller.GetPlayerSlot();
  const state = stateFor(slot);
  switch (command.type) {
    case "mode":
      setMode(controller, command.mode);
      return;
    case "weapon": {
      const pawn = livingPawn(controller);
      if (pawn) givePracticeWeapon(pawn, command.weaponName);
      return;
    }
    case "lane": {
      const pawn = livingPawn(controller);
      if (pawn && bots.teleportPlayer(pawn, command.lane)) {
        resetTracking(state, pawn);
        state.notice = "";
      } else {
        state.notice = `Lane ${command.lane} unavailable`;
      }
      break;
    }
    case "reset":
      resetTracking(state, state.pawn);
      state.stats = new StatsManager();
      state.latest = null;
      state.notice = "Session reset";
      hud.publishStats(controller.GetPlayerName(), state.stats.summary());
      break;
    case "hud":
      state.details = !state.details;
      break;
  }
  renderPlayer(slot, state);
}

Instance.OnActivate(() => {
  configurePracticeEnvironment();
  resetRound();
  prepareRound();
  Instance.SetNextThink(Instance.GetGameTime());
});

Instance.SetThink(() => {
  queueTick();
  Instance.SetNextThink(Instance.GetGameTime());
});

Instance.OnRoundStart(() => {
  resetRound();
  prepareRound();
});

Instance.OnPlayerActivate(({ player }) => {
  if (isTrainee(player)) stateFor(player.GetPlayerSlot()).dirty = true;
});

Instance.OnPlayerDisconnect(({ playerSlot }) => {
  players.delete(playerSlot);
  hud.clearPlayer(playerSlot);
});

Instance.OnPlayerReset(({ player }) => {
  const controller = player.GetPlayerController();
  if (isTrainee(controller)) resetTracking(stateFor(controller.GetPlayerSlot()), player);
});

Instance.OnGunFire(({ weapon }) => {
  const pawn = weapon.GetOwner();
  if (!pawn?.IsValid()) return;
  const controller = pawn.GetPlayerController();
  if (!isTrainee(controller)) return;

  const slot = controller.GetPlayerSlot();
  const state = stateFor(slot);
  if (state.pawn !== pawn) resetTracking(state, pawn);
  const ground = pawn.GetGroundEntity();
  // Snapshot physics in the fire callback, before the end-of-tick input sample.
  const shot = analyzeShot({
    weaponName: weapon.GetData().GetName(),
    velocity: pawn.GetAbsVelocity(),
    grounded: ground !== undefined && pawn.GetMoveType() !== CSMoveType.LADDER,
    scoped: pawn.IsScoped(),
    crouching: pawn.IsDucking() || pawn.IsDucked(),
  });
  pendingShots.push({
    slot, pawn, weapon, shot, tracker: state.tracker, stats: state.stats,
    timeMs: Instance.GetGameTime() * 1000,
  });
  queueTick();
});

Instance.OnModifyPlayerDamage((event) => bots.protectTarget(event));

Instance.OnPlayerDamage(({ player, attacker, hitGroup, weapon }) => {
  if (!weapon || !bots.isManagedTarget(player)) return;
  const owner = weapon.GetOwner();
  if (!owner || attacker !== owner || owner.GetTeamNumber() === player.GetTeamNumber()) return;
  pendingHits.push({
    target: player, attacker: owner, weapon, timeMs: Instance.GetGameTime() * 1000,
    headshot: hitGroup === CSHitGroup.HEAD,
  });
  queueTick();
});

Instance.OnPlayerChat(({ player, text }) => {
  if (!isTrainee(player)) return;
  const command = parseChatCommand(text);
  if (command) applyCommand(player, command);
});

Instance.OnCustomHudClicked(({ player, layout, buttonId }) => {
  if (!hud.owns(layout) || !isTrainee(player)) return;
  const slot = player.GetPlayerSlot();
  const state = players.get(slot);
  if (!state?.details) return;
  const mode = modesByButton.get(buttonId);
  if (mode) setMode(player, mode);
  else if (buttonId === "CloseDetails") {
    state.details = false;
    renderPlayer(slot, state);
  }
});

Instance.OnScriptReload<ReloadMemory>({
  before: () => ({
    version: 1,
    mode: bots.mode,
    players: [...players].map(([slot, state]) => [slot, {
      tracker: state.tracker.snapshot(), stats: state.stats.snapshot(), details: state.details,
      latest: state.latest, notice: state.notice, exposed: state.exposed, exposedSinceMs: state.exposedSinceMs,
    }]),
  }),
  after: (memory) => {
    resetRound();
    players.clear();
    if (memory?.version === 1) {
      bots.setMode(memory.mode);
      for (const [slot, saved] of memory.players) {
        const controller = Instance.GetPlayerController(slot);
        if (!isTrainee(controller)) continue;
        hud.clearPlayer(slot);
        const state = newState(saved);
        state.pawn = livingPawn(controller) ?? null;
        players.set(slot, state);
      }
    }
    Instance.SetNextThink(Instance.GetGameTime());
  },
});

Console.Log("[Counter-Strafe] Script loaded");
