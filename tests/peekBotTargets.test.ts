import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { CSPlayerPawn, Entity, Instance as ValveInstance } from "cs_script/point_script";
import type { BotManager } from "../src/game/botManager";

type Position = ReturnType<Entity["GetAbsOrigin"]>;

function marker(position: Position, classname = "info_teleport_destination", yaw = 0) {
  return {
    IsValid: () => true,
    GetClassName: () => classname,
    GetAbsOrigin: () => position,
    GetAbsAngles: () => ({ pitch: 0, yaw, roll: 0 }),
  };
}

class Pawn {
  position: Position = { x: -96, y: 0, z: 0 };
  readonly moves: Position[] = [];

  constructor(private readonly controller: Controller) {}

  IsValid() { return true; }
  IsAlive() { return true; }
  GetOriginalPlayerController() { return this.controller; }
  GetPlayerController() { return this.controller; }
  GetTeamNumber() { return this.controller.GetTeamNumber(); }
  GetAbsOrigin() { return this.position; }
  GetEyePosition() { return { ...this.position, z: this.position.z + 64 }; }
  SetEyeAngles() {}
  SetHealth() {}

  Teleport({ position }: { position?: Position }) {
    assert.ok(position);
    this.position = position;
  }

  Move({ position }: Parameters<Entity["Move"]>[0]) {
    assert.ok(position);
    this.moves.push(position);
    this.position = position;
  }

  asPawn(): CSPlayerPawn {
    return this as unknown as CSPlayerPawn;
  }
}

class Controller {
  readonly pawn = new Pawn(this);

  constructor(private readonly bot: boolean, private readonly team: number) {}

  IsValid() { return true; }
  IsConnected() { return true; }
  IsObserving() { return false; }
  IsBot() { return this.bot; }
  GetTeamNumber() { return this.team; }
  GetPlayerPawn() { return this.pawn; }
}

const markers = new Map<string, ReturnType<typeof marker>[]>();
const controllers: Controller[] = [];
let quota: unknown;
let gameTime = 0;
let visibleTargetY: number | undefined;
let movementBlocked = false;
let movementTraces = 0;

export const Entities = {
  FindByName: (name: string) => markers.get(name) ?? [],
};
export const Instance = {
  GetAllPlayerControllers: () => controllers,
  GetGameTime: () => gameTime,
  TraceLine: ({ end }: Parameters<typeof ValveInstance.TraceLine>[0]) => ({
    didHit: end.y !== visibleTargetY,
    startedInSolid: false,
  }),
  TracePlayer: ({ start, end }: Parameters<typeof ValveInstance.TracePlayer>[0]) => {
    if (end) movementTraces++;
    return {
      didHit: movementBlocked,
      startedInSolid: false,
      fraction: movementBlocked ? 0.5 : 1,
      end: movementBlocked ? start : end ?? start,
      normal: { x: 0, y: 0, z: 0 },
    };
  },
};
export const Console = {
  Log() {},
  SetConvar(name: string, value: unknown) {
    if (name === "bot_quota") quota = value;
  },
};
export const CSDamageFlags = { PREVENT_DEATH: 1 };
export const CSInputs = { LEFT: 1 << 2, RIGHT: 1 << 3 };

async function newManager(): Promise<BotManager> {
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

const boundary = { x: 8, y: 16, z: 0 };
const nearer = { x: 8, y: 48, z: 0 };
const farther = { x: 120, y: 112, z: 0 };
const legacy = { x: 16, y: 128, z: 0 };

function loadMap() {
  markers.clear();
  markers.set("spawn_lane_peek", [marker({ x: -96, y: 0, z: 0 })]);
  markers.set("peek_bot_boundary", [marker(boundary, "info_target", 90)]);
  markers.set("bot_spot_4", [marker(legacy)]);
  markers.set("bot_peek_spot", [
    marker(nearer),
    marker(nearer),
    marker(farther),
    marker({ x: 128, y: 47, z: 0 }),
    marker({ x: 128, y: 180, z: 0 }, "info_target"),
  ]);
  quota = undefined;
  gameTime = 0;
  visibleTargetY = undefined;
  movementBlocked = false;
  movementTraces = 0;
  const trainee = new Controller(false, 3);
  const friendly = new Controller(true, 3);
  const targets = Array.from({ length: 4 }, () => new Controller(true, 2));
  controllers.splice(0, controllers.length, trainee, friendly, ...targets);
  return { trainee: trainee.pawn, friendly: friendly.pawn, targets: targets.map(({ pawn }) => pawn) };
}

function advance(manager: BotManager, ticks = 1) {
  for (let tick = 0; tick < ticks; tick++) {
    gameTime += 1 / 64;
    manager.update(gameTime);
  }
}

test("PEEK assigns distinct compliant homes and tests exposure to any managed enemy", async () => {
  const { trainee, friendly, targets } = loadMap();
  markers.delete("bot_spot_4");
  const manager = await newManager();
  manager.setMode("PEEK_CORNER");
  manager.setPeekBotCount(5);
  assert.equal(quota, undefined);
  assert.equal(manager.peekStrafeEnabled, false);
  manager.resetRound();
  advance(manager);

  assert.equal(manager.peekBotCount, 5);
  assert.equal(quota, 2);
  assert.doesNotMatch(manager.modeIssue, /bot_spot_4/);
  assert.equal(manager.isManagedTarget(friendly.asPawn()), false);
  const active = targets.filter((pawn) => manager.isManagedTarget(pawn.asPawn()));
  assert.deepEqual(new Set(active.map((pawn) => pawn.position)), new Set([nearer, farther]));
  assert.equal(active.length, 2);
  assert.equal(manager.isExposed(trainee.asPawn()), false);
  visibleTargetY = active[1]?.position.y;
  assert.equal(manager.isExposed(trainee.asPawn()), true);
});

test("PEEK rejects an invalid new layout and preserves untouched legacy maps", async () => {
  const { targets } = loadMap();
  markers.set("peek_bot_boundary", [marker(boundary, "info_teleport_destination", 90)]);
  const manager = await newManager();
  manager.setMode("PEEK_CORNER");
  manager.setPeekBotCount(20);
  manager.setPeekStrafeEnabled(true);
  manager.resetRound();
  advance(manager, 128);

  assert.equal(quota, 0);
  assert.equal(targets.some((pawn) => manager.isManagedTarget(pawn.asPawn())), false);

  markers.delete("peek_bot_boundary");
  markers.delete("bot_peek_spot");
  manager.resetRound();
  advance(manager, 128);

  assert.equal(quota, 1);
  const active = targets.filter((pawn) => manager.isManagedTarget(pawn.asPawn()));
  assert.deepEqual(active.map((pawn) => pawn.position), [legacy]);
  assert.deepEqual(active.flatMap((pawn) => pawn.moves), []);
});

test("PEEK strafe stays within the home offset and halts on a blocked hull trace", async () => {
  const { targets } = loadMap();
  markers.set("bot_peek_spot", [marker(nearer)]);
  const manager = await newManager();
  manager.setMode("PEEK_CORNER");
  manager.resetRound();
  advance(manager);
  const bot = targets.find((pawn) => manager.isManagedTarget(pawn.asPawn()));
  assert.ok(bot);
  advance(manager, 64);
  assert.equal(bot.moves.length, 0);

  manager.setPeekStrafeEnabled(true);
  advance(manager, 192);
  assert.ok(bot.moves.some((position) => Math.abs(position.x - nearer.x) > 1e-6));
  assert.ok(movementTraces >= bot.moves.length);
  for (const position of bot.moves) {
    assert.ok(Math.abs(position.x - nearer.x) <= 32 + 1e-6);
    assert.ok(Math.abs(position.y - nearer.y) < 1e-6);
    assert.equal(position.z, nearer.z);
  }

  const movesBeforeBlock = bot.moves.length;
  const tracesBeforeBlock = movementTraces;
  movementBlocked = true;
  advance(manager, 128);
  assert.equal(bot.moves.length, movesBeforeBlock);
  assert.ok(movementTraces > tracesBeforeBlock);

  movementBlocked = false;
  manager.setPeekStrafeEnabled(false);
  const movesAfterDisable = bot.moves.length;
  advance(manager, 128);
  assert.equal(bot.moves.length, movesAfterDisable);
});
