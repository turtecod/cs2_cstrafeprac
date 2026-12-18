import { Console, Entities, type Entity } from "cs_script/point_script";
import type { GraphPoint, PracticePlot } from "./practiceGeometry";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;
type SpawnSpec = Parameters<typeof Entities.Spawn>[0][number];
type GraphEntitySpec = SpawnSpec & { targetname: string };
type PendingSpawn = { key: string; spec: GraphEntitySpec; name: string };
type ResolvedSpawn = PendingSpawn & { entity: Entity };
type SpawnHandle = { entity: Entity; classname: string | null; name: string | null };
type Frame = {
  origin: Vector;
  right: Vector;
  up: Vector;
  width: number;
  height: number;
};

export const BEAM_MATERIAL = "materials/sprites/white.vmat";
const MAX_STROKES = 128;
const MAX_LABELS = 45;
const FONT_SIZE = 36;

export class NativeWallGraph {
  private readonly strokeName: string;
  private readonly labelName: string;
  private frame: Frame | undefined;
  private active = new Map<string, Entity>();
  private nextSpawnId = 0;
  private spawnIndividually = false;
  private failed = false;

  constructor(private readonly prefix: string) {
    this.strokeName = `__cstrafe_${prefix}_stroke`;
    this.labelName = `__cstrafe_${prefix}_label`;
  }

  get available(): boolean {
    return this.frame !== undefined && !this.failed;
  }

  refresh(): void {
    this.clear();
    this.failed = false;
    this.frame = undefined;
    let origin: Vector | undefined;
    let bottomRight: Vector | undefined;
    let topLeft: Vector | undefined;
    try {
      origin = this.marker("bl");
      bottomRight = this.marker("br");
      topLeft = this.marker("tl");
    } catch {
      this.fail("unable to read the graph corner markers");
      return;
    }
    if (!origin && !bottomRight && !topLeft) return;
    if (!origin || !bottomRight || !topLeft) {
      this.fail("expected 3 info_target corner markers (_bl, _br, _tl)");
      return;
    }

    const right = subtract(bottomRight, origin);
    const up = subtract(topLeft, origin);
    const width = Math.hypot(right.x, right.y, right.z);
    const height = Math.hypot(up.x, up.y, up.z);
    const dot = right.x * up.x + right.y * up.y + right.z * up.z;
    if (!(width > 1 && height > 1 && Math.abs(dot) < width * height * 0.98)) {
      this.fail("the three corner markers must define a nondegenerate plane");
      return;
    }
    this.frame = { origin, right, up, width, height };
  }

  render(anchor: Entity, plot: PracticePlot): boolean {
    const frame = this.frame;
    if (!frame || this.failed || !anchor.IsValid()) return false;
    if (plot.strokes.length > MAX_STROKES || plot.labels.length > MAX_LABELS) {
      return this.fail("plot exceeded the number of supported beam or label entities");
    }

    const specs: GraphEntitySpec[] = [];
    for (const stroke of plot.strokes) {
      if (stroke.start.x === stroke.end.x && stroke.start.y === stroke.end.y) continue;
      specs.push({
        classname: "env_beam",
        targetname: this.strokeName,
        origin: project(frame, stroke.start),
        targetpoint: project(frame, stroke.end),
        spawnflags: 1,
        life: 0,
        damage: 0,
        TouchType: 0,
        ClipStyle: 0,
        texture: BEAM_MATERIAL,
        BoltWidth: Math.max(0.15, Math.min(64, frame.width * stroke.width)),
        NoiseAmplitude: 0,
        TextureScroll: 0,
        framerate: 0,
        renderfx: 0,
        renderamt: 255,
        rendercolor: stroke.color,
      });
    }
    const angles = anchor.GetAbsAngles();
    const unitsPerPixel = Math.min(frame.width * 0.026, frame.height * 0.045) / FONT_SIZE;
    for (const label of plot.labels) {
      specs.push({
        classname: "point_worldtext",
        targetname: this.labelName,
        origin: project(frame, label.position),
        angles,
        enabled: true,
        fullbright: true,
        message: label.text,
        color: `${label.color ?? "235 239 245"} 255`,
        font_name: "Arial",
        font_size: FONT_SIZE,
        world_units_per_pixel: unitsPerPixel,
        depth_render_offset: 0.25,
        justify_horizontal: 1,
        justify_vertical: 1,
        reorient_mode: 0,
      });
    }

    const requested = new Map(specs.map((spec) => [JSON.stringify(spec), spec]));
    const next = new Map<string, Entity>();
    const missing: [string, GraphEntitySpec][] = [];
    for (const [key, spec] of requested) {
      const existing = this.active.get(key);
      if (existing?.IsValid()) next.set(key, existing);
      else missing.push([key, spec]);
    }

    let pending = this.pendingSpawns(missing);
    const owned = new Set<Entity>();
    const active = new Set(this.active.values());
    try {
      let resolved: ResolvedSpawn[] = [];
      if (pending.length > 0 && !this.spawnIndividually) {
        const batch = this.spawnBatch(pending, owned, active);
        if (typeof batch === "string") {
          this.remove(owned);
          owned.clear();
          pending = this.pendingSpawns(missing);
          this.spawnIndividually = true;
          Console.Log(`[Counter-Strafe] ${this.prefix} native graph: ${batch}; retrying with single-entity spawn.`);
        } else {
          resolved = batch;
        }
      }
      if (this.spawnIndividually) {
        const used = new Set<Entity>();
        for (const request of pending) {
          const item = this.spawnOne(request, owned, active);
          if (used.has(item.entity)) throw new Error(`engine returned the same single graph entity for ${request.name}`);
          used.add(item.entity);
          resolved.push(item);
        }
      }
      for (const { key, spec, entity } of resolved) {
        entity.SetEntityName(spec.targetname);
        next.set(key, entity);
      }
      const firstRender = this.active.size === 0 && next.size > 0;
      this.remove([...this.active].filter(([key, entity]) => next.get(key) !== entity).map(([, entity]) => entity));
      this.active = next;
      if (firstRender) Console.Log(`[Counter-Strafe] ${this.prefix} native graph entities ready.`);
      return true;
    } catch (error) {
      for (const { name } of pending) this.collectNamed(name, owned);
      for (const entity of active) owned.delete(entity);
      this.remove(owned);
      return this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  clear(): void {
    const old = new Set(this.active.values());
    this.active.clear();
    this.collectNamed(this.strokeName, old);
    this.collectNamed(this.labelName, old);
    this.remove(old);
  }

  private pendingSpawns(missing: readonly [string, GraphEntitySpec][]): PendingSpawn[] {
    return missing.map(([key, spec]) => ({ key, spec, name: `${spec.targetname}_pending_${++this.nextSpawnId}` }));
  }

  private spawnBatch(
    pending: readonly PendingSpawn[],
    owned: Set<Entity>,
    active: ReadonlySet<Entity>,
  ): ResolvedSpawn[] | string {
    const created = Entities.Spawn(pending.map(({ spec, name }) => ({ ...spec, targetname: name })));
    const returned = readSpawnHandles(created);
    const byName = new Map(pending.map(({ name }) => [name, new Set<Entity>()]));
    const unnamed = new Set<SpawnHandle>();
    for (const handle of returned) {
      if (active.has(handle.entity)) continue;
      const matches = handle.name === null ? undefined : byName.get(handle.name);
      if (matches) {
        matches.add(handle.entity);
        owned.add(handle.entity);
      } else if (pending.some(({ spec, name }) => canName(handle, spec.classname, name))) {
        unnamed.add(handle);
        owned.add(handle.entity);
      }
    }
    const resolved: ResolvedSpawn[] = [];
    const unresolved: PendingSpawn[] = [];
    for (const request of pending) {
      const matches = byName.get(request.name) ?? new Set<Entity>();
      if (matches.size === 0) this.collectNamed(request.name, matches);
      for (const entity of matches) if (!active.has(entity)) owned.add(entity);
      const [entity] = matches;
      if (!entity) {
        unresolved.push(request);
        continue;
      }
      const actual = entity.GetClassName();
      if (matches.size !== 1 || active.has(entity) || !sameClass(request.spec.classname, actual)) {
        const detail = describeSpawn(request, pending.length, created.length, returned, matches.size);
        if (matches.size !== 1) throw new Error(`engine returned duplicate graph entities: ${detail}`);
        throw new Error(`engine returned an invalid graph entity: ${detail}, matched class ${actual}`);
      }
      resolved.push({ ...request, entity });
    }
    const sample = unresolved[0] ?? pending[0];
    if (!sample) return resolved;
    const detail = describeSpawn(sample, pending.length, created.length, returned, byName.get(sample.name)?.size ?? 0);
    const distinct = new Set(returned.map(({ entity }) => entity));
    if (created.length > pending.length || distinct.size !== returned.length) {
      throw new Error(`engine returned extra or duplicate graph handles: ${detail}`);
    }
    const matched = new Set(resolved.map(({ entity }) => entity));
    const orphaned = returned.filter(({ entity }) => !matched.has(entity));
    if (orphaned.every((handle) => unnamed.has(handle))) {
      if (unresolved.length === 0) return resolved;

      const compatible = orphaned.slice();
      for (const request of unresolved) {
        const index = compatible.findIndex((handle) => canName(handle, request.spec.classname, request.name));
        if (index >= 0) compatible.splice(index, 1);
      }
      if (orphaned.length - compatible.length === unresolved.length) {
        return `engine returned valid unnamed graph entities: ${detail}`;
      }
    }
    throw new Error(`engine returned an incomplete plot: ${detail}`);
  }

  private spawnOne(request: PendingSpawn, owned: Set<Entity>, active: ReadonlySet<Entity>): ResolvedSpawn {
    const created = Entities.Spawn([{ ...request.spec, targetname: request.name }]);
    const returned = readSpawnHandles(created);
    const matches = new Set<Entity>();
    for (const handle of returned) {
      if (active.has(handle.entity)) continue;
      if (handle.name === request.name) {
        matches.add(handle.entity);
        owned.add(handle.entity);
      } else if (canName(handle, request.spec.classname, request.name)) {
        owned.add(handle.entity);
      }
    }
    if (matches.size === 0) this.collectNamed(request.name, matches);
    for (const entity of matches) if (!active.has(entity)) owned.add(entity);
    const detail = describeSpawn(request, 1, created.length, returned, matches.size);
    const [named] = matches;
    const [handle] = returned;
    const unnamed = handle && !active.has(handle.entity) && canName(handle, request.spec.classname, request.name);
    if (created.length > 1 || matches.size > 1 || (named && handle && named !== handle.entity && !unnamed)) {
      throw new Error(`engine returned duplicate single graph entities: ${detail}`);
    }
    const entity = named ?? (unnamed ? handle.entity : undefined);
    if (!entity || active.has(entity) || !sameClass(request.spec.classname, entity.GetClassName())) {
      throw new Error(`engine returned an invalid single graph entity: ${detail}`);
    }
    return { ...request, entity };
  }

  private collectNamed(name: string, handles: Set<Entity>): void {
    try {
      for (const entity of Entities.FindByName(name)) {
        if (entity.IsValid()) handles.add(entity);
      }
    } catch {
      // Retained handles still allow cleanup if a lookup is unavailable during teardown.
    }
  }

  private marker(corner: "bl" | "br" | "tl"): Vector | undefined {
    return Entities.FindByName(`${this.prefix}_${corner}`)
      .find((entity) => entity.IsValid() && entity.GetClassName() === "info_target")
      ?.GetAbsOrigin();
  }

  private remove(entities: Iterable<Entity>): void {
    for (const entity of entities) {
      try {
        if (entity.IsValid()) entity.Remove();
      } catch {
        // A reload or round reset can invalidate entities before their removal is processed.
      }
    }
  }

  private fail(reason: string): false {
    this.failed = true;
    this.clear();
    Console.Log(`[Counter-Strafe] ${this.prefix} native graph: ${reason}; using text fallback.`);
    return false;
  }
}

function readSpawnHandles(entities: readonly Entity[]): SpawnHandle[] {
  const handles: SpawnHandle[] = [];
  for (const entity of entities) {
    try {
      if (entity?.IsValid()) {
        handles.push({
          entity,
          classname: readSpawnValue(() => entity.GetClassName()),
          name: readSpawnValue(() => entity.GetEntityName()),
        });
      }
    } catch {
      // A deleted or unavailable wrapper cannot be matched to a graph request.
    }
  }
  return handles;
}

function readSpawnValue(read: () => string): string | null {
  try {
    return read() ?? "";
  } catch {
    return null;
  }
}

function sameClass(expected: string, actual: string | null): boolean {
  return actual === expected || (expected === "env_beam" && actual === "beam");
}

function canName(handle: SpawnHandle, expectedClass: string, pendingName: string): boolean {
  return sameClass(expectedClass, handle.classname) && (!handle.name || handle.name.startsWith(`${pendingName}_`));
}

function describeSpawn(
  { name, spec }: PendingSpawn,
  requests: number,
  returnedCount: number,
  handles: readonly SpawnHandle[],
  exactCount: number,
): string {
  const sample = handles.slice(0, 3).map((handle) => {
    const actual = handle.name === null ? "<unreadable>" : handle.name || "<unnamed>";
    return `${handle.classname ?? "<unreadable>"}/${actual}`;
  }).join(", ") || "none";
  return `${name} (expected ${spec.classname}, requested ${requests}, returned ${returnedCount}, valid ${handles.length}, exact name matches ${exactCount}, actual ${sample})`;
}

function subtract(a: Vector, b: Vector): Vector {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function project(frame: Frame, { x, y }: GraphPoint): Vector {
  const { origin, right, up } = frame;
  return {
    x: origin.x + right.x * x + up.x * y,
    y: origin.y + right.y * x + up.y * y,
    z: origin.z + right.z * x + up.z * y,
  };
}
