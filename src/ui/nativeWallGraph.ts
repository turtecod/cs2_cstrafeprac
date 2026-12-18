import { Console, Entities, type Entity } from "cs_script/point_script";
import { HammerGraphTemplates } from "./hammerGraphTemplates";
import type { GraphPoint, PracticePlot } from "./practiceGeometry";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;
type Frame = {
  origin: Vector;
  right: Vector;
  up: Vector;
  width: number;
};

export class NativeWallGraph {
  private readonly templates = new HammerGraphTemplates();
  private frame: Frame | undefined;
  private rendered = false;

  constructor(private readonly prefix: string) {}

  get available(): boolean {
    return this.frame !== undefined;
  }

  refresh(): void {
    this.clear();
    try {
      const origin = this.marker("bl");
      const bottomRight = this.marker("br");
      const topLeft = this.marker("tl");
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
      if (!this.templates.refresh()) {
        this.fail("expected Hammer point_templates cs_graph_beam_template and cs_graph_label_template");
        return;
      }
      this.frame = { origin, right, up, width };
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  render(anchor: Entity, plot: PracticePlot): boolean {
    const frame = this.frame;
    if (!frame || !anchor.IsValid()) return false;
    try {
      const angles = anchor.GetAbsAngles();
      const strokes = plot.strokes
        .filter(({ start, end }) => start.x !== end.x || start.y !== end.y)
        .map((stroke) => ({
          start: project(frame, stroke.start),
          end: project(frame, stroke.end),
          width: Math.max(0.15, Math.min(64, frame.width * stroke.width)),
          color: stroke.color,
        }));
      const labels = plot.labels.map((label) => ({
        origin: project(frame, label.position),
        angles,
        text: label.text,
        color: label.color ?? "235 239 245",
      }));
      this.templates.render(strokes, labels);

      if (!this.rendered && strokes.length > 0) {
        Console.Log(`[Counter-Strafe] ${this.prefix} native graph entities ready (Hammer point_template).`);
        this.rendered = true;
      }
      return true;
    } catch (error) {
      return this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  clear(): void {
    this.frame = undefined;
    this.rendered = false;
    this.templates.clear();
  }

  private marker(corner: "bl" | "br" | "tl"): Vector | undefined {
    return Entities.FindByName(`${this.prefix}_${corner}`)
      .find((entity) => entity.IsValid() && entity.GetClassName() === "info_target")
      ?.GetAbsOrigin();
  }

  private fail(reason: string): false {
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
