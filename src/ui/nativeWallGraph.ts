import { Console, Entities, type Entity } from "cs_script/point_script";
import type { GraphPoint, PracticePlot } from "./practiceGeometry";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;
type SpawnSpec = Parameters<typeof Entities.Spawn>[0][number];
type Frame = {
  origin: Vector;
  right: Vector;
  up: Vector;
  width: number;
  height: number;
};

const BEAM_MATERIAL = "materials/sprites/white.vmat";
const MAX_STROKES = 128;
const MAX_LABELS = 45;
const FONT_SIZE = 36;

export class NativeWallGraph {
  private readonly strokeName: string;
  private readonly labelName: string;
  private frame: Frame | undefined;
  private active = new Map<string, Entity>();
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

    const specs: SpawnSpec[] = [];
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
    const missing: [string, SpawnSpec][] = [];
    for (const [key, spec] of requested) {
      const existing = this.active.get(key);
      if (existing?.IsValid()) next.set(key, existing);
      else missing.push([key, spec]);
    }

    try {
      const created = missing.length > 0 ? Entities.Spawn(missing.map(([, spec]) => spec)) : [];
      if (created.length !== missing.length || new Set(created).size !== missing.length) {
        this.remove(created);
        return this.fail("engine returned an incomplete plot");
      }
      for (const [index, [key, spec]] of missing.entries()) {
        const entity = created[index];
        if (!entity?.IsValid() || entity.GetClassName() !== spec.classname) {
          this.remove(created);
          return this.fail("engine returned an invalid graph entity");
        }
        next.set(key, entity);
      }
      this.remove([...this.active].filter(([key, entity]) => next.get(key) !== entity).map(([, entity]) => entity));
      this.active = next;
      return true;
    } catch {
      return this.fail("engine rejected runtime graph entities");
    }
  }

  clear(): void {
    const old = new Set(this.active.values());
    this.active.clear();
    for (const [name, classname] of [
      [this.strokeName, "env_beam"],
      [this.labelName, "point_worldtext"],
    ] as const) {
      try {
        for (const entity of Entities.FindByName(name)) {
          if (entity.IsValid() && entity.GetClassName() === classname) old.add(entity);
        }
      } catch {
        // Retained handles still allow cleanup if a lookup is unavailable during teardown.
      }
    }
    this.remove(old);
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
