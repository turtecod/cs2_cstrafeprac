import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { BaseModelEntity as ValveModel, Entity, Instance as ValveInstance } from "cs_script/point_script";
import type { WorldStroke } from "../src/ui/hammerGraphTemplates";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;
type Angles = ReturnType<Entity["GetAbsAngles"]>;
type PrecacheConfig = Parameters<typeof ValveInstance.Precache>[0];
type TeleportOptions = { position?: Vector; angles?: Angles };

class MockEntity {
  removals = 0;
  readonly teleports: TeleportOptions[] = [];
  readonly inputs: Parameters<Entity["FireInput"]>[0][] = [];

  constructor(
    private readonly classname: string,
    private readonly name: string,
    private readonly origin: Vector = { x: 0, y: 0, z: 0 },
  ) {}

  IsValid() {
    return this.removals === 0;
  }

  GetClassName() {
    return this.classname;
  }

  GetEntityName() {
    return this.name;
  }

  GetAbsOrigin() {
    return this.origin;
  }

  GetAbsAngles(): Angles {
    return { pitch: 0, yaw: 0, roll: 0 };
  }

  Teleport(args: TeleportOptions) {
    this.teleports.push(args);
  }

  FireInput(args: Parameters<Entity["FireInput"]>[0]) {
    this.inputs.push(args);
  }

  Remove() {
    this.removals++;
  }
}

export class BaseModelEntity extends MockEntity {
  readonly models: string[] = [];
  readonly scales: number[] = [];
  readonly colors: Parameters<ValveModel["SetColor"]>[0][] = [];

  SetModel(model: string) {
    this.models.push(model);
  }

  GetModelName() {
    return this.models.at(-1) ?? "";
  }

  SetModelScale(scale: number) {
    this.scales.push(scale);
  }

  SetColor(color: Parameters<ValveModel["SetColor"]>[0]) {
    this.colors.push(color);
  }
}

class MockPrecache {
  serverReady = false;
  clientsReady = false;
  releases = 0;

  IsServerLoaded() {
    return this.serverReady;
  }

  IsLoadedForAll() {
    return this.serverReady && this.clientsReady;
  }

  Release() {
    this.releases++;
  }
}

const namedEntities = new Map<string, MockEntity>();
const precacheRequests: PrecacheConfig[] = [];
const logs: string[] = [];
let resource: MockPrecache | undefined;
let gameTime = 0;

export const Entities = {
  FindByName(name: string): MockEntity[] {
    const entity = namedEntities.get(name);
    return entity ? [entity] : [];
  },
};

export const Instance = {
  Precache(config: PrecacheConfig) {
    precacheRequests.push(config);
    return resource;
  },
  GetGameTime() {
    return gameTime;
  },
};

export const Console = {
  Log(message: string) {
    logs.push(message);
  },
};

function template(name: string, ...batches: MockEntity[][]) {
  const entity = Object.assign(new MockEntity("point_template", name), {
    ForceSpawn() {
      const clones = batches.shift();
      assert.ok(clones, `unexpected spawn from ${name}`);
      return clones;
    },
  });
  namedEntities.set(name, entity);
}

async function loadRenderers() {
  // Route the Valve module to the local stub while loading the production adapters.
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "cs_script/point_script") return { url: import.meta.url, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
  try {
    const templates = await import("../src/ui/hammerGraphTemplates");
    const { releaseGraphModelAssets } = await import("../src/ui/wallGraphModels");
    const { NativeWallGraph } = await import("../src/ui/nativeWallGraph");
    return { ...templates, NativeWallGraph, releaseGraphModelAssets };
  } finally {
    hooks.deregister();
  }
}

const stroke: WorldStroke = {
  start: { x: 1, y: 2, z: 3 },
  end: { x: 1, y: 26, z: 3 },
  normal: { x: 0, y: 0, z: 1 },
  width: 3,
  color: "12 34 56",
};
const modelPaths = Array.from({ length: 14 }, (_, index) => `models/cstrafe_practice/graph/strip_${index}.vmdl`);

function assertVector(actual: Vector | undefined, expected: Vector): void {
  assert.ok(actual);
  for (const axis of ["x", "y", "z"] as const) {
    assert.ok(Math.abs(actual[axis] - expected[axis]) < 1e-9, `expected ${axis}: ${expected[axis]}, got ${actual[axis]}`);
  }
}

function assertAxes(angles: Angles | undefined, forward: Vector, up: Vector): void {
  assert.ok(angles);
  const { pitch, yaw, roll } = angles;
  const radians = Math.PI / 180;
  const sinPitch = Math.sin(pitch * radians);
  const cosPitch = Math.cos(pitch * radians);
  const sinYaw = Math.sin(yaw * radians);
  const cosYaw = Math.cos(yaw * radians);
  const sinRoll = Math.sin(roll * radians);
  const cosRoll = Math.cos(roll * radians);
  assertVector({ x: cosPitch * cosYaw, y: cosPitch * sinYaw, z: -sinPitch }, forward);
  assertVector({
    x: cosRoll * sinPitch * cosYaw + sinRoll * sinYaw,
    y: cosRoll * sinPitch * sinYaw - sinRoll * cosYaw,
    z: cosRoll * cosPitch,
  }, up);
}

function resetEngine(assets: MockPrecache): void {
  namedEntities.clear();
  precacheRequests.length = 0;
  logs.length = 0;
  gameTime = 0;
  resource = assets;
}

test("the model renderer precaches graph profiles and reuses a correctly placed and scaled prop", async (context) => {
  const assets = new MockPrecache();
  resetEngine(assets);
  const {
    HammerGraphTemplates, releaseGraphModelAssets,
  } = await loadRenderers();
  const graph = new HammerGraphTemplates();
  context.after(() => {
    graph.clear();
    releaseGraphModelAssets();
  });
  const model = new BaseModelEntity("prop_dynamic", "cs_graph_model_2");
  template("cs_graph_model_template", [model]);
  template("cs_graph_label_template");

  assert.equal(graph.refresh(), true);
  assert.equal(graph.usingModels, true);
  assert.equal(graph.loadingModels, true);
  assets.serverReady = true;
  assert.equal(graph.loadingModels, true);
  assert.equal(graph.refresh(), true);
  assert.deepEqual(precacheRequests, [{ resources: modelPaths }]);

  assets.clientsReady = true;
  assert.equal(graph.loadingModels, false);
  graph.render([stroke], []);
  assert.equal(model.models.at(-1), modelPaths[7]);
  assert.equal(model.scales.at(-1), 3);
  assert.deepEqual(model.colors.at(-1), { r: 12, g: 34, b: 56, a: 255 });
  assertVector(model.teleports.at(-1)?.position, { x: 1, y: 14, z: 3 });
  assertAxes(model.teleports.at(-1)?.angles, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });

  const bar = {
    ...stroke,
    bar: true,
    end: { x: 25, y: 2, z: 35 },
    normal: { x: 0, y: 1, z: 0 },
    width: 2.8,
    color: "90 120 180",
  };
  graph.render([bar], []);
  graph.render([bar], []);
  assert.deepEqual(model.models, [modelPaths[7], modelPaths[8]]);
  assert.deepEqual(model.scales, [3, 2.5]);
  assert.deepEqual(model.colors.at(-1), { r: 90, g: 120, b: 180, a: 255 });
  assert.equal(model.teleports.length, 2);
  assertVector(model.teleports.at(-1)?.position, { x: 13, y: 2, z: 19 });
  assertAxes(model.teleports.at(-1)?.angles, { x: 0.6, y: 0, z: 0.8 }, { x: 0, y: 1, z: 0 });
  assert.equal(model.removals, 0);

  graph.render([], []);
  graph.clear();
  assert.equal(model.removals, 1);
  releaseGraphModelAssets();
  releaseGraphModelAssets();
  assert.equal(assets.releases, 1);
});

test("wall geometry leaves text available until precaching finishes and falls back on timeout", async (context) => {
  const assets = new MockPrecache();
  resetEngine(assets);
  const { NativeWallGraph, releaseGraphModelAssets } = await loadRenderers();
  const graph = new NativeWallGraph("wt_test");
  context.after(() => {
    graph.clear();
    releaseGraphModelAssets();
  });
  const model = new BaseModelEntity("prop_dynamic", "cs_graph_model_2");
  template("cs_graph_model_template", [model]);
  template("cs_graph_label_template");
  for (const [suffix, origin] of [
    ["bl", { x: 10, y: 20, z: 30 }],
    ["br", { x: 110, y: 20, z: 30 }],
    ["tl", { x: 10, y: 20, z: 80 }],
  ] as const) {
    const name = `wt_test_${suffix}`;
    namedEntities.set(name, new MockEntity("info_target", name, origin));
  }
  const anchor = new MockEntity("point_worldtext", "wt_test") as unknown as Entity;
  const plot = {
    strokes: [{ start: { x: 0.2, y: 0.4 }, end: { x: 0.6, y: 0.4 }, width: 0.02, color: "12 34 56" }],
    labels: [],
  };

  graph.refresh();
  assert.equal(graph.available, true);
  assert.equal(graph.render(anchor, plot), false);
  assert.equal(graph.available, true);
  assert.equal(model.teleports.length, 0);
  assert.equal(model.models.length, 0);

  assets.serverReady = true;
  assets.clientsReady = true;
  assert.equal(graph.render(anchor, plot), true);
  assertVector(model.teleports.at(-1)?.position, { x: 50, y: 20, z: 50 });
  assertAxes(model.teleports.at(-1)?.angles, { x: 1, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  graph.clear();
  releaseGraphModelAssets();
  const timedOutAssets = new MockPrecache();
  resource = timedOutAssets;
  graph.refresh();
  gameTime += 21;
  assert.equal(graph.render(anchor, plot), false);
  assert.match(logs.at(-1) ?? "", /models did not load/);
  assert.equal(model.removals, 1);
  assert.equal(precacheRequests.length, 2);
});
