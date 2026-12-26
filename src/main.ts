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
import {
  DEFAULT_HISTORY_LIMIT,
  DEFAULT_SPEED_REFRESH_TICKS,
  HISTOGRAM_FILTERS,
  HISTORY_LIMIT_OPTIONS,
  HUD_SPEED_WINDOW_TICKS,
  SPEED_REFRESH_OPTIONS,
  SPEED_WINDOW_TICKS,
  isHistogramFilter,
  isHistoryLimit,
  isSpeedRefreshTicks,
  PracticeHistory,
  sliceSpeedTrace,
  type HistogramFilter,
  type PracticeHistorySnapshot,
  type SpeedRefreshTicks,
  type SpeedTrace,
} from "./core/practiceHistory";
import { analyzeShot, isSuccessfulShot, type ShotResult } from "./core/shotAnalyzer";
import { StatsManager, type StatsSnapshot } from "./core/statsManager";
import {
  analyzeStop, STOP_ANALYSIS_POST_TICKS, STOP_ANALYSIS_PRE_TICKS, type StopAnalysis, type StopSample,
} from "./core/stopAnalysis";
import { StrafeTracker, TICK_MS, type ShotTransition, type StrafeTrackerSnapshot } from "./core/strafeTracker";
import { BotManager, STATIC_BOT_COUNTS, type PracticeMode, type StaticBotCount } from "./game/botManager";
import { givePracticeWeapon, parseChatCommand, type PracticeCommand } from "./game/chatCommands";
import { configurePracticeEnvironment, prepareRound } from "./game/envSetup";
import { PEEK_DISTANCES, PEEK_GAPS, PeekLane, type PeekDistance, type PeekGap } from "./game/peekLane";
import { GRAPH_TEXT_SIZE_OPTIONS, HudController, type GraphTextSize, type ShotFeedback } from "./ui/hudController";

interface PlayerState {
  tracker: StrafeTracker;
  stats: StatsManager;
  details: boolean;
  peekSettings: boolean;
  advancedEnabled: boolean;
  speedGraphEnabled: boolean;
  speedRefreshTicks: SpeedRefreshTicks;
  // Undefined means live. Null is a pause before the first speed sample.
  frozenSpeedTrace: SpeedTrace | null | undefined;
  lastSpeedHudTick: number | undefined;
  histogramEnabled: boolean;
  histogramFilter: HistogramFilter;
  graphTextSize: GraphTextSize;
  historyLimit: number;
  history: PracticeHistory;
  analysis: AnalysisCapture;
  latest: ShotFeedback | null;
  notice: string;
  pawn: CSPlayerPawn | null;
  exposed: boolean;
  exposedSinceMs: number | null;
  dirty: boolean;
}

interface AnalysisShot {
  tick: number;
  speed: number;
  threshold: number;
}

interface AnalysisCapture {
  samples: StopSample[];
  shot: AnalysisShot | null;
  result: StopAnalysis | null;
  trace: SpeedTrace | null;
}

interface PlayerMemory {
  tracker: StrafeTrackerSnapshot;
  stats: StatsSnapshot;
  details: boolean;
  peekSettings?: boolean;
  advancedEnabled?: boolean;
  speedGraphEnabled?: boolean;
  speedRefreshTicks?: SpeedRefreshTicks;
  frozenSpeedTrace?: SpeedTrace | null;
  histogramEnabled?: boolean;
  histogramFilter?: HistogramFilter;
  graphTextSize?: GraphTextSize;
  historyLimit?: number;
  history?: PracticeHistorySnapshot;
  latest: ShotFeedback | null;
  notice: string;
  exposed: boolean;
  exposedSinceMs: number | null;
}

interface ReloadMemory {
  version: 1;
  mode: PracticeMode | "STATIC" | "MOVING_TARGET";
  staticBotCount?: StaticBotCount;
  openStrafe?: boolean;
  peek?: { distance: PeekDistance; gap: PeekGap; botCount: StaticBotCount; strafe: boolean };
  players: [number, PlayerMemory][];
  graphOwnerSlot?: number | null;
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
  analysisReady: boolean;
}

interface RecordedFire {
  fire: GunFire;
  transition: ShotTransition;
}

type PeekSetting =
  | { type: "distance"; value: PeekDistance }
  | { type: "gap"; value: PeekGap }
  | { type: "bot-count"; value: StaticBotCount }
  | { type: "strafe"; value: boolean };

const modesByButton: ReadonlyMap<string, PracticeMode> = new Map([
  ["ModeOpen", "OPEN"], ["ModePeek", "PEEK_CORNER"], ["ModeAnalysis", "ANALYSIS"],
]);
const openBotCountByButton: ReadonlyMap<string, StaticBotCount> = new Map(
  STATIC_BOT_COUNTS.map((count) => [`OpenBotCount${count}`, count]),
);
const peekSettingsByButton: ReadonlyMap<string, PeekSetting> = new Map<string, PeekSetting>([
  ...PEEK_DISTANCES.map((value) => [`PeekDistance_${value}`, { type: "distance", value }] as const),
  ...PEEK_GAPS.map((value) => [`PeekGap_${value}`, { type: "gap", value }] as const),
  ...STATIC_BOT_COUNTS.map((value) => [`PeekBotCount${value}`, { type: "bot-count", value }] as const),
  ["PeekMovementStatic", { type: "strafe", value: false }],
  ["PeekMovementStrafe", { type: "strafe", value: true }],
]);
const historyLimitsByButton: ReadonlyMap<string, number> = new Map(
  HISTORY_LIMIT_OPTIONS.map((limit) => [`History${limit}`, limit]),
);
const histogramFiltersByButton: ReadonlyMap<string, HistogramFilter> = new Map(
  HISTOGRAM_FILTERS.map((filter) => [`HistogramFilter_${filter}`, filter]),
);
const speedRefreshByButton: ReadonlyMap<string, SpeedRefreshTicks> = new Map(
  SPEED_REFRESH_OPTIONS.map((interval) => [`SpeedRefresh${interval}`, interval]),
);
const graphTextSizeByButton: ReadonlyMap<string, GraphTextSize> = new Map(
  GRAPH_TEXT_SIZE_OPTIONS.map((size) => [`GraphTextSize${size}`, size]),
);
const players = new Map<number, PlayerState>();
const bots = new BotManager();
const peekLane = new PeekLane();
const hud = new HudController();
const pendingShots: GunFire[] = [];
const pendingHits: TargetHit[] = [];
let flushQueued = false;
let sampledTick = -1;
let lastWallSpeedTick: number | undefined;
let graphOwnerSlot: number | undefined;

function newAnalysisCapture(): AnalysisCapture {
  return { samples: [], shot: null, result: null, trace: null };
}

function newState(memory?: PlayerMemory): PlayerState {
  const historyLimit = memory?.historyLimit ?? DEFAULT_HISTORY_LIMIT;
  const speedRefreshTicks = memory?.speedRefreshTicks ?? DEFAULT_SPEED_REFRESH_TICKS;
  return {
    tracker: new StrafeTracker(memory?.tracker),
    stats: new StatsManager(memory?.stats),
    details: memory?.details ?? false,
    peekSettings: memory?.peekSettings ?? true,
    advancedEnabled: memory?.advancedEnabled ?? false,
    speedGraphEnabled: memory?.speedGraphEnabled ?? false,
    speedRefreshTicks: isSpeedRefreshTicks(speedRefreshTicks) ? speedRefreshTicks : DEFAULT_SPEED_REFRESH_TICKS,
    frozenSpeedTrace: memory?.frozenSpeedTrace,
    lastSpeedHudTick: undefined,
    histogramEnabled: memory?.histogramEnabled ?? false,
    histogramFilter: isHistogramFilter(memory?.histogramFilter) ? memory.histogramFilter : "all",
    graphTextSize: GRAPH_TEXT_SIZE_OPTIONS.find((size) => size === memory?.graphTextSize) ?? "Default",
    historyLimit: isHistoryLimit(historyLimit) ? historyLimit : DEFAULT_HISTORY_LIMIT,
    history: new PracticeHistory(memory?.history),
    analysis: newAnalysisCapture(),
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
  state.history.resetSpeed();
  state.lastSpeedHudTick = undefined;
  state.analysis = newAnalysisCapture();
  clearExposure(state);
}

function renderPlayer(slot: number, state: PlayerState): void {
  hud.renderSession(slot, bots, peekLane, state, state.stats.summary(), state.latest, state.notice);
  renderAnalysis(slot, state);
  hud.renderHistogramOverlay(slot, state);
  refreshSpeedHud(slot, state, sampledTick, true);
  state.dirty = false;
}

function displayedSpeedTrace(state: PlayerState | undefined, windowTicks: number): SpeedTrace | null {
  if (!state) return null;
  if (state.frozenSpeedTrace === undefined) return state.history.speedTrace(windowTicks);
  return state.frozenSpeedTrace && sliceSpeedTrace(state.frozenSpeedTrace, windowTicks);
}

function speedRefreshDue(lastTick: number | undefined, tick: number, interval: SpeedRefreshTicks): boolean {
  return lastTick === undefined || tick < lastTick || tick - lastTick >= interval;
}

function refreshSpeedHud(slot: number, state: PlayerState, tick: number, force = false): void {
  const capture = bots.mode === "ANALYSIS" ? state.analysis.trace : null;
  if (!state.speedGraphEnabled && !capture) return;
  if (!force && (capture || state.frozenSpeedTrace !== undefined ||
    !speedRefreshDue(state.lastSpeedHudTick, tick, state.speedRefreshTicks))) {
    return;
  }
  hud.renderSpeedGraphOverlay(slot, capture ?? displayedSpeedTrace(state, HUD_SPEED_WINDOW_TICKS));
  state.lastSpeedHudTick = tick;
}

function wallGraphOwner(): PlayerState | undefined {
  return graphOwnerSlot === undefined ? undefined : players.get(graphOwnerSlot);
}

function publishGraphs(state = wallGraphOwner()): void {
  const limit = state?.historyLimit ?? DEFAULT_HISTORY_LIMIT;
  const filter = state?.histogramFilter ?? "all";
  hud.publishHistogramGraph(state?.history.recentAttempts(limit, filter) ?? [], limit, filter);
  publishSpeedGraph(state);
}

function publishSpeedGraph(state: PlayerState | undefined): void {
  hud.publishSpeedGraph(displayedSpeedTrace(state, SPEED_WINDOW_TICKS), state?.frozenSpeedTrace !== undefined);
  lastWallSpeedTick = sampledTick;
}

function renderAnalysis(slot: number, state: PlayerState): void {
  const status = bots.mode === "ANALYSIS"
    ? (state.analysis.shot ? "Capturing shot…" : bots.analysisStatus)
    : null;
  hud.renderAnalysis(slot, status, state.analysis.result);
}

function sampleAnalysis(state: PlayerState, sample: StopSample): void {
  const { samples, shot } = state.analysis;
  samples.push(sample);
  const oldestAllowed = sample.tick - STOP_ANALYSIS_PRE_TICKS - STOP_ANALYSIS_POST_TICKS;
  while (samples[0] && samples[0].tick < oldestAllowed) samples.shift();
  if (!shot || sample.tick < shot.tick + STOP_ANALYSIS_POST_TICKS) return;

  state.analysis.result = analyzeStop(samples, shot);
  const trace = state.history.speedTrace(HUD_SPEED_WINDOW_TICKS);
  state.analysis.trace = trace && { ...trace, threshold: shot.threshold };
  state.analysis.shot = null;
  state.dirty = true;
}

function samplePlayers(tick: number, timeMs: number): boolean {
  let graphsChanged = false;
  let firstActiveSlot: number | undefined;
  bots.update(timeMs / 1000);
  for (const controller of Instance.GetAllPlayerControllers()) {
    if (!isTrainee(controller)) continue;
    const slot = controller.GetPlayerSlot();
    const state = stateFor(slot);
    const pawn = livingPawn(controller);
    if (state.pawn !== (pawn ?? null)) {
      resetTracking(state, pawn ?? null);
      if (graphOwnerSlot === slot) graphsChanged = true;
    }
    if (!pawn) {
      if (state.dirty) renderPlayer(slot, state);
      else if (bots.mode === "ANALYSIS") renderAnalysis(slot, state);
      hud.renderLive(slot, false, false, 0, undefined);
      continue;
    }
    firstActiveSlot ??= slot;

    const { x, y } = pawn.GetAbsVelocity();
    const left = pawn.IsInputPressed(CSInputs.LEFT);
    const right = pawn.IsInputPressed(CSInputs.RIGHT);
    const speed2D = Math.hypot(x, y);
    const weapon = pawn.GetActiveWeapon();
    const threshold = weapon?.IsValid() ? getAccuracyThreshold(weapon.GetData().GetName(), pawn.IsScoped()) : undefined;
    state.history.recordSample(tick, speed2D, threshold);
    const attempt = state.tracker.update({ left, right, speed2D, timeMs });
    if (attempt?.counterPressTime != null) {
      const timingSpans = attempt.timingSpans?.map(({ kind, startTime, endTime }) => ({
        kind, startTick: tickOf(startTime), endTick: tickOf(endTime),
      }));
      state.history.recordAttempt(attempt.deltaTicks, tickOf(attempt.counterPressTime), tick, timingSpans);
      graphOwnerSlot = slot;
      graphsChanged = true;
      hud.renderHistogramOverlay(slot, state);
    }
    if (bots.mode === "ANALYSIS") {
      const grounded = pawn.GetGroundEntity() !== undefined && pawn.GetMoveType() !== CSMoveType.LADDER;
      sampleAnalysis(state, { tick, x, y, left, right, grounded });
    }
    if (state.dirty) renderPlayer(slot, state);
    else if (bots.mode === "ANALYSIS") renderAnalysis(slot, state);
    hud.renderLive(slot, left, right, speed2D, threshold);

    const visible = bots.mode === "PEEK_CORNER" && bots.isExposed(pawn);
    if (!visible) clearExposure(state);
    else if (!state.exposed) {
      state.exposed = true;
      state.exposedSinceMs = timeMs;
    }
  }
  if (firstActiveSlot !== undefined && (graphOwnerSlot === undefined || !players.get(graphOwnerSlot)?.pawn)) {
    graphOwnerSlot = firstActiveSlot;
    graphsChanged = true;
  }
  return graphsChanged;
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
  let graphsChanged = false;
  const sampled = tick !== sampledTick;
  if (sampled) {
    sampledTick = tick;
    graphsChanged = samplePlayers(tick, timeMs);
  }

  // Gun-fire and damage callbacks can arrive in either order during a tick.
  const fired = new Map<CSWeaponBase, RecordedFire>();
  const changed = new Map<number, CSPlayerController>();
  const recordedFires: RecordedFire[] = [];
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
    const firedShot = { fire, transition };
    fired.set(fire.weapon, firedShot);
    recordedFires.push(firedShot);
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
      if (hit.analysisReady && fire.tracker === state.tracker && bots.finishAnalysisTrial(hit.target)) {
        state.analysis.shot = { tick: tickOf(fire.timeMs), speed: fire.shot.speed2D, threshold: fire.shot.threshold };
        state.analysis.result = null;
        state.analysis.trace = null;
      }
    }
    if (!hit.headshot) continue;
    fired.delete(hit.weapon);
    if (isSuccessfulShot(fire.shot.grade)) {
      state.stats.recordValidHit();
      state.notice = "Valid headshot";
      if (bots.mode !== "ANALYSIS") bots.rewardHeadshot(hit.target);
    } else if (fire.shot.grade === "FAIL_MOVING" && bots.mode !== "ANALYSIS") {
      state.notice = "Moving Lucky Shot - 무효";
      Console.Log(`[Counter-Strafe] ${state.notice}`);
    }
  }

  for (const { fire, transition } of recordedFires) {
    const state = players.get(fire.slot);
    if (!state || state.stats !== fire.stats) continue;
    const fireTick = tickOf(fire.timeMs);
    const hit = countedHits.has(fire);
    if (transition.counterPressTime !== null && fire.tracker === state.tracker) {
      state.history.recordAttemptResult(tickOf(transition.counterPressTime), fireTick, hit);
    }
    state.history.recordShot(fireTick, fire.shot.speed2D, fire.shot.threshold, hit);
    graphOwnerSlot = fire.slot;
    graphsChanged = true;
  }
  const owner = wallGraphOwner();
  const refreshWallSpeed = sampled && owner?.pawn && owner.frozenSpeedTrace === undefined &&
    speedRefreshDue(lastWallSpeedTick, tick, owner.speedRefreshTicks);
  if (hud.finishNativeGraphSetup() || graphsChanged) publishGraphs(owner);
  else if (refreshWallSpeed) publishSpeedGraph(owner);
  if (sampled) {
    for (const [slot, state] of players) {
      if (!changed.has(slot)) refreshSpeedHud(slot, state, tick);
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
  peekLane.refreshEntities();
  hud.refreshEntities();
  pendingShots.length = 0;
  pendingHits.length = 0;
  for (const state of players.values()) {
    resetTracking(state, null);
    state.dirty = true;
  }
  sampledTick = -1;
  publishGraphs();
}

function setMode(controller: CSPlayerController, mode: PracticeMode): void {
  bots.setMode(mode);
  for (const state of players.values()) {
    clearExposure(state);
    state.analysis = newAnalysisCapture();
    state.dirty = true;
  }
  const slot = controller.GetPlayerSlot();
  const state = stateFor(slot);
  state.details = false;
  const pawn = livingPawn(controller);
  const lane = mode === "PEEK_CORNER" ? "peek" : mode === "ANALYSIS" ? "analysis" : "open";
  const teleported = pawn && bots.teleportPlayer(pawn, lane);
  if (teleported) {
    resetTracking(state, pawn);
    if (graphOwnerSlot === slot) publishGraphs();
  }
  state.notice = "";
  renderPlayer(slot, state);
}

function applyPeekSetting(setting: PeekSetting): void {
  if (bots.mode !== "PEEK_CORNER") return;
  switch (setting.type) {
    case "distance": peekLane.setDistance(setting.value); break;
    case "gap": peekLane.setGap(setting.value); break;
    case "bot-count": bots.setPeekBotCount(setting.value); break;
    case "strafe": bots.setPeekStrafeEnabled(setting.value); break;
  }
  for (const state of players.values()) {
    clearExposure(state);
    state.dirty = true;
  }
}

function applyCommand(controller: CSPlayerController, command: PracticeCommand): void {
  const slot = controller.GetPlayerSlot();
  const state = stateFor(slot);
  switch (command.type) {
    case "mode":
      if (command.openStrafe !== undefined) bots.setOpenStrafeEnabled(command.openStrafe);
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
        if (graphOwnerSlot === slot) publishGraphs();
        state.notice = "";
      } else {
        state.notice = `Lane ${command.lane} unavailable`;
      }
      break;
    }
    case "reset":
      resetTracking(state, state.pawn);
      state.stats = new StatsManager();
      state.history = new PracticeHistory();
      state.frozenSpeedTrace = undefined;
      state.latest = null;
      state.notice = "Session reset";
      hud.publishStats(controller.GetPlayerName(), state.stats.summary());
      graphOwnerSlot = slot;
      publishGraphs();
      break;
    case "hud":
      state.details = !state.details;
      break;
    case "speed-pause":
      if (bots.mode === "ANALYSIS" && state.analysis.trace) {
        state.analysis.trace = null;
        state.frozenSpeedTrace = undefined;
        state.notice = "Speed graph resumed";
        if (graphOwnerSlot === slot) publishSpeedGraph(state);
        break;
      }
      state.frozenSpeedTrace = state.frozenSpeedTrace === undefined
        ? state.history.speedTrace(HUD_SPEED_WINDOW_TICKS) : undefined;
      state.notice = state.frozenSpeedTrace === undefined ? "Speed graph resumed" : "Speed graph paused";
      if (graphOwnerSlot === slot) publishSpeedGraph(state);
      break;
    case "advanced":
      state.advancedEnabled = command.enabled ?? !state.advancedEnabled;
      state.notice = state.advancedEnabled ? "Advanced stats on" : "Advanced stats off";
      break;
    case "history":
      if (command.limit === null) {
        state.notice = `Recent ${state.historyLimit} attempts · Use !history ${HISTORY_LIMIT_OPTIONS.join(" / ")}`;
        break;
      }
      state.historyLimit = command.limit;
      state.notice = `Recent ${state.historyLimit} attempts`;
      graphOwnerSlot = slot;
      publishGraphs();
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
  if (graphOwnerSlot === playerSlot) {
    graphOwnerSlot = undefined;
    publishGraphs();
  }
});

Instance.OnPlayerReset(({ player }) => {
  bots.onPlayerReset(player);
  const controller = player.GetPlayerController();
  if (!isTrainee(controller)) return;
  const slot = controller.GetPlayerSlot();
  resetTracking(stateFor(slot), player);
  if (graphOwnerSlot === slot) publishGraphs();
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
    analysisReady: bots.isAnalysisTargetReady(player),
  });
  queueTick();
});

Instance.OnPlayerChat(({ player, text }) => {
  if (!isTrainee(player)) return;
  const command = parseChatCommand(text);
  if (command) applyCommand(player, command);
});

// CS2 binds the ping action to MOUSE3 by default. Point scripts receive actions, not raw mouse buttons.
Instance.OnPlayerPing(({ player }) => {
  if (isTrainee(player)) applyCommand(player, { type: "speed-pause" });
});

function stepOption<T>(options: readonly T[], current: T, delta: number): T {
  return options[options.indexOf(current) + delta] ?? current;
}

Instance.OnScriptInput("peek_distance_nearer", () =>
  applyPeekSetting({ type: "distance", value: stepOption(PEEK_DISTANCES, peekLane.distance, -1) }));
Instance.OnScriptInput("peek_distance_farther", () =>
  applyPeekSetting({ type: "distance", value: stepOption(PEEK_DISTANCES, peekLane.distance, 1) }));
Instance.OnScriptInput("peek_gap_narrower", () =>
  applyPeekSetting({ type: "gap", value: stepOption(PEEK_GAPS, peekLane.gap, -1) }));
Instance.OnScriptInput("peek_gap_wider", () =>
  applyPeekSetting({ type: "gap", value: stepOption(PEEK_GAPS, peekLane.gap, 1) }));

Instance.OnCustomHudClicked(({ player, layout, buttonId }) => {
  if (!hud.owns(layout) || !isTrainee(player)) return;
  const slot = player.GetPlayerSlot();
  const state = players.get(slot);
  if (!state?.details) return;
  const mode = modesByButton.get(buttonId);
  const openBotCount = openBotCountByButton.get(buttonId);
  const peekSetting = peekSettingsByButton.get(buttonId);
  const historyLimit = historyLimitsByButton.get(buttonId);
  const histogramFilter = histogramFiltersByButton.get(buttonId);
  const speedRefreshTicks = speedRefreshByButton.get(buttonId);
  const graphTextSize = graphTextSizeByButton.get(buttonId);
  if (mode) setMode(player, mode);
  else if (openBotCount !== undefined && bots.mode === "OPEN") {
    bots.setStaticBotCount(openBotCount);
    for (const playerState of players.values()) playerState.dirty = true;
    renderPlayer(slot, state);
  } else if (buttonId === "ToggleOpenStrafe" && bots.mode === "OPEN") {
    bots.setOpenStrafeEnabled(!bots.openStrafeEnabled);
    for (const playerState of players.values()) playerState.dirty = true;
    renderPlayer(slot, state);
  } else if (buttonId === "TogglePeekSettings" && bots.mode === "PEEK_CORNER") {
    state.peekSettings = !state.peekSettings;
    renderPlayer(slot, state);
  } else if (peekSetting && state.peekSettings && bots.mode === "PEEK_CORNER") {
    applyPeekSetting(peekSetting);
    renderPlayer(slot, state);
  } else if (buttonId === "CloseDetails") applyCommand(player, { type: "hud" });
  else if (buttonId === "ToggleAdvanced") applyCommand(player, { type: "advanced" });
  else if (buttonId === "ToggleSpeedPause") applyCommand(player, { type: "speed-pause" });
  else if (historyLimit !== undefined) applyCommand(player, { type: "history", limit: historyLimit });
  else if (histogramFilter !== undefined) {
    state.histogramFilter = histogramFilter;
    graphOwnerSlot = slot;
    publishGraphs(state);
    renderPlayer(slot, state);
  } else if (speedRefreshTicks !== undefined) {
    state.speedRefreshTicks = speedRefreshTicks;
    if (graphOwnerSlot === slot) publishSpeedGraph(state);
    renderPlayer(slot, state);
  } else if (graphTextSize !== undefined) {
    state.graphTextSize = graphTextSize;
    renderPlayer(slot, state);
  } else if (buttonId === "ToggleSpeedGraph" || buttonId === "ToggleHistogram") {
    if (buttonId === "ToggleSpeedGraph") state.speedGraphEnabled = !state.speedGraphEnabled;
    else state.histogramEnabled = !state.histogramEnabled;
    renderPlayer(slot, state);
  }
});

Instance.OnScriptReload<ReloadMemory>({
  before: () => {
    hud.clearNativeGraphs();
    return {
      version: 1,
      mode: bots.mode,
      staticBotCount: bots.staticBotCount,
      openStrafe: bots.openStrafeEnabled,
      peek: {
        distance: peekLane.distance, gap: peekLane.gap,
        botCount: bots.peekBotCount, strafe: bots.peekStrafeEnabled,
      },
      graphOwnerSlot: graphOwnerSlot ?? null,
      players: [...players].map(([slot, state]) => [slot, {
        tracker: state.tracker.snapshot(), stats: state.stats.snapshot(), details: state.details,
        peekSettings: state.peekSettings,
        advancedEnabled: state.advancedEnabled, historyLimit: state.historyLimit, history: state.history.snapshot(),
        speedGraphEnabled: state.speedGraphEnabled, histogramEnabled: state.histogramEnabled,
        histogramFilter: state.histogramFilter,
        speedRefreshTicks: state.speedRefreshTicks, graphTextSize: state.graphTextSize,
        ...(state.frozenSpeedTrace === undefined ? {} : { frozenSpeedTrace: state.frozenSpeedTrace }),
        latest: state.latest, notice: state.notice, exposed: state.exposed, exposedSinceMs: state.exposedSinceMs,
      }]),
    };
  },
  after: (memory) => {
    graphOwnerSlot = undefined;
    if (memory?.version === 1) {
      const count = STATIC_BOT_COUNTS.find((option) => option === memory.staticBotCount);
      if (count !== undefined) bots.setStaticBotCount(count);
      bots.setOpenStrafeEnabled(memory.openStrafe ?? (memory.mode === "MOVING_TARGET"));
      const peek = memory.peek;
      if (peek) {
        const distance = PEEK_DISTANCES.find((option) => option === peek.distance);
        const gap = PEEK_GAPS.find((option) => option === peek.gap);
        const peekCount = STATIC_BOT_COUNTS.find((option) => option === peek.botCount);
        if (distance !== undefined) peekLane.setDistance(distance);
        if (gap !== undefined) peekLane.setGap(gap);
        if (peekCount !== undefined) bots.setPeekBotCount(peekCount);
        bots.setPeekStrafeEnabled(peek.strafe === true);
      }
      bots.setMode(memory.mode === "STATIC" || memory.mode === "MOVING_TARGET" ? "OPEN" : memory.mode);
    }
    resetRound();
    players.clear();
    if (memory?.version === 1) {
      for (const [slot, saved] of memory.players) {
        const controller = Instance.GetPlayerController(slot);
        if (!isTrainee(controller)) continue;
        hud.clearPlayer(slot);
        const state = newState(saved);
        state.pawn = livingPawn(controller) ?? null;
        players.set(slot, state);
      }
      if (memory.graphOwnerSlot != null && players.has(memory.graphOwnerSlot)) graphOwnerSlot = memory.graphOwnerSlot;
    }
    publishGraphs();
    Instance.SetNextThink(Instance.GetGameTime());
  },
});

Console.Log("[Counter-Strafe] Script loaded");
