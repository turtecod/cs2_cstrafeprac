import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { Entity } from "cs_script/point_script";
import type { WorldLabel, WorldStroke } from "../src/ui/hammerGraphTemplates";

class MockEntity {
  removals = 0;
  readonly teleports: Parameters<Entity["Teleport"]>[0][] = [];
  readonly inputs: Parameters<Entity["FireInput"]>[0][] = [];

  constructor(private readonly classname: string, private readonly name: string) {}

  IsValid() {
    return this.removals === 0;
  }

  GetClassName() {
    return this.classname;
  }

  GetEntityName() {
    return this.name;
  }

  Teleport(args: Parameters<Entity["Teleport"]>[0]) {
    this.teleports.push(args);
  }

  FireInput(args: Parameters<Entity["FireInput"]>[0]) {
    this.inputs.push(args);
  }

  Remove() {
    this.removals++;
  }
}

const templates = new Map<string, MockEntity>();

export const Entities = {
  FindByName(name: string): MockEntity[] {
    const template = templates.get(name);
    return template ? [template] : [];
  },
};

function template(name: string, ...batches: MockEntity[][]) {
  templates.set(name, Object.assign(new MockEntity("point_template", name), {
    ForceSpawn() {
      const clones = batches.shift();
      assert.ok(clones, `unexpected spawn from ${name}`);
      return clones;
    },
  }));
}

async function newRenderer() {
  // Resolve only the Valve runtime module to the Entities stub in this test.
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "cs_script/point_script") return { url: import.meta.url, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
  try {
    const { HammerGraphTemplates } = await import("../src/ui/hammerGraphTemplates");
    return new HammerGraphTemplates();
  } finally {
    hooks.deregister();
  }
}

const line: WorldStroke = {
  start: { x: 1, y: 2, z: 3 },
  end: { x: 4, y: 5, z: 6 },
  color: "12 34 56",
};
const label: WorldLabel = {
  origin: { x: 7, y: 8, z: 9 },
  angles: { pitch: 0, yaw: 90, roll: 0 },
  text: "A/D",
};

function assertUntouched(entity: MockEntity) {
  assert.equal(entity.removals, 0);
  assert.deepEqual(entity.teleports, []);
  assert.deepEqual(entity.inputs, []);
}

test("Hammer templates render named clones and retain extra clones with their batch", async () => {
  const start = new MockEntity("keyframe_rope", "cs_graph_line_start_2");
  const end = new MockEntity("keyframe_rope", "cs_graph_line_end_2");
  const lineExtra = new MockEntity("keyframe_rope", "cs_graph_line_start_helper_2");
  const barStart = new MockEntity("move_rope", "cs_graph_bar_start&3");
  const barEnd = new MockEntity("keyframe_rope", "cs_graph_bar_end&3");
  const text = new MockEntity("point_worldtext", "cs_graph_label_2");
  const labelExtra = new MockEntity("info_target", "cs_graph_label_2");
  template("cs_graph_line_template", [lineExtra, end, start]);
  template("cs_graph_bar_template", [barStart, barEnd]);
  template("cs_graph_label_template", [labelExtra, text]);

  const graph = await newRenderer();
  assert.equal(graph.refresh(), true);
  graph.render([line, { ...line, bar: true }], [label]);

  for (const ropeStart of [start, barStart]) {
    assert.deepEqual(ropeStart.teleports, [{ position: line.start }]);
    assert.deepEqual(ropeStart.inputs, [{ input: "Color", value: { r: 12, g: 34, b: 56, a: 255 } }]);
  }
  for (const ropeEnd of [end, barEnd]) {
    assert.deepEqual(ropeEnd.teleports, [{ position: line.end }]);
  }
  assert.deepEqual(text.teleports, [{ position: label.origin, angles: label.angles }]);
  assert.ok(text.inputs.some(({ input, value }) => input === "SetMessage" && value === label.text));
  assert.equal(text.inputs.at(-1)?.input, "Enable");
  assertUntouched(lineExtra);
  assertUntouched(labelExtra);

  graph.render([], []);
  assert.deepEqual([start, end, lineExtra, barStart, barEnd].map(({ removals }) => removals), [1, 1, 1, 1, 1]);
  assert.equal(text.inputs.at(-1)?.input, "Disable");
  assert.equal(text.removals, 0);
  assertUntouched(labelExtra);

  graph.clear();
  assert.equal(text.removals, 1);
  assert.equal(labelExtra.removals, 1);
  assert.deepEqual(labelExtra.inputs, []);
});

test("identically named rope end clones move together and share the same slot", async () => {
  const start = new MockEntity("keyframe_rope", "cs_graph_line_start_7");
  const ends = [
    new MockEntity("keyframe_rope", "cs_graph_line_end_7"),
    new MockEntity("keyframe_rope", "cs_graph_line_end_7"),
  ];
  template("cs_graph_line_template", [start, ...ends]);
  template("cs_graph_bar_template");
  template("cs_graph_label_template");

  const graph = await newRenderer();
  assert.equal(graph.refresh(), true);
  graph.render([line], []);
  const movedLine = { ...line, end: { x: 10, y: 11, z: 12 } };
  graph.render([movedLine], []);
  graph.render([movedLine], []);

  assert.deepEqual(start.teleports, [{ position: line.start }]);
  for (const end of ends) {
    assert.deepEqual(end.teleports, [{ position: line.end }, { position: movedLine.end }]);
    assert.equal(end.removals, 0);
  }

  graph.render([], []);
  graph.clear();
  for (const clone of [start, ...ends]) assert.equal(clone.removals, 1);
});

for (const { role, suffix } of [{ role: "start", suffix: "7" }, { role: "end", suffix: "8" }]) {
  test(`ambiguous rope ${role} clones fail and clean up the failed batch and active graph`, async () => {
    const active = [
      new MockEntity("move_rope", "cs_graph_line_start&1"),
      new MockEntity("keyframe_rope", "cs_graph_line_end&1"),
      new MockEntity("info_target", "cs_graph_line_helper&1"),
    ];
    const ambiguous = [
      new MockEntity("move_rope", "cs_graph_line_start_7"),
      new MockEntity("keyframe_rope", "cs_graph_line_end_7"),
      new MockEntity("keyframe_rope", `cs_graph_line_${role}_${suffix}`),
      new MockEntity("info_target", "cs_graph_line_helper_7"),
    ];
    template("cs_graph_line_template", active, ambiguous);
    template("cs_graph_bar_template");
    template("cs_graph_label_template");

    const graph = await newRenderer();
    assert.equal(graph.refresh(), true);
    graph.render([line], []);
    assert.throws(() => graph.render([line, line], []),
      new RegExp(`cs_graph_line_template, segment 2: [^;]*cs_graph_line_${role}\\b`));
    for (const clone of [...active, ...ambiguous]) assert.equal(clone.removals, 1);
    for (const clone of ambiguous) assert.deepEqual(clone.teleports, []);
  });
}
