import { Entities, type Entity, type PointTemplate } from "cs_script/point_script";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;
type QAngle = ReturnType<Entity["GetAbsAngles"]>;

export type WorldStroke = { start: Vector; end: Vector; width: number; color: string };
export type WorldLabel = { origin: Vector; angles: QAngle; text: string; color?: string };

type BeamSlot = { beam: Entity; start: Entity; end: Entity; visible: boolean; previous?: WorldStroke };
type LabelSlot = { entity: Entity; visible: boolean; previous?: WorldLabel };

const BEAM_TEMPLATE = "cs_graph_beam_template";
const LABEL_TEMPLATE = "cs_graph_label_template";
const DEFAULT_LABEL_COLOR = "235 239 245";
const MAX_STROKES = 128;
const MAX_LABELS = 45;

export class HammerGraphTemplates {
  private beamTemplate: PointTemplate | undefined;
  private labelTemplate: PointTemplate | undefined;
  private readonly beams: BeamSlot[] = [];
  private readonly labels: LabelSlot[] = [];

  refresh(): boolean {
    this.clear();
    this.beamTemplate = undefined;
    this.labelTemplate = undefined;
    try {
      this.beamTemplate = findTemplate(BEAM_TEMPLATE);
      this.labelTemplate = findTemplate(LABEL_TEMPLATE);
      return this.beamTemplate !== undefined && this.labelTemplate !== undefined;
    } catch {
      return false;
    }
  }

  render(strokes: readonly WorldStroke[], labels: readonly WorldLabel[]): void {
    const { beamTemplate, labelTemplate } = this;
    if (!beamTemplate?.IsValid() || !labelTemplate?.IsValid()) {
      throw new Error(`requires point_template entities ${BEAM_TEMPLATE} and ${LABEL_TEMPLATE}`);
    }
    if (strokes.length > MAX_STROKES || labels.length > MAX_LABELS) {
      throw new Error(`graph exceeds its template budget of ${MAX_STROKES} beams and ${MAX_LABELS} labels`);
    }

    let context = BEAM_TEMPLATE;
    try {
      for (const [index, stroke] of strokes.entries()) {
        context = `${BEAM_TEMPLATE}, stroke ${index + 1}`;
        let slot = this.beams[index];
        if (slot && !beamIsValid(slot)) {
          disposeBeam(slot);
          slot = undefined;
        }
        slot ??= spawnBeam(beamTemplate);
        this.beams[index] = slot;
        updateBeam(slot, stroke);
      }
      for (const slot of this.beams.slice(strokes.length)) {
        if (!slot.visible) continue;
        if (slot.beam.IsValid()) slot.beam.FireInput({ input: "TurnOff" });
        slot.visible = false;
      }

      context = LABEL_TEMPLATE;
      for (const [index, label] of labels.entries()) {
        context = `${LABEL_TEMPLATE}, label ${index + 1}`;
        let slot = this.labels[index];
        if (!slot?.entity.IsValid()) slot = spawnLabel(labelTemplate);
        this.labels[index] = slot;
        updateLabel(slot, label);
      }
      for (const slot of this.labels.slice(labels.length)) {
        if (!slot.visible) continue;
        if (slot.entity.IsValid()) slot.entity.FireInput({ input: "Disable" });
        slot.visible = false;
      }
    } catch (error) {
      this.clear();
      throw new Error(`${context}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  clear(): void {
    for (const slot of this.beams.splice(0)) disposeBeam(slot);
    for (const slot of this.labels.splice(0)) dispose(slot.entity, "Disable");
  }
}

function findTemplate(name: string): PointTemplate | undefined {
  const matches = Entities.FindByName(name).filter((entity) => entity.IsValid() && entity.GetEntityName() === name);
  const [match] = matches;
  if (matches.length !== 1 || match?.GetClassName() !== "point_template") return undefined;
  const template = match as PointTemplate;
  return typeof template.ForceSpawn === "function" ? template : undefined;
}

function spawnBeam(template: PointTemplate): BeamSlot {
  const clones = template.ForceSpawn() ?? [];
  try {
    if (clones.length !== 3) throw new Error(`ForceSpawn returned ${clones.length} entities, expected the beam and two endpoints`);
    const beam = findClone(clones, "cs_graph_beam", "env_beam");
    const start = findClone(clones, "cs_graph_beam_start", "info_target");
    const end = findClone(clones, "cs_graph_beam_end", "info_target");
    const suffix = cloneSuffix(beam.GetEntityName(), "cs_graph_beam");
    if (!suffix || suffix !== cloneSuffix(start.GetEntityName(), "cs_graph_beam_start") ||
      suffix !== cloneSuffix(end.GetEntityName(), "cs_graph_beam_end")) {
      throw new Error(`turn off Preserve entity names on ${BEAM_TEMPLATE}; all three clones need the same &number suffix`);
    }
    return { beam, start, end, visible: false };
  } catch (error) {
    disposeClones(clones);
    throw error;
  }
}

function spawnLabel(template: PointTemplate): LabelSlot {
  const clones = template.ForceSpawn() ?? [];
  try {
    if (clones.length !== 1) throw new Error(`ForceSpawn returned ${clones.length} entities, expected one label`);
    return { entity: findClone(clones, "cs_graph_label", "point_worldtext"), visible: false };
  } catch (error) {
    disposeClones(clones);
    throw error;
  }
}

function findClone(clones: readonly Entity[], name: string, classname: string): Entity {
  const matches = clones.filter((entity) =>
    entity?.IsValid() && entity.GetClassName() === classname && cloneSuffix(entity.GetEntityName(), name) !== null,
  );
  const [match] = matches;
  if (matches.length !== 1 || !match) {
    throw new Error(`expected one ${classname} clone named ${name} in the ForceSpawn result`);
  }
  return match;
}

function cloneSuffix(actual: string, base: string): string | null {
  if (actual === base) return "";
  const suffix = actual.slice(base.length);
  return actual.startsWith(base) && /^&\d+$/.test(suffix) ? suffix : null;
}

function updateBeam(slot: BeamSlot, stroke: WorldStroke): void {
  const { beam, start, end, previous } = slot;
  if (!previous || !sameVector(previous.start, stroke.start)) {
    start.Teleport({ position: stroke.start });
    beam.Teleport({ position: stroke.start });
  }
  if (!previous || !sameVector(previous.end, stroke.end)) end.Teleport({ position: stroke.end });
  if (previous?.width !== stroke.width) beam.FireInput({ input: "Width", value: stroke.width });
  if (previous?.color !== stroke.color) beam.FireInput({ input: "Color", value: parseColor(stroke.color) });
  if (!slot.visible) beam.FireInput({ input: "TurnOn" });
  slot.visible = true;
  slot.previous = stroke;
}

function updateLabel(slot: LabelSlot, label: WorldLabel): void {
  const { entity, previous } = slot;
  if (!previous || !sameVector(previous.origin, label.origin) || !sameAngles(previous.angles, label.angles)) {
    entity.Teleport({ position: label.origin, angles: label.angles });
  }
  if (previous?.text !== label.text) entity.FireInput({ input: "SetMessage", value: label.text });
  const color = label.color ?? DEFAULT_LABEL_COLOR;
  if (!previous || (previous.color ?? DEFAULT_LABEL_COLOR) !== color) {
    entity.FireInput({ input: "SetTextColor", value: parseColor(color) });
  }
  if (!slot.visible) entity.FireInput({ input: "Enable" });
  slot.visible = true;
  slot.previous = label;
}

function parseColor(color: string): { r: number; g: number; b: number; a: number } {
  const channels = color.trim().split(/\s+/).map(Number);
  const [r, g, b] = channels;
  if (channels.length !== 3 || r === undefined || g === undefined || b === undefined ||
    !channels.every((channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255)) {
    throw new Error(`invalid graph color ${color}`);
  }
  return { r, g, b, a: 255 };
}

function sameVector(a: Vector, b: Vector): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function sameAngles(a: QAngle, b: QAngle): boolean {
  return a.pitch === b.pitch && a.yaw === b.yaw && a.roll === b.roll;
}

function beamIsValid({ beam, start, end }: BeamSlot): boolean {
  return beam.IsValid() && start.IsValid() && end.IsValid();
}

function disposeBeam({ beam, start, end }: BeamSlot): void {
  dispose(beam, "TurnOff");
  dispose(start);
  dispose(end);
}

function disposeClones(clones: readonly Entity[]): void {
  for (const entity of new Set(clones)) {
    dispose(entity);
  }
}

function dispose(entity: Entity | undefined, disable?: "TurnOff" | "Disable"): void {
  if (disable) {
    try {
      if (entity?.IsValid()) entity.FireInput({ input: disable });
    } catch {
      // Still try removal if the off input is unavailable during teardown.
    }
  }
  try {
    if (entity?.IsValid()) entity.Remove();
  } catch {
    // A round reset may invalidate a clone while its removal is in progress.
  }
}
