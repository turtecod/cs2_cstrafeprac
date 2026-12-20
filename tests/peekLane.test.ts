import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { Entity } from "cs_script/point_script";
import type { PeekLane } from "../src/game/peekLane";

type EntityInput = Parameters<Entity["FireInput"]>[0];

class MockMover {
  valid = true;
  readonly inputs: EntityInput[] = [];

  constructor(public parent?: MockMover, private readonly classname = "func_movelinear") {}

  IsValid() { return this.valid; }
  GetClassName() { return this.classname; }
  GetParent() { return this.parent; }
  FireInput(input: EntityInput) { this.inputs.push(input); }
}

const entities = new Map<string, MockMover[]>();
export const Entities = { FindByName: (name: string) => entities.get(name) ?? [] };

async function newPeekLane(): Promise<PeekLane> {
  entities.clear();
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "cs_script/point_script") return { url: import.meta.url, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
  try {
    const { PeekLane } = await import("../src/game/peekLane");
    return new PeekLane();
  } finally {
    hooks.deregister();
  }
}

test("PEEK settings restore named, valid movers and independently update the wall and all shutters", async () => {
  const lane = await newPeekLane();
  assert.equal(lane.distance, "mid");
  assert.equal(lane.gap, "mid");
  lane.setDistance("near");
  lane.setGap("wide");

  const wall = new MockMover();
  const invalid = new MockMover();
  invalid.valid = false;
  const wrongClass = new MockMover(undefined, "info_target");
  const left = new MockMover(wall);
  const right = new MockMover(wall);
  entities.set("peek_wall", [invalid, wall, wrongClass]);
  entities.set("peek_gap", [left, right, wrongClass]);
  lane.refreshEntities();
  assert.equal(lane.issue, "");

  lane.setDistance("far");
  lane.setDistance("mid");
  lane.setGap("narrow");
  lane.setGap("mid");
  assert.deepEqual(wall.inputs, [0, 1, 0.5].map((value) => ({ input: "SetPosition", value })));
  assert.deepEqual(left.inputs, [1, 0, 0.5].map((value) => ({ input: "SetPosition", value })));
  assert.deepEqual(right.inputs, left.inputs);
  assert.deepEqual(invalid.inputs, []);
  assert.deepEqual(wrongClass.inputs, []);
});

test("PEEK reports missing, ambiguous, and unparented movers while remembering choices", async () => {
  const lane = await newPeekLane();
  lane.refreshEntities();
  assert.match(lane.issue, /peek_wall/);

  const wall = new MockMover();
  const extraWall = new MockMover();
  const left = new MockMover(wall);
  const right = new MockMover();
  entities.set("peek_wall", [wall, extraWall]);
  entities.set("peek_gap", [left, right]);
  lane.refreshEntities();
  assert.match(lane.issue, /peek_wall/);
  assert.deepEqual(wall.inputs, []);
  assert.deepEqual(extraWall.inputs, []);
  assert.deepEqual(left.inputs, []);
  assert.deepEqual(right.inputs, []);

  entities.set("peek_wall", [wall]);
  lane.refreshEntities();
  assert.match(lane.issue, /Parent each peek_gap/);
  lane.setGap("wide");
  assert.deepEqual(left.inputs, []);
  assert.deepEqual(right.inputs, []);

  right.parent = wall;
  lane.refreshEntities();
  assert.equal(lane.issue, "");
  assert.deepEqual(left.inputs, [{ input: "SetPosition", value: 1 }]);
  assert.deepEqual(right.inputs, left.inputs);
});
