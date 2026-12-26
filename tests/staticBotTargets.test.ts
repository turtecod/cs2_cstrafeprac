import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { CSPlayerPawn, Entity, Instance as ValveInstance } from "cs_script/point_script";
import type { BotManager } from "../src/game/botManager";

type Position = ReturnType<Entity["GetAbsOrigin"]>;
type Angles = ReturnType<Entity["GetAbsAngles"]>;

class MockMarker {
  constructor(private readonly origin: number | Position, private readonly classname = "info_teleport_destination") {}

  IsValid() { return true; }
  GetClassName() { return this.classname; }
  GetAbsOrigin() { return typeof this.origin === "number" ? { x: this.origin, y: 0, z: 0 } : this.origin; }
  GetAbsAngles() { return { pitch: 0, yaw: 90, roll: 0 }; }
}

class MockPawn {
  readonly teleports: Position[] = [];
  readonly moves: Position[] = [];
  position: Position | undefined;
  angles: Angles | undefined;
  velocity: Position = { x: 0, y: 0, z: 0 };
  inputs = 0;

  constructor(private readonly controller: MockController) {}

  IsValid() { return true; }
  IsAlive() { return true; }
  GetOriginalPlayerController() { return this.controller; }
  GetPlayerController() { return this.controller; }
  GetTeamNumber() { return this.controller.GetTeamNumber(); }
  GetAbsOrigin() { return this.position ?? { x: 0, y: 0, z: 0 }; }
  GetAbsVelocity() { return this.velocity; }
  GetEyeAngles() { return this.angles ?? { pitch: 0, yaw: 0, roll: 0 }; }
  GetEyePosition() {
    const position = this.GetAbsOrigin();
    return { ...position, z: position.z + 64 };
  }
  IsInputPressed(input: number) { return (this.inputs & input) !== 0; }
  Teleport({ position }: { position?: Position }) {
    assert.ok(position);
    this.teleports.push(position);
    this.position = position;
  }

  Move({ position, angles }: Parameters<Entity["Move"]>[0]) {
    if (position) {
      this.moves.push(position);
      this.position = position;
    }
    if (angles) this.angles = angles;
  }
  SetEyeAngles(angles: Angles) { this.angles = angles; }
  SetHealth() {}

  asPawn(): CSPlayerPawn {
    return this as unknown as CSPlayerPawn;
  }
}

class MockController {
  readonly pawn = new MockPawn(this);

  constructor(private readonly bot: boolean, private readonly team: number) {}

  IsValid() { return true; }
  IsConnected() { return true; }
  IsObserving() { return false; }
  IsBot() { return this.bot; }
  GetTeamNumber() { return this.team; }
  GetPlayerPawn() { return this.pawn; }
  GetControlledBotPawn() { return undefined; }
}

const namedMarkers = new Map<string, MockMarker[]>();
const controllers: MockController[] = [];
const convars = new Map<string, unknown>();
const consoleMessages: string[] = [];
let gameTime = 0;
let movementBlocked = false;
let blockDescendingSweep = false;
let movementTraces = 0;
const obstacle = {
  IsValid: () => true,
  GetClassName: () => "func_brush",
  GetEntityName: () => "analysis_test_wall",
};

export const Entities = {
  FindByName: (name: string) => namedMarkers.get(name) ?? [],
};
export const Instance = {
  GetAllPlayerControllers: () => controllers,
  GetGameTime: () => gameTime,
  QueueAfterThinks: (callback: () => void) => callback(),
  TraceLine: ({ start, end }: Parameters<typeof ValveInstance.TraceLine>[0]) => ({
    didHit: Math.abs(start.y) >= 64 || Math.abs(end.y) >= 64,
    startedInSolid: false,
  }),
  TracePlayer: ({ start, end }: Parameters<typeof ValveInstance.TracePlayer>[0]) => {
    if (end) movementTraces++;
    const hitFloor = blockDescendingSweep && end !== undefined && end.z < start.z;
    const didHit = hitFloor || (end !== undefined && movementBlocked);
    return {
      didHit,
      startedInSolid: false,
      fraction: didHit ? 0.5 : 1,
      end: didHit ? start : end ?? start,
      normal: hitFloor ? { x: 0, y: 0, z: 1 } : { x: 0, y: -1, z: 0 },
      ...(movementBlocked ? { hitEntity: obstacle } : {}),
    };
  },
};
export const Console = {
  Log(message: string) { consoleMessages.push(message); },
  SetConvar(name: string, value: unknown) { convars.set(name, value); },
};
export const CSDamageFlags = { PREVENT_DEATH: 1 };
export const CSInputs = { LEFT: 1 << 2, RIGHT: 1 << 3 };

async function newBotManager(): Promise<BotManager> {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "cs_script/point_script") return { url: import.meta.url, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
  try {
    const { BotManager } = await import("../src/game/botManager");
    return new BotManager();
  } finally {
    hooks.deregister();
  }
}

const analysisRoutes = [
  { hide: { x: 120, y: -80, z: 0 }, stop: { x: 120, y: -16, z: 0 } },
  { hide: { x: 120, y: 80, z: 0 }, stop: { x: 120, y: 16, z: 0 } },
] as const;

function loadMap(staticMarkerCount = 20) {
  namedMarkers.clear();
  convars.clear();
  consoleMessages.length = 0;
  controllers.length = 0;
  gameTime = 0;
  movementBlocked = false;
  blockDescendingSweep = false;
  movementTraces = 0;
  const trainee = new MockController(false, 3);
  trainee.pawn.position = { x: -96, y: 0, z: 0 };
  const friendlyBot = new MockController(true, 3);
  controllers.push(trainee, friendlyBot);
  for (const [index, name] of [
    "bot_spot_1", "bot_spot_2", "bot_spot_3", "bot_spot_4", "bot_spot_5", "bot_spot_6",
    "spawn_lane_open", "spawn_lane_peek",
  ].entries()) {
    namedMarkers.set(name, [new MockMarker(index + 1)]);
  }
  namedMarkers.set("spawn_lane_analysis", [new MockMarker(trainee.pawn.position)]);
  for (const [index, side] of ["left", "right"].entries()) {
    const route = analysisRoutes[index];
    assert.ok(route);
    namedMarkers.set(`bot_analysis_${side}_hide`, [new MockMarker(route.hide)]);
    namedMarkers.set(`bot_analysis_${side}_stop`, [new MockMarker(route.stop)]);
  }
  const markerXs = Array.from({ length: staticMarkerCount }, (_, index) => 100 + index * 32);
  if (markerXs.length > 0) {
    namedMarkers.set("bot_static_spot", [
      new MockMarker(9999, "info_target"),
      new MockMarker(100),
      ...markerXs.map((x) => new MockMarker(x)),
    ]);
  }
  const targets = Array.from({ length: 20 }, () => new MockController(true, 2));
  return { trainee: trainee.pawn, friendlyBot, markerXs, targets };
}

function think(manager: BotManager) {
  gameTime += 1;
  manager.update(gameTime);
}

function advance(manager: BotManager, ticks: number) {
  for (let tick = 0; tick < ticks; tick++) {
    gameTime += 1 / 64;
    manager.update(gameTime);
  }
}

function managedPawns(manager: BotManager, targets: readonly MockController[]): MockPawn[] {
  return targets.map(({ pawn }) => pawn).filter((pawn) => manager.isManagedTarget(pawn.asPawn()));
}

test("OPEN picks 1, 5, 10, or 20 opposing bots across distinct valid spawn points", async (t) => {
  const random = t.mock.method(Math, "random", () => 0.5);
  const { friendlyBot, markerXs, targets } = loadMap();
  const manager = await newBotManager();
  manager.resetRound();
  assert.equal(manager.staticBotCount, 1);

  let connected = 0;
  for (const count of [1, 5, 10, 20] as const) {
    manager.setStaticBotCount(count);
    assert.equal(manager.staticBotCount, count);
    assert.equal(convars.get("bot_quota"), count);
    // CS2 may take multiple thinks to spawn bots after a quota change.
    think(manager);
    controllers.push(...targets.slice(connected, count));
    connected = count;
    think(manager);

    const pawns = managedPawns(manager, targets);
    assert.equal(pawns.length, count);
    assert.equal(new Set(pawns.map((pawn) => pawn.position?.x)).size, count);
    assert.ok(pawns.every((pawn) => pawn.position && markerXs.includes(pawn.position.x)));
    assert.equal(manager.isManagedTarget(friendlyBot.pawn.asPawn()), false);
    assert.deepEqual(friendlyBot.pawn.teleports, []);
    assert.equal(manager.modeIssue, "");
  }
  assert.ok(random.mock.callCount() > 0);
});

test("an OPEN headshot moves only the target hit and leaves a full marker pool unchanged", async (t) => {
  t.mock.method(Math, "random", () => 0.5);
  const { markerXs, targets } = loadMap();
  controllers.push(...targets);
  const manager = await newBotManager();
  manager.resetRound();
  manager.setStaticBotCount(5);
  think(manager);

  const [hit, ...otherPawns] = managedPawns(manager, targets);
  assert.ok(hit);
  assert.equal(otherPawns.length, 4);
  const occupied = [hit, ...otherPawns].map((pawn) => pawn.position?.x);
  const otherPositions = otherPawns.map((pawn) => pawn.position);
  const otherTeleportCounts = otherPawns.map((pawn) => pawn.teleports.length);
  manager.rewardHeadshot(hit.asPawn());
  assert.ok(hit.position && markerXs.includes(hit.position.x));
  assert.ok(!occupied.includes(hit.position.x), "the hit target must go to a previously free marker");
  assert.deepEqual(otherPawns.map((pawn) => pawn.position), otherPositions);
  assert.deepEqual(otherPawns.map((pawn) => pawn.teleports.length), otherTeleportCounts);

  hit.position = { x: -32, y: 0, z: 0 };
  manager.onPlayerReset(hit.asPawn());
  think(manager);
  assert.equal(manager.isManagedTarget(hit.asPawn()), true);
  assert.ok(hit.position && markerXs.includes(hit.position.x));
  assert.ok(!otherPawns.some((pawn) => pawn.position?.x === hit.position?.x));
  assert.deepEqual(otherPawns.map((pawn) => pawn.position), otherPositions);

  manager.setStaticBotCount(20);
  think(manager);
  const fullPool = managedPawns(manager, targets);
  assert.equal(fullPool.length, 20);
  const positions = fullPool.map((pawn) => pawn.position);
  const teleportCounts = fullPool.map((pawn) => pawn.teleports.length);
  for (const pawn of fullPool) manager.rewardHeadshot(pawn.asPawn());
  assert.deepEqual(fullPool.map((pawn) => pawn.position), positions);
  assert.deepEqual(fullPool.map((pawn) => pawn.teleports.length), teleportCounts);
});

test("reducing the OPEN quota keeps standing bots apart until the engine removes the surplus", async (t) => {
  t.mock.method(Math, "random", () => 0.5);
  const { targets } = loadMap();
  controllers.push(...targets);
  const manager = await newBotManager();
  manager.resetRound();
  manager.setStaticBotCount(20);
  think(manager);

  const positions = targets.map(({ pawn }) => pawn.position);
  const teleportCounts = targets.map(({ pawn }) => pawn.teleports.length);
  manager.setStaticBotCount(5);
  think(manager);
  assert.equal(convars.get("bot_quota"), 5);
  const [hit, ...otherManaged] = managedPawns(manager, targets);
  assert.ok(hit);
  assert.equal(otherManaged.length, 4);
  manager.rewardHeadshot(hit.asPawn());
  assert.deepEqual(targets.map(({ pawn }) => pawn.position), positions);
  assert.deepEqual(targets.map(({ pawn }) => pawn.teleports.length), teleportCounts);

  const survivors = targets.slice(-5);
  controllers.splice(2, targets.length, ...survivors);
  think(manager);
  const managed = managedPawns(manager, targets);
  assert.deepEqual(managed, survivors.map(({ pawn }) => pawn));
  assert.equal(new Set(managed.map((pawn) => pawn.position?.x)).size, 5);
  assert.deepEqual(managed.map((pawn) => pawn.position), positions.slice(-5));
  assert.deepEqual(managed.map((pawn) => pawn.teleports.length), teleportCounts.slice(-5));
});

test("analysis and legacy peek keep one target while OPEN remembers its selected quota", async () => {
  const { targets } = loadMap();
  controllers.push(...targets);
  const manager = await newBotManager();
  manager.resetRound();
  manager.setStaticBotCount(10);
  think(manager);

  for (const [mode, x] of [["ANALYSIS", 120], ["PEEK_CORNER", 4]] as const) {
    manager.setMode(mode);
    think(manager);
    assert.equal(convars.get("bot_quota"), 1);
    assert.deepEqual(managedPawns(manager, targets).map((pawn) => pawn.position?.x), [x]);
    assert.equal(manager.staticBotCount, 10);
  }

  manager.setMode("OPEN");
  think(manager);
  assert.equal(convars.get("bot_quota"), 10);
  assert.equal(managedPawns(manager, targets).length, 10);
});

test("OPEN caps the quota to distinct valid markers and keeps the desired count across rounds", async () => {
  const { markerXs, targets } = loadMap(3);
  controllers.push(...targets);
  const manager = await newBotManager();
  manager.setStaticBotCount(20);

  for (let round = 0; round < 2; round++) {
    manager.resetRound();
    think(manager);
    assert.equal(manager.staticBotCount, 20);
    assert.equal(convars.get("bot_quota"), 3);
    assert.match(manager.modeIssue, /3\/20.*bot_static_spot/);
    assert.deepEqual(new Set(managedPawns(manager, targets).map((pawn) => pawn.position?.x)), new Set(markerXs));
  }
});

test("legacy maps keep the single OPEN target and cycle through the old spots", async () => {
  const { targets } = loadMap(0);
  controllers.push(...targets);
  const manager = await newBotManager();
  manager.resetRound();
  think(manager);
  assert.equal(manager.staticBotCount, 1);
  assert.equal(convars.get("bot_quota"), 1);
  const [target, ...others] = managedPawns(manager, targets);
  assert.ok(target);
  assert.deepEqual(others, []);
  assert.equal(manager.modeIssue, "");
  assert.equal(target.position?.x, 1);
  for (const x of [2, 3, 1]) {
    manager.rewardHeadshot(target.asPawn());
    assert.equal(target.position?.x, x);
  }

  manager.setStaticBotCount(5);
  think(manager);
  assert.equal(manager.staticBotCount, 5);
  assert.equal(convars.get("bot_quota"), 1);
  assert.match(manager.modeIssue, /1\/5.*bot_static_spot/);
  assert.equal(managedPawns(manager, targets).length, 1);
});

test("OPEN strafes near its home, faces the trainee, and stops at a blocked hull", async (t) => {
  t.mock.method(Math, "random", () => 0.5);
  const { trainee, targets } = loadMap(1);
  controllers.push(...targets.slice(0, 1));
  const manager = await newBotManager();
  manager.resetRound();
  advance(manager, 64);
  const [bot] = managedPawns(manager, targets);
  assert.ok(bot);
  const home = bot.GetAbsOrigin();
  assert.equal(manager.mode, "OPEN");
  assert.equal(manager.openStrafeEnabled, false);
  assert.equal(bot.moves.length, 0);

  manager.setOpenStrafeEnabled(true);
  advance(manager, 192);
  const first = bot.moves[0];
  assert.ok(first && first.y !== home.y);
  assert.ok(Math.abs(first.x - home.x) < 1e-6, "initial motion is lateral to the trainee");
  assert.ok(movementTraces > 0);
  assert.ok(bot.moves.every((position) => Math.hypot(position.x - home.x, position.y - home.y) <= 32 + 1e-6));
  assert.ok(facingAlignment(bot, trainee) > 0.98);

  const beforeBlock = bot.moves.length;
  movementBlocked = true;
  trainee.position = { x: home.x, y: 160, z: 0 };
  advance(manager, 128);
  assert.equal(bot.moves.length, beforeBlock);
  assert.ok(facingAlignment(bot, trainee) > 0.98, "the target keeps facing the trainee even while stationary");

  manager.setOpenStrafeEnabled(false);
  movementBlocked = false;
  advance(manager, 128);
  assert.equal(bot.moves.length, beforeBlock);
});

function facingAlignment(bot: MockPawn, trainee: MockPawn): number {
  const botOrigin = bot.GetAbsOrigin();
  const traineeOrigin = trainee.GetAbsOrigin();
  const dx = traineeOrigin.x - botOrigin.x;
  const dy = traineeOrigin.y - botOrigin.y;
  const yaw = bot.GetEyeAngles().yaw * Math.PI / 180;
  return (Math.cos(yaw) * dx + Math.sin(yaw) * dy) / Math.hypot(dx, dy);
}

test("ANALYSIS waits for genuine lateral movement, exposes a stopped bot, and finishes each trial once", async (t) => {
  let random = 0.1;
  t.mock.method(Math, "random", () => random);
  const { trainee, targets } = loadMap();
  trainee.SetEyeAngles({ pitch: 0, yaw: 90, roll: 0 });
  controllers.push(...targets.slice(0, 2));
  const manager = await newBotManager();
  manager.setMode("ANALYSIS");
  manager.resetRound();
  advance(manager, 1);
  const [bot, ...others] = managedPawns(manager, targets);
  assert.ok(bot);
  assert.equal(others.length, 0);
  assert.equal(convars.get("bot_quota"), 1);
  assert.equal(manager.modeIssue, "");
  assert.equal(manager.isAnalysisTargetReady(bot.asPawn()), false);
  assert.equal(manager.finishAnalysisTrial(bot.asPawn()), false);
  const route = analysisRoutes.find(({ hide }) => hide.y === bot.position?.y);
  assert.ok(route);
  assert.deepEqual(bot.position, route.hide);

  advance(manager, 64);
  trainee.inputs = CSInputs.LEFT;
  trainee.velocity = { x: 0, y: 200, z: 0 };
  advance(manager, 64);
  trainee.velocity = { x: 130, y: 0, z: 0 };
  advance(manager, 64);
  trainee.inputs = CSInputs.LEFT | CSInputs.RIGHT;
  trainee.velocity = { x: 200, y: 0, z: 0 };
  advance(manager, 64);
  assert.equal(bot.moves.length, 0);

  trainee.inputs = CSInputs.LEFT;
  advance(manager, 1);
  assert.equal(bot.moves.length, 0, "emergence does not start on the trigger tick");
  movementBlocked = true;
  advance(manager, 64);
  assert.ok(movementTraces > 0);
  assert.equal(bot.moves.length, 0);
  assert.deepEqual(bot.position, route.hide);
  assert.equal(manager.analysisStatus, "Target path blocked");
  assert.equal(manager.isAnalysisTargetReady(bot.asPawn()), false);
  const blockedMessages = () => consoleMessages.filter((message) =>
    message.startsWith("[Counter-Strafe] ANALYSIS left path blocked"));
  assert.equal(blockedMessages().length, 1);
  const diagnostic = blockedMessages()[0];
  assert.ok(diagnostic);
  assert.match(diagnostic, /startedInSolid=false/);
  assert.match(diagnostic, /fraction=0\.5/);
  assert.match(diagnostic, /normal=/);
  assert.match(diagnostic, /hit=.*(?:func_brush|analysis_test_wall)/);

  movementBlocked = false;
  for (let tick = 0; tick < 64 && bot.moves.length === 0; tick++) advance(manager, 1);
  assert.ok(bot.moves.length > 0);
  assert.equal(manager.isAnalysisTargetReady(bot.asPawn()), false);
  const resumedPosition = bot.GetAbsOrigin();
  movementBlocked = true;
  advance(manager, 10);
  assert.deepEqual(bot.position, resumedPosition);
  assert.equal(blockedMessages().length, 2);
  movementBlocked = false;
  advance(manager, 128);
  assert.ok(bot.moves.length > 1);
  assert.ok(bot.moves.every((position) =>
    position.x === route.hide.x && position.z === route.hide.z &&
    position.y >= Math.min(route.hide.y, route.stop.y) && position.y <= Math.max(route.hide.y, route.stop.y)));
  assert.deepEqual(bot.position, route.stop);
  assert.equal(manager.isAnalysisTargetReady(bot.asPawn()), true);
  assert.deepEqual(manager.protectTarget({ player: bot.asPawn(), damageFlags: 0 }), {
    damageFlags: CSDamageFlags.PREVENT_DEATH,
  });

  trainee.inputs = 0;
  trainee.velocity = { x: 0, y: 0, z: 0 };
  random = 0.9;
  assert.equal(manager.finishAnalysisTrial(bot.asPawn()), true);
  assert.equal(manager.finishAnalysisTrial(bot.asPawn()), false);
  assert.equal(manager.isAnalysisTargetReady(bot.asPawn()), false);
  advance(manager, 128);
  assert.deepEqual(bot.position, analysisRoutes.find((candidate) => candidate !== route)?.hide);
  assert.equal(manager.isAnalysisTargetReady(bot.asPawn()), false);
});

test("ANALYSIS sweeps horizontally at the live settled height through its final step", async (t) => {
  t.mock.method(Math, "random", () => 0.1);
  const { trainee, targets } = loadMap();
  controllers.push(...targets.slice(0, 1));
  const manager = await newBotManager();
  manager.setMode("ANALYSIS");
  manager.resetRound();
  advance(manager, 1);
  const [bot] = managedPawns(manager, targets);
  assert.ok(bot);
  const { hide, stop } = analysisRoutes[0];
  assert.deepEqual(bot.position, hide);

  // The engine has settled the pawn slightly above the Hammer marker's Z.
  const settledHeight = hide.z + 0.125;
  bot.position = { ...hide, z: settledHeight };
  blockDescendingSweep = true;
  trainee.inputs = CSInputs.LEFT;
  trainee.velocity = { x: 0, y: 200, z: 0 };
  advance(manager, 128);

  assert.ok(movementTraces > 0);
  assert.equal(manager.isAnalysisTargetReady(bot.asPawn()), true);
  assert.ok(bot.moves.every(({ z }) => z === settledHeight));
  assert.deepEqual(bot.position, { ...stop, z: settledHeight });
  assert.equal(consoleMessages.filter((message) => message.includes("path blocked")).length, 0);
});

test("ANALYSIS reports missing or invalid routes and keeps the bot quota at zero", async () => {
  const { targets } = loadMap();
  controllers.push(...targets.slice(0, 1));
  const manager = await newBotManager();
  manager.setMode("ANALYSIS");
  namedMarkers.delete("bot_analysis_right_stop");

  manager.resetRound();
  advance(manager, 64);
  assert.equal(convars.get("bot_quota"), 0);
  assert.match(manager.modeIssue, /bot_analysis_right_stop/);
  assert.equal(managedPawns(manager, targets).length, 0);

  namedMarkers.set("bot_analysis_right_stop", [new MockMarker({ x: 120, y: 16, z: 6 })]);
  manager.resetRound();
  advance(manager, 64);
  assert.equal(convars.get("bot_quota"), 0);
  assert.match(manager.modeIssue, /level/);
  assert.equal(managedPawns(manager, targets).length, 0);
});
