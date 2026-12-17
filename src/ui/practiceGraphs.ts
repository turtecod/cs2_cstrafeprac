import {
  DEFAULT_HISTORY_LIMIT,
  MAX_HISTORY_LIMIT,
  SPEED_POST_TICKS,
  SPEED_WINDOW_TICKS,
  type SpeedTrace,
} from "../core/practiceHistory";
import { PERFECT_STOP_SPEED } from "../core/shotAnalyzer";
import { WORLD_TEXT_BYTES, worldTextByteLength } from "./worldText";

const tickRadius = 7;
const overflowBucket = tickRadius + 1;
const histogramHeight = 5;

export function formatTimingHistogram(attempts: readonly number[], historyLimit: number): string {
  const limit = Number.isFinite(historyLimit)
    ? Math.min(MAX_HISTORY_LIMIT, Math.max(1, Math.trunc(historyLimit)))
    : DEFAULT_HISTORY_LIMIT;
  const recent = attempts.slice(-limit).filter(Number.isInteger);
  const title = `Switch timing N=${recent.length}/${limit}`;
  if (recent.length === 0) return `${title}\nNo completed A/D switches yet.`;

  const counts = Array<number>(2 * overflowBucket + 1).fill(0);
  for (const tick of recent) {
    const bucket = overflowBucket + Math.max(-overflowBucket, Math.min(overflowBucket, tick));
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }

  const peak = Math.max(...counts);
  const step = Math.ceil(peak / histogramHeight);
  const countRow = counts.map((count) => String(count || "").padStart(3)).join("");
  const labels = counts.map((_, index) => {
    if (index === 0) return "<";
    if (index === counts.length - 1) return ">";
    return signed(index - overflowBucket);
  });

  function render(block: string): string {
    const rows = [`${title}  Row scale: ${step}`];
    for (let level = Math.ceil(peak / step); level > 0; level--) {
      const minimum = (level - 1) * step + 1;
      const bars = counts.map((count, index) => {
        if (count >= minimum) return block;
        return index === overflowBucket ? "  |" : "   ";
      }).join("");
      rows.push(`${String(level * step).padStart(5)}|${bars.trimEnd()}`);
    }

    rows.push(
      `count|${countRow.trimEnd()}`,
      ` tick|${labels.map((label) => label.padStart(3)).join("")}`,
      "Overlap (-) | Perfect (0) | Underlap (+)",
      "Tails: < -7 / > +7",
    );
    return rows.join("\n");
  }

  for (const block of [" ██", "  █"]) {
    const text = render(block);
    if (worldTextByteLength(text) <= WORLD_TEXT_BYTES) return text;
  }
  return render(" ##");
}

type Band = { ceiling: number; reference: "" | "P" | "A" };

const left = 1;
const right = 2;
const up = 4;
const down = 8;
const samplePoint = 16;
const strokeMask = left | right | up | down;
// Indexed by the directions connected at each character cell.
const solidStrokes = "■═══║╝╚╩║╗╔╦║╣╠╬";
const asciiStrokes = "*--=|+++|+++|+++";

export function formatSpeedGraph(trace: SpeedTrace | null): string {
  const title = "SPEED u/s";
  if (!trace) return `${title}\nWaiting for a shot or a completed A/D switch.`;

  const { startTick, threshold } = trace;
  const width = Math.min(SPEED_WINDOW_TICKS, trace.endTick - startTick + 1);
  if (width < 1) return title;

  const bands = makeBands(trace);
  const sampleRows = Array<number | undefined>(width).fill(undefined);
  for (const sample of trace.samples) {
    const column = sample.tick - startTick;
    if (column < 0 || column >= width || !Number.isFinite(sample.speed)) continue;
    sampleRows[column] = bands.findIndex((band) => sample.speed <= band.ceiling);
  }
  const strokes = connectSamples(sampleRows, bands.length);
  const shotMarkers = new Map<number, "x" | "o">();
  for (const shot of trace.shots) {
    const column = shot.tick - startTick;
    if (column < 0 || column >= width || !Number.isFinite(shot.speed)) continue;
    const row = bands.findIndex((band) => shot.speed <= band.ceiling);
    const cell = row * width + column;
    if (shotMarkers.get(cell) !== "o") shotMarkers.set(cell, shot.hit ? "o" : "x");
  }

  const counterRow = Array<string>(width).fill(" ");
  for (const tick of trace.counterTicks) {
    const column = tick - startTick;
    if (column >= 0 && column < width) counterRow[column] = "C";
  }

  const labels = bands.map((band) => `${formatCeiling(band)}${band.reference || " "}`);
  const labelWidth = Math.max(5, ...labels.map((label) => label.length));
  const align = (label: string) => `${label.padStart(labelWidth)}|`;

  function renderPlot(glyphs: string): string {
    const rows = bands.map((band, row) => {
      const background = band.reference ? "-" : " ";
      const cells = Array.from({ length: width }, (_, column) => {
        const cell = row * width + column;
        const stroke = strokes[cell] ?? 0;
        return shotMarkers.get(cell) ?? (stroke ? glyphs[stroke & strokeMask] : background);
      });
      return align(labels[row] ?? "") + cells.join("").trimEnd();
    }).reverse();

    return [
      title,
      ...rows,
      align("key ") + counterRow.join("").trimEnd(),
      align("tick ") + formatTickAxis(width),
    ].join("\n");
  }

  const shotLegend = "x Miss o Hit C Key";
  const legend = `${shotLegend} P Stop${threshold === null ? "" : " A Limit"}`;
  const solid = renderPlot(solidStrokes);
  const withLegend = `${solid}\n${legend}`;
  if (worldTextByteLength(withLegend) <= WORLD_TEXT_BYTES) return withLegend;
  const compact = `${solid}\n${shotLegend}`;
  if (worldTextByteLength(compact) <= WORLD_TEXT_BYTES) return compact;
  return `${renderPlot(asciiStrokes)}\n${legend}`;
}

function connectSamples(sampleRows: readonly (number | undefined)[], rowCount: number): Uint8Array {
  const width = sampleRows.length;
  const strokes = new Uint8Array(width * rowCount);
  const add = (row: number, column: number, direction: number) => {
    const cell = row * width + column;
    strokes[cell] = (strokes[cell] ?? 0) | direction;
  };

  for (const [column, row] of sampleRows.entries()) {
    if (row === undefined) continue;
    add(row, column, samplePoint);

    const previous = sampleRows[column - 1];
    if (previous === undefined) continue;

    add(previous, column - 1, right);
    add(previous, column, left);
    // Step at the new sample's tick; unsampled ticks break the path.
    for (let step = Math.min(previous, row); step < Math.max(previous, row); step++) {
      add(step, column, up);
      add(step + 1, column, down);
    }
  }
  return strokes;
}

function makeBands(trace: SpeedTrace): Band[] {
  const accurate = trace.threshold ?? 75;
  let peak = 250;
  for (const point of [...trace.samples, ...trace.shots]) {
    if (Number.isFinite(point.speed)) peak = Math.max(peak, point.speed);
  }
  const top = Math.ceil(peak / 50) * 50;
  const upperRange = top - accurate;

  return [
    { ceiling: 0, reference: "" },
    { ceiling: PERFECT_STOP_SPEED, reference: "P" },
    { ceiling: Math.round((PERFECT_STOP_SPEED + accurate) / 2), reference: "" },
    { ceiling: accurate, reference: trace.threshold === null ? "" : "A" },
    { ceiling: Math.round(accurate + upperRange / 3), reference: "" },
    { ceiling: Math.round(accurate + 2 * upperRange / 3), reference: "" },
    { ceiling: top, reference: "" },
  ];
}

function formatCeiling(band: Band): string {
  if (band.reference === "A") return band.ceiling.toFixed(1);
  if (band.ceiling >= 100_000) return band.ceiling.toExponential(0).replace("+", "");
  return String(band.ceiling);
}

function formatTickAxis(width: number): string {
  const axis = Array<string>(width).fill(" ");
  const anchor = Math.max(0, width - 1 - SPEED_POST_TICKS);
  const first = signed(-anchor);
  const last = signed(width - 1 - anchor);
  if (first.length <= anchor) axis.splice(0, first.length, ...first);
  if (width - last.length > anchor) axis.splice(width - last.length, last.length, ...last);
  axis[anchor] = "0";
  return axis.join("");
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}
