import { HUD_SPEED_WINDOW_TICKS, timingHistogram, type SpeedTrace } from "../core/practiceHistory";
import { PERFECT_STOP_SPEED } from "../core/shotAnalyzer";
import { speedPlotCeiling } from "./practiceGeometry";

export interface GraphHudView {
  toggle(panelId: string, className: string, enabled: boolean): void;
  select(panelId: string, value: string, group?: string): void;
  label(panelId: string, variable: string, value: string): void;
}

const bottomRow = 72;
const maximumBarHeight = 20;
const timingClasses = { underlap: "hud-speed-underlap", overlap: "hud-speed-overlap" } as const;

export function renderSpeedOverlay(view: GraphHudView, trace: SpeedTrace | null): void {
  const ceiling = speedPlotCeiling(trace);
  const rows = new Map<number, number>();
  const shots = new Map<number, { row: number; hit: boolean }>();
  const counters = new Set<number>();
  const timingByColumn = new Map<number, string>();

  if (trace) {
    for (const sample of trace.samples) {
      const column = traceColumn(trace, sample.tick);
      if (column !== undefined && isSpeed(sample.speed)) rows.set(column, speedRow(sample.speed, ceiling));
    }
    for (const shot of trace.shots) {
      const column = traceColumn(trace, shot.tick);
      if (column === undefined || !isSpeed(shot.speed)) continue;
      if (shot.hit || !shots.get(column)?.hit) shots.set(column, { row: speedRow(shot.speed, ceiling), hit: shot.hit });
    }
    for (const tick of trace.counterTicks) {
      const column = traceColumn(trace, tick);
      if (column !== undefined) counters.add(column);
    }
    const firstColumnTick = trace.endTick - HUD_SPEED_WINDOW_TICKS + 1;
    const firstTick = Math.max(trace.startTick, firstColumnTick);
    for (const span of trace.timingSpans ?? []) {
      if (!Number.isSafeInteger(span.startTick) || !Number.isSafeInteger(span.endTick)) continue;
      const start = Math.max(firstTick, span.startTick);
      const end = Math.min(trace.endTick + 1, span.endTick);
      for (let tick = start; tick < end; tick++) {
        timingByColumn.set(tick - firstColumnTick, timingClasses[span.kind]);
      }
    }
  }

  for (let column = 0; column < HUD_SPEED_WINDOW_TICKS; column++) {
    const row = rows.get(column);
    const nextRow = rows.get(column + 1);
    if (column < HUD_SPEED_WINDOW_TICKS - 1) {
      const segment = `SpeedSegment${column}`;
      view.toggle(segment, "is-hidden", row === undefined || nextRow === undefined);
      if (row !== undefined && nextRow !== undefined) {
        view.select(segment, rowClass(row), "y");
        view.select(segment, `hud-speed-slope-${nextRow - row + bottomRow}`, "slope");
        view.select(segment, timingByColumn.get(column) ?? "", "timing");
      }
    }

    const point = `SpeedPoint${column}`;
    const isolated = row !== undefined && nextRow === undefined && !rows.has(column - 1);
    view.toggle(point, "is-hidden", !isolated);
    if (isolated) {
      view.select(point, rowClass(row), "y");
      view.select(point, timingByColumn.get(column) ?? "", "timing");
    }

    const marker = `SpeedShot${column}`;
    const shot = shots.get(column);
    view.toggle(marker, "is-hidden", shot === undefined);
    if (shot) {
      view.select(marker, rowClass(shot.row), "y");
      view.toggle(marker, "is-hit", shot.hit);
      view.toggle(marker, "is-miss", !shot.hit);
    }
    view.toggle(`SpeedCounter${column}`, "is-hidden", !counters.has(column));
  }

  view.label("SpeedGraphScale", "speed_graph_scale", `${ceiling} u/s`);
  view.select("SpeedStopLine", rowClass(speedRow(PERFECT_STOP_SPEED, ceiling)), "y");
  const threshold = trace?.threshold;
  const hasLimit = threshold != null && isSpeed(threshold);
  view.toggle("SpeedLimitLine", "is-hidden", !hasLimit);
  if (hasLimit) view.select("SpeedLimitLine", rowClass(speedRow(threshold, ceiling)), "y");
}

export function renderHistogramOverlay(view: GraphHudView, attempts: readonly number[], historyLimit: number): void {
  const { counts, total, limit } = timingHistogram(attempts, historyLimit);
  const scale = Math.max(1, ...counts);
  view.label("HistogramGraphTotal", "histogram_graph_total", `${total}/${limit}`);
  view.label("HistogramGraphScale", "histogram_graph_scale", String(scale));

  for (const [index, count] of counts.entries()) {
    const height = count > 0 ? Math.max(1, Math.round(count / scale * maximumBarHeight)) : 0;
    view.select(`HistogramBar${index}`, `hud-hist-height-${height}`, "height");
    view.label(`HistogramCount${index}`, "bin_count", count > 0 ? String(count) : "");
  }
}

function traceColumn(trace: SpeedTrace, tick: number): number | undefined {
  const column = HUD_SPEED_WINDOW_TICKS - 1 - (trace.endTick - tick);
  if (!Number.isSafeInteger(tick) || !Number.isInteger(column) ||
    tick < trace.startTick || column < 0 || column >= HUD_SPEED_WINDOW_TICKS) return undefined;
  return column;
}

function isSpeed(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function speedRow(speed: number, ceiling: number): number {
  return Math.round((1 - Math.min(1, speed / ceiling)) * bottomRow);
}

function rowClass(row: number): string {
  return `hud-speed-y-${row}`;
}
