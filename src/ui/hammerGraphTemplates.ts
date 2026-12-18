import { Entities, type Entity, type PointTemplate } from "cs_script/point_script";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;
type QAngle = ReturnType<Entity["GetAbsAngles"]>;

export type WorldStroke = { start: Vector; end: Vector; color: string; bar?: boolean };
export type WorldLabel = { origin: Vector; angles: QAngle; text: string; color?: string };

type RopeSlot = { start: Entity; ends: readonly Entity[]; clones: readonly Entity[]; previous?: WorldStroke };
type LabelSlot = { entity: Entity; clones: readonly Entity[]; visible: boolean; previous?: WorldLabel };

const LINE_TEMPLATE = {
  name: "cs_graph_line_template",
  start: "cs_graph_line_start",
  end: "cs_graph_line_end",
};
const BAR_TEMPLATE = {
  name: "cs_graph_bar_template",
  start: "cs_graph_bar_start",
  end: "cs_graph_bar_end",
};
const LABEL_TEMPLATE = "cs_graph_label_template";
const DEFAULT_LABEL_COLOR = "235 239 245";
const MAX_STROKES = 128;
const MAX_LABELS = 45;

export class HammerGraphTemplates {
  private lineTemplate: PointTemplate | undefined;
  private barTemplate: PointTemplate | undefined;
  private labelTemplate: PointTemplate | undefined;
  private readonly lines: RopeSlot[] = [];
  private readonly bars: RopeSlot[] = [];
  private readonly labels: LabelSlot[] = [];

  refresh(): boolean {
    this.clear();
    this.lineTemplate = undefined;
    this.barTemplate = undefined;
    this.labelTemplate = undefined;
    try {
      this.lineTemplate = findTemplate(LINE_TEMPLATE.name);
      this.barTemplate = findTemplate(BAR_TEMPLATE.name);
      this.labelTemplate = findTemplate(LABEL_TEMPLATE);
      return this.lineTemplate !== undefined && this.barTemplate !== undefined && this.labelTemplate !== undefined;
    } catch {
      return false;
    }
  }

  render(strokes: readonly WorldStroke[], labels: readonly WorldLabel[]): void {
    const { lineTemplate, barTemplate, labelTemplate } = this;
    if (!lineTemplate?.IsValid() || !barTemplate?.IsValid() || !labelTemplate?.IsValid()) {
      throw new Error(`requires point_template entities ${LINE_TEMPLATE.name}, ${BAR_TEMPLATE.name} and ${LABEL_TEMPLATE}`);
    }
    if (strokes.length > MAX_STROKES || labels.length > MAX_LABELS) {
      throw new Error(`graph exceeds its template budget of ${MAX_STROKES} rope segments and ${MAX_LABELS} labels`);
    }

    let context = LINE_TEMPLATE.name;
    try {
      const groups = [
        { names: LINE_TEMPLATE, template: lineTemplate, slots: this.lines, group: strokes.filter(({ bar }) => bar !== true) },
        { names: BAR_TEMPLATE, template: barTemplate, slots: this.bars, group: strokes.filter(({ bar }) => bar === true) },
      ];
      for (const { slots, group } of groups) {
        for (const slot of slots.splice(group.length)) disposeClones(slot.clones);
      }
      for (const { names, template, slots, group } of groups) {
        for (const [index, stroke] of group.entries()) {
          context = `${names.name}, segment ${index + 1}`;
          let slot = slots[index];
          if (slot && (!slot.start.IsValid() || !slot.ends.every((end) => end.IsValid()))) {
            disposeClones(slot.clones);
            slot = undefined;
          }
          slot ??= spawnRope(template, names);
          slots[index] = slot;
          updateRope(slot, stroke);
        }
      }

      context = LABEL_TEMPLATE;
      for (const [index, label] of labels.entries()) {
        context = `${LABEL_TEMPLATE}, label ${index + 1}`;
        let slot = this.labels[index];
        if (!slot?.entity.IsValid()) {
          if (slot) disposeClones(slot.clones);
          slot = spawnLabel(labelTemplate);
        }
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
    for (const slot of this.lines.splice(0)) disposeClones(slot.clones);
    for (const slot of this.bars.splice(0)) disposeClones(slot.clones);
    for (const slot of this.labels.splice(0)) disposeClones(slot.clones, slot.entity);
  }
}

function findTemplate(name: string): PointTemplate | undefined {
  const matches = Entities.FindByName(name).filter((entity) => entity.IsValid() && entity.GetEntityName() === name);
  const [match] = matches;
  if (matches.length !== 1 || match?.GetClassName() !== "point_template") return undefined;
  const template = match as PointTemplate;
  return typeof template.ForceSpawn === "function" ? template : undefined;
}

function spawnRope(template: PointTemplate, names: typeof LINE_TEMPLATE): RopeSlot {
  const clones = [...new Set(template.ForceSpawn())];
  try {
    // move_rope is registered as an alias of keyframe_rope in CS2.
    const start = findClone(clones, names.start, ["move_rope", "keyframe_rope"]);
    const ends = findClones(clones, names.end, ["keyframe_rope"]);
    const endName = ends[0]?.GetEntityName();
    if (!endName || ends.some((end) => end.GetEntityName() !== endName)) {
      throw new Error(`expected keyframe_rope clones of ${names.end} with one shared name; ForceSpawn returned ${describeClones(clones)}`);
    }
    const startName = start.GetEntityName();
    const startSuffix = cloneSuffix(startName, names.start);
    const endSuffix = cloneSuffix(endName, names.end);
    if (!startSuffix || !endSuffix) {
      throw new Error(`expected name fixup for ${startName} and ${endName}; turn off Preserve entity names on ${names.name}`);
    }
    // Hammer documents a common instance suffix for its ampersand format.
    if (startSuffix.startsWith("&") && endSuffix.startsWith("&") && startSuffix !== endSuffix) {
      throw new Error(`expected matching template instance suffixes for ${startName} and ${endName}`);
    }
    // NextKey resolves by name. Keep every copy of that endpoint alive and move them together.
    return { start, ends, clones };
  } catch (error) {
    disposeClones(clones);
    throw error;
  }
}

function spawnLabel(template: PointTemplate): LabelSlot {
  const clones = [...new Set(template.ForceSpawn())];
  try {
    return { entity: findClone(clones, "cs_graph_label", ["point_worldtext"]), clones, visible: false };
  } catch (error) {
    disposeClones(clones);
    throw error;
  }
}

function findClone(clones: readonly Entity[], name: string, classnames: readonly string[]): Entity {
  const matches = findClones(clones, name, classnames);
  const [match] = matches;
  if (matches.length !== 1 || !match) {
    throw new Error(`expected one ${classnames.join("/")} clone named ${name}; ForceSpawn returned ${describeClones(clones)}`);
  }
  return match;
}

function findClones(clones: readonly Entity[], name: string, classnames: readonly string[]): Entity[] {
  return clones.filter((entity) =>
    entity?.IsValid() && classnames.includes(entity.GetClassName()) && cloneSuffix(entity.GetEntityName(), name) !== null,
  );
}

function describeClones(clones: readonly Entity[]): string {
  return clones.map((entity) => {
    if (!entity?.IsValid()) return "<invalid>";
    return `${entity.GetClassName()}/${entity.GetEntityName() || "<unnamed>"}`;
  }).join(", ") || "no entities";
}

function cloneSuffix(actual: string, base: string): string | null {
  if (actual === base) return "";
  const suffix = actual.slice(base.length);
  return actual.startsWith(base) && /^[&_]\d+$/.test(suffix) ? suffix : null;
}

function updateRope(slot: RopeSlot, stroke: WorldStroke): void {
  const { start, ends, previous } = slot;
  if (!previous || !sameVector(previous.start, stroke.start)) start.Teleport({ position: stroke.start });
  if (!previous || !sameVector(previous.end, stroke.end)) {
    for (const end of ends) end.Teleport({ position: stroke.end });
  }
  if (previous?.color !== stroke.color) start.FireInput({ input: "Color", value: parseColor(stroke.color) });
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

function disposeClones(clones: readonly Entity[], visibleLabel?: Entity): void {
  for (const entity of clones) {
    dispose(entity, entity === visibleLabel ? "Disable" : undefined);
  }
}

function dispose(entity: Entity | undefined, disable?: "Disable"): void {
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
