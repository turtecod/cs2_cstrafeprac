import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { CSPlayerPawn, Entity } from "cs_script/point_script";
import type { BotManager } from "../src/game/botManager";

type Position = ReturnType<Entity["GetAbsOrigin"]>;

class MockMarker {
  constructor(private readonly x: number, private readonly classname = "info_teleport_destination") {}

  IsValid() { return true; }
  GetClassName() { return this.classname; }
  GetAbsOrigin() { return { x: this.x, y: 0, z: 0 }; }
  GetAbsAngles() { return { pitch: 0, yaw: 90, roll: 0 }; }
}

class MockPawn {
  readonly teleports: Position[] = [];
  position: Position | undefined;

  constructor(private readonly controller: MockController) {}

  IsValid() { return true; }
  IsAlive() { return true; }
  GetOriginalPlayerController() { return this.controller; }
  GetPlayerController() { return this.controller; }
  GetTeamNumber() { return this.controller.GetTeamNumber(); }
  Teleport({ position }: { position?: Position }) {
    assert.ok(position);
    this.teleports.push(position);
    this.position = position;
  }

  Move({ position }: Parameters<Entity["Move"]>[0]) { this.position = position; }
  SetEyeAngles() {}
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
}

const namedMarkers = new Map<string, MockMarker[]>();
const controllers: MockController[] = [];
const convars = new Map<string, unknown>();
let gameTime = 0;

export const Entities = {
  FindByName: (name: string) => namedMarkers.get(name) ?? [],
};
export const Instance = {
  GetAllPlayerControllers: () => controllers,
};
export const Console = {
  Log() {},
  SetConvar(name: string, value: unknown) { convars.set(name, value); },
};
export const CSDamageFlags = { PREVENT_DEATH: 1 };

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

function loadMap(staticMarkerCount = 20) {
  namedMarkers.clear();
  convars.clear();
  controllers.length = 0;
  gameTime = 0;
  const trainee = new MockController(false, 3);
  const friendlyBot = new MockController(true, 3);
  controllers.push(trainee, friendlyBot);
  for (const [index, name] of [
    "bot_spot_1", "bot_spot_2", "bot_spot_3", "bot_spot_4", "bot_spot_5", "bot_spot_6",
    "spawn_lane_open", "spawn_lane_peek",
  ].entries()) {
    namedMarkers.set(name, [new MockMarker(index + 1)]);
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
  return { friendlyBot, markerXs, targets };
}

function think(manager: BotManager) {
  gameTime += 1;
  manager.update(gameTime);
}

function managedPawns(manager: BotManager, targets: readonly MockController[]): MockPawn[] {
  return targets.map(({ pawn }) => pawn).filter((pawn) => manager.isManagedTarget(pawn.asPawn()));
}

test("STATIC picks 1, 5, 10, or 20 opposing bots across distinct valid spawn points", async (t) => {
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

test("a STATIC headshot moves only the target hit and leaves a full marker pool unchanged", async (t) => {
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

test("reducing the STATIC quota keeps standing bots apart until the engine removes the surplus", async (t) => {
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

test("moving and peek modes keep one target while STATIC remembers its selected quota", async () => {
  const { targets } = loadMap();
  controllers.push(...targets);
  const manager = await newBotManager();
  manager.resetRound();
  manager.setStaticBotCount(10);
  think(manager);

  for (const [mode, x] of [["MOVING_TARGET", 5], ["PEEK_CORNER", 4]] as const) {
    manager.setMode(mode);
    think(manager);
    assert.equal(convars.get("bot_quota"), 1);
    assert.deepEqual(managedPawns(manager, targets).map((pawn) => pawn.position?.x), [x]);
    assert.equal(manager.staticBotCount, 10);
  }

  manager.setMode("STATIC");
  think(manager);
  assert.equal(convars.get("bot_quota"), 10);
  assert.equal(managedPawns(manager, targets).length, 10);
});

test("STATIC caps the quota to distinct valid markers and keeps the desired count across rounds", async () => {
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

test("legacy maps keep the single STATIC target and cycle through the old spots", async () => {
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
