import { Console, Entities, type Entity } from "cs_script/point_script";
import { HammerGraphTemplates } from "./hammerGraphTemplates";
import type { GraphPoint, PracticePlot } from "./practiceGeometry";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;
type Frame = {
  origin: Vector;
  right: Vector;
  up: Vector;
  normal: Vector;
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

  get loading(): boolean {
    return this.available && this.templates.loadingModels;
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
        this.fail("expected Hammer point_templates cs_graph_model_template and cs_graph_label_template (or legacy cs_graph_line_template and cs_graph_bar_template)");
        return;
      }
      this.frame = { origin, right, up, width, normal: cross(right, up) };
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  render(anchor: Entity, plot: PracticePlot): boolean {
    const frame = this.frame;
    if (!frame || !anchor.IsValid() || this.loading) return false;
    try {
      const angles = anchor.GetAbsAngles();
      const strokes = plot.strokes
        .filter(({ start, end }) => start.x !== end.x || start.y !== end.y)
        .map((stroke) => ({
          start: project(frame, stroke.start),
          end: project(frame, stroke.end),
          bar: stroke.bar === true,
          width: frame.width * (stroke.bar === true ? 0.034 : 0.0075),
          normal: frame.normal,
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
        const backend = this.templates.usingModels ? "Hammer prop model template" : "Hammer rope templates";
        Console.Log(`[Counter-Strafe] ${this.prefix} native graph entities ready (${backend}).`);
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

function cross(a: Vector, b: Vector): Vector {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function project(frame: Frame, { x, y }: GraphPoint): Vector {
  const { origin, right, up } = frame;
  return {
    x: origin.x + right.x * x + up.x * y,
    y: origin.y + right.y * x + up.y * y,
    z: origin.z + right.z * x + up.z * y,
  };
}
