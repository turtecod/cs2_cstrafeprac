import {
  DEFAULT_HISTORY_LIMIT,
  MAX_HISTORY_LIMIT,
  SPEED_POST_TICKS,
  SPEED_WINDOW_TICKS,
  type SpeedTrace,
} from "../core/practiceHistory";
import { PERFECT_STOP_SPEED } from "../core/shotAnalyzer";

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
  const rows = [`${title}  Row scale: ${step}`];
  for (let level = Math.ceil(peak / step); level > 0; level--) {
    const minimum = (level - 1) * step + 1;
    const bars = counts.map((count) => (count >= minimum ? " []" : "   ")).join("");
    rows.push(`${String(level * step).padStart(5)}|${bars.trimEnd()}`);
  }

  const countRow = counts.map((count) => String(count || "").padStart(3)).join("");
  const labels = counts.map((_, index) => {
    if (index === 0) return "<";
    if (index === counts.length - 1) return ">";
    return signed(index - overflowBucket);
  });
  rows.push(
    `count|${countRow.trimEnd()}`,
    ` tick|${labels.map((label) => label.padStart(3)).join("")}`,
    "(-) Overlap | (0) Perfect | (+) Underlap",
    "Tails: < -7 / > +7",
  );
  return rows.join("\n");
}

type Band = { ceiling: number; reference: "" | "P" | "A" };

export function formatSpeedGraph(trace: SpeedTrace | null): string {
  const title = "Speed u/s (band ceilings)";
  if (!trace) return `${title}\nWaiting for a shot or a completed A/D switch.`;

  const { startTick } = trace;
  const width = Math.min(SPEED_WINDOW_TICKS, trace.endTick - startTick + 1);
  if (width < 1) return title;

  const bands = makeBands(trace);
  const plot = bands.map((band) => Array<string>(width).fill(band.reference ? "-" : " "));
  function plotSpeed(tick: number, speed: number, marker: "." | "x" | "o"): void {
    const column = tick - startTick;
    if (column < 0 || column >= width || !Number.isFinite(speed)) return;
    const row = plot[bands.findIndex((band) => speed <= band.ceiling)];
    if (row && row[column] !== "o") row[column] = marker;
  }

  for (const sample of trace.samples) plotSpeed(sample.tick, sample.speed, ".");
  for (const shot of trace.shots) plotSpeed(shot.tick, shot.speed, shot.hit ? "o" : "x");

  const counterRow = Array<string>(width).fill(" ");
  for (const tick of trace.counterTicks) {
    const column = tick - startTick;
    if (column >= 0 && column < width) counterRow[column] = "C";
  }

  const rows = bands.map((band, index) => {
    const label = `${formatCeiling(band).padStart(5)}${band.reference || " "}|`;
    return label + (plot[index]?.join("").trimEnd() ?? "");
  }).reverse();

  return [
    title,
    ...rows,
    `  key |${counterRow.join("").trimEnd()}`,
    ` tick |${formatTickAxis(width)}`,
    trace.threshold === null
      ? ". speed C counter x shot o hit P stop A pending"
      : ". speed C counter x shot o hit P stop A accurate",
  ].join("\n");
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
