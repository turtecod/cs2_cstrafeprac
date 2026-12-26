import {
  HISTOGRAM_TAIL_BUCKET,
  HISTOGRAM_TICK_RADIUS,
  SPEED_WINDOW_TICKS,
  timingHistogram,
  type HistogramFilter,
  type SpeedTrace,
} from "../core/practiceHistory";
import { PERFECT_STOP_SPEED } from "../core/shotAnalyzer";

export interface GraphPoint {
  x: number;
  y: number;
}

export interface GraphStroke {
  start: GraphPoint;
  end: GraphPoint;
  color: string;
  bar?: true;
}

export interface GraphLabel {
  position: GraphPoint;
  text: string;
  color?: string;
}

export interface PracticePlot {
  strokes: readonly GraphStroke[];
  labels: readonly GraphLabel[];
}

const plotLeft = 0.12;
const plotRight = 0.96;
const plotBottom = 0.22;
const plotTop = 0.84;
const plotWidth = plotRight - plotLeft;
const plotHeight = plotTop - plotBottom;
const plotCenter = (plotLeft + plotRight) / 2;
const maxStrokes = 128;

const palette = {
  text: "235 242 251",
  subdued: "173 194 216",
  axis: "111 139 166",
  grid: "58 77 100",
  speed: "255 255 255",
  speedUnderlap: "255 227 79",
  speedOverlap: "255 102 102",
  stop: "255 205 108",
  limit: "89 212 172",
  counter: "200 155 255",
  miss: "255 109 120",
  hit: "119 235 150",
  overlap: "151 149 255",
  perfect: "89 212 172",
  underlap: "90 166 253",
};

type ShotMarker = SpeedTrace["shots"][number];

export function speedPlotCeiling(trace: SpeedTrace | null): number {
  let peak = 250;
  if (trace) {
    if (trace.threshold !== null && isSpeed(trace.threshold)) peak = Math.max(peak, trace.threshold);
    for (const points of [trace.samples, trace.shots]) {
      for (const { tick, speed } of points) {
        if (tick >= trace.startTick && tick <= trace.endTick && isSpeed(speed)) peak = Math.max(peak, speed);
      }
    }
  }
  const roundedPeak = Math.ceil(peak / 50) * 50;
  return Number.isFinite(roundedPeak) ? roundedPeak : peak;
}

export function buildSpeedPlot(trace: SpeedTrace | null, paused = false): PracticePlot {
  const title = paused ? "HORIZONTAL SPEED (u/s) [PAUSED]" : "HORIZONTAL SPEED (u/s)";
  const labels = [label(plotCenter, 0.94, title)];
  const strokes: GraphStroke[] = [];
  const intervals = trace ? trace.endTick - trace.startTick : -1;
  if (
    !trace || !Number.isSafeInteger(trace.startTick) || !Number.isSafeInteger(trace.endTick) ||
    intervals < 0 || intervals >= SPEED_WINDOW_TICKS
  ) {
    labels.push(label(plotCenter, 0.55, "Waiting for speed samples.", palette.subdued));
    return { strokes, labels };
  }

  const { startTick, endTick, threshold, timingSpans = [] } = trace;
  const validTick = (tick: number) => Number.isInteger(tick) && tick >= startTick && tick <= endTick;
  const x = (tick: number) => plotLeft + (tick - startTick) / Math.max(1, intervals) * plotWidth;
  const samples = new Map<number, number>();
  const shots = new Map<number, ShotMarker>();
  const accurate = threshold !== null && isSpeed(threshold) ? threshold : null;
  for (const sample of trace.samples) {
    if (!validTick(sample.tick) || !isSpeed(sample.speed)) continue;
    samples.set(sample.tick, sample.speed);
  }
  for (const shot of trace.shots) {
    if (!validTick(shot.tick) || !isSpeed(shot.speed)) continue;
    if (!shots.get(shot.tick)?.hit || shot.hit) shots.set(shot.tick, shot);
  }
  const top = speedPlotCeiling(trace);
  const y = (speed: number) => plotBottom + speed / top * plotHeight;

  for (let index = 0; index <= 5; index++) {
    const value = top * (index / 5);
    const height = y(value);
    strokes.push(line(plotLeft, height, plotRight, height, index === 0 ? palette.axis : palette.grid));
    labels.push(label(0.063, height, formatNumber(value), palette.subdued));
  }
  strokes.push(
    line(plotLeft, plotBottom, plotLeft, plotTop, palette.axis),
    line(x(endTick), plotBottom, x(endTick), plotTop, palette.axis),
    line(plotLeft, y(PERFECT_STOP_SPEED), plotRight, y(PERFECT_STOP_SPEED), palette.stop),
  );
  if (accurate !== null) {
    strokes.push(line(plotLeft, y(accurate), plotRight, y(accurate), palette.limit));
  }

  for (let tick = startTick; tick <= endTick; tick++) {
    const speed = samples.get(tick);
    if (speed === undefined) continue;
    const previous = samples.get(tick - 1);
    const segmentTick = previous === undefined ? tick : tick - 1;
    const span = timingSpans.find(({ startTick, endTick }) => startTick <= segmentTick && segmentTick < endTick);
    const color = span?.kind === "underlap" ? palette.speedUnderlap
      : span?.kind === "overlap" ? palette.speedOverlap : palette.speed;
    if (previous !== undefined) {
      strokes.push(line(x(tick - 1), y(previous), x(tick), y(speed), color));
    } else if (!samples.has(tick + 1)) {
      strokes.push(line(x(tick) - 0.004, y(speed), x(tick) + 0.004, y(speed), color));
    }
  }

  for (const tick of new Set(trace.counterTicks)) {
    if (validTick(tick)) strokes.push(line(x(tick), plotBottom - 0.013, x(tick), plotBottom + 0.017, palette.counter));
  }
  // Keep the newest individual shot symbols when a very dense trace reaches the entity budget.
  for (const shot of [...shots.values()].sort((left, right) => right.tick - left.tick)) {
    const marker = shot.hit ? hitRing(x(shot.tick), y(shot.speed)) : missCross(x(shot.tick), y(shot.speed));
    if (strokes.length + marker.length <= maxStrokes) strokes.push(...marker);
  }

  const middleTick = startTick + Math.floor(intervals / 2);
  for (const tick of new Set([startTick, middleTick, endTick])) {
    labels.push(label(x(tick), 0.165, String(endTick - tick), palette.subdued));
  }
  labels.push(
    label(0.73, 0.165, "Ticks ago", palette.subdued),
    label(0.23, 0.093, "X Shot miss", palette.miss),
    label(0.50, 0.093, "O Shot hit", palette.hit),
    label(0.78, 0.093, "| Counter key", palette.counter),
    label(0.17, 0.036, `Stop <= ${PERFECT_STOP_SPEED}`, palette.stop),
    label(0.67, 0.036, "Underlap", palette.speedUnderlap),
    label(0.86, 0.036, "Overlap", palette.speedOverlap),
  );
  if (accurate !== null) labels.push(label(0.41, 0.036, `Accuracy <= ${formatNumber(accurate)}`, palette.limit));
  return { strokes, labels };
}

export function histogramTitle(filter: HistogramFilter): string {
  return filter === "all" ? "A/D SWITCH TIMING" : `A/D SWITCH TIMING · ${filter.toUpperCase()}`;
}

export function emptyHistogramMessage(filter: HistogramFilter): string {
  switch (filter) {
    case "shots": return "No completed switches with shots yet.";
    case "hits": return "No completed switches with target hits yet.";
    case "all": return "No completed A/D switches yet.";
  }
}

export function buildHistogramPlot(
  attempts: readonly number[], historyLimit: number, filter: HistogramFilter = "all",
): PracticePlot {
  const { limit, total, counts } = timingHistogram(attempts, historyLimit);
  const labels = [label(plotCenter, 0.94, `${histogramTitle(filter)}  N=${total}/${limit}`)];
  const strokes: GraphStroke[] = [];
  const peak = Math.max(1, ...counts);
  const step = Math.ceil(peak / 4);
  const top = Math.ceil(peak / step) * step;
  const y = (count: number) => plotBottom + count / top * plotHeight;
  const slotWidth = plotWidth / counts.length;
  for (let count = 0; count <= top; count += step) {
    const height = y(count);
    strokes.push(line(plotLeft, height, plotRight, height, count === 0 ? palette.axis : palette.grid));
    labels.push(label(0.065, height, String(count), palette.subdued));
  }
  strokes.push(line(plotLeft, plotBottom, plotLeft, plotTop, palette.axis));

  for (const [index, count] of counts.entries()) {
    const ticks = index - HISTOGRAM_TAIL_BUCKET;
    const x = plotLeft + (index + 0.5) * slotWidth;
    const bin = index === 0 ? `<-${HISTOGRAM_TICK_RADIUS}`
      : index === counts.length - 1 ? `>+${HISTOGRAM_TICK_RADIUS}` : signed(ticks);
    const color = ticks < 0 ? palette.overlap : ticks === 0 ? palette.perfect : palette.underlap;
    labels.push(label(x, 0.164, bin, color));
    if (count === 0) continue;

    strokes.push({ ...line(x, plotBottom, x, y(count), color), bar: true });
    labels.push(label(x, y(count) + 0.026, String(count), palette.text));
  }

  if (total === 0) labels.push(label(plotCenter, 0.55, emptyHistogramMessage(filter), palette.subdued));
  labels.push(
    label(0.30, 0.083, "OVERLAP (-)", palette.overlap),
    label(plotCenter, 0.083, "PERFECT (0)", palette.perfect),
    label(0.78, 0.083, "UNDERLAP (+)", palette.underlap),
    label(plotCenter, 0.028, "Switch delay (ticks)", palette.subdued),
  );
  return { strokes, labels };
}

function isSpeed(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function label(x: number, y: number, text: string, color = palette.text): GraphLabel {
  return { position: { x, y }, text, color };
}

function line(x1: number, y1: number, x2: number, y2: number, color: string): GraphStroke {
  return { start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, color };
}

function missCross(x: number, y: number): GraphStroke[] {
  const dx = 0.006;
  const dy = 0.012;
  return [
    line(x - dx, y - dy, x + dx, y + dy, palette.miss),
    line(x - dx, y + dy, x + dx, y - dy, palette.miss),
  ];
}

function hitRing(x: number, y: number): GraphStroke[] {
  const sides = 8;
  const point = (index: number) => {
    const angle = index * 2 * Math.PI / sides;
    return { x: x + 0.0075 * Math.cos(angle), y: y + 0.015 * Math.sin(angle) };
  };
  return Array.from({ length: sides }, (_, index) => ({
    start: point(index), end: point((index + 1) % sides), color: palette.hit,
  }));
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function formatNumber(value: number): string {
  return value >= 1000 ? value.toExponential(1).replace("+", "") : String(Number(value.toFixed(1)));
}
