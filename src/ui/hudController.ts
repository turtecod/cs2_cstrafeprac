import { Console, CustomHudLayout, Entities, type Entity } from "cs_script/point_script";
import {
  HISTOGRAM_FILTERS,
  HISTORY_LIMIT_OPTIONS,
  SPEED_REFRESH_OPTIONS,
  type HistogramFilter,
  type PracticeHistory,
  type SpeedRefreshTicks,
  type SpeedTrace,
} from "../core/practiceHistory";
import type { ShotGrade, ShotResult } from "../core/shotAnalyzer";
import type { StopAnalysis } from "../core/stopAnalysis";
import type { CounterStrafeTimingSummary, StatsBucketSummary, StatsSummary } from "../core/statsManager";
import type { ShotTransition, TransitionType } from "../core/strafeTracker";
import { STATIC_BOT_COUNTS, type BotManager } from "../game/botManager";
import { PEEK_DISTANCES, PEEK_GAPS, type PeekLane } from "../game/peekLane";
import { renderHistogramOverlay, renderSpeedOverlay, type GraphHudView } from "./hudGraphs";
import { NativeWallGraph } from "./nativeWallGraph";
import { buildHistogramPlot, buildSpeedPlot, histogramTitle, type PracticePlot } from "./practiceGeometry";
import { formatSpeedGraph, formatTimingHistogram } from "./practiceGraphs";
import { releaseGraphModelAssets } from "./wallGraphModels";
import { WORLD_TEXT_BYTES, worldTextByteLength } from "./worldText";

const GRADE_TEXT: Record<ShotGrade, string> = {
  PERFECT_STOP: "PERFECT STOP",
  GOOD_STOP: "GOOD STOP",
  FAIL_MOVING: "FAIL (MOVING)",
  FAIL_AIRBORNE: "FAIL (AIRBORNE)",
};
const GRADE_CLASS: Record<ShotGrade, string> = {
  PERFECT_STOP: "state-perfect",
  GOOD_STOP: "state-good",
  FAIL_MOVING: "state-fail",
  FAIL_AIRBORNE: "state-fail",
};
const STRAFE_CLASS: Record<TransitionType, string> = {
  PERFECT: "state-perfect",
  UNDERLAP: "state-underlap",
  OVERLAP: "state-overlap",
  COASTING: "state-coasting",
  ABORTED_OVERLAP: "state-coasting",
  NONE: "",
};

export interface ShotFeedback {
  shot: ShotResult;
  transition: ShotTransition;
  peekReactionMs: number | null;
}

export const GRAPH_TEXT_SIZE_OPTIONS = ["Small", "Default", "Large"] as const;
export type GraphTextSize = (typeof GRAPH_TEXT_SIZE_OPTIONS)[number];

interface GraphSettings {
  speedGraphEnabled: boolean;
  speedRefreshTicks: SpeedRefreshTicks;
  frozenSpeedTrace: SpeedTrace | null | undefined;
  histogramEnabled: boolean;
  histogramFilter: HistogramFilter;
  graphTextSize: GraphTextSize;
  historyLimit: number;
}

export class HudController {
  private layout: CustomHudLayout | undefined;
  private readonly entities = new Map<string, Entity>();
  private readonly missing = new Set<string>();
  private readonly playerValues = new Map<number, Map<string, string | boolean>>();
  private readonly histogramGraph = new NativeWallGraph("wt_timing_histogram");
  private readonly speedGraph = new NativeWallGraph("wt_speed_graph");
  private readonly graphDisplays = new Map<string, { key: string; message: string }>();
  private nativeGraphSetupPending = false;
  private nativeGraphsReady = false;

  refreshEntities(): void {
    for (const slot of this.playerValues.keys()) this.activeLayout?.ResetForPlayer(slot);
    this.entities.clear();
    const entity = this.find("cs_practice_hud");
    this.layout = entity instanceof CustomHudLayout ? entity : undefined;
    this.playerValues.clear();
    this.graphDisplays.clear();
    this.histogramGraph.refresh();
    this.speedGraph.refresh();
    for (const name of ["wt_feedback", "wt_stats", "wt_timing_histogram", "wt_speed_graph", "snd_perfect", "snd_fail"]) {
      this.find(name);
    }
    this.nativeGraphsReady = false;
    this.nativeGraphSetupPending = this.histogramGraph.available || this.speedGraph.available;
  }

  owns(layout: CustomHudLayout): boolean {
    return this.activeLayout === layout;
  }

  clearPlayer(slot: number): void {
    this.activeLayout?.ResetForPlayer(slot);
    this.playerValues.delete(slot);
  }

  renderLive(
    slot: number, left: boolean, right: boolean, speed: number, threshold: number | undefined,
  ): void {
    this.toggle(slot, "KeyA", "is-down", left);
    this.toggle(slot, "KeyD", "is-down", right);
    this.select(slot, "GaugeFill", gaugeClass(speed));
    this.toggle(slot, "GaugeThreshold", "is-hidden", threshold === undefined);
    if (threshold !== undefined) this.select(slot, "GaugeThreshold", gaugeClass(threshold));
    const limit = threshold === undefined ? "—" : `${threshold.toFixed(1)} u/s`;
    this.label(slot, "SpeedText", "speed_text", `${speed.toFixed(1)} u/s  ·  Limit ${limit}`);
  }

  renderSession(
    slot: number,
    bots: Pick<BotManager, "mode" | "modeIssue" | "staticBotCount" | "openStrafeEnabled" | "peekBotCount" | "peekStrafeEnabled">,
    peekLane: Pick<PeekLane, "distance" | "gap" | "issue">,
    {
      details, peekSettings, advancedEnabled, speedGraphEnabled, speedRefreshTicks, frozenSpeedTrace,
      histogramEnabled, histogramFilter, graphTextSize, historyLimit, analysis,
    }: GraphSettings & {
      details: boolean; peekSettings: boolean; advancedEnabled: boolean; analysis: { trace: SpeedTrace | null };
    },
    stats: StatsSummary,
    latest: ShotFeedback | null,
    notice: string,
  ): void {
    const { mode, staticBotCount, peekBotCount, peekStrafeEnabled } = bots;
    const peeking = mode === "PEEK_CORNER";
    const showingPeekSettings = peeking && peekSettings;
    const modeIssue = bots.modeIssue || (details && showingPeekSettings ? peekLane.issue : "");
    this.label(slot, "ModeText", "mode_text", mode.replaceAll("_", " "));
    this.label(slot, "ModeIssue", "mode_issue", modeIssue);
    this.toggle(slot, "ModeIssue", "is-hidden", !modeIssue);
    this.toggle(slot, "DetailsPanel", "is-hidden", !details);
    this.toggle(slot, "PeekSettingsSwitch", "is-hidden", !peeking);
    this.toggle(slot, "PeekSettingsPanel", "is-hidden", !showingPeekSettings);
    this.toggle(slot, "GeneralSettingsPanel", "is-hidden", showingPeekSettings);
    this.label(slot, "PeekSettingsText", "peek_settings_text", showingPeekSettings ? "HUD Settings" : "PEEK Settings");
    if (showingPeekSettings) {
      for (const distance of PEEK_DISTANCES) {
        this.toggle(slot, `PeekDistance_${distance}`, "is-selected", distance === peekLane.distance);
      }
      for (const gap of PEEK_GAPS) this.toggle(slot, `PeekGap_${gap}`, "is-selected", gap === peekLane.gap);
      for (const count of STATIC_BOT_COUNTS) this.toggle(slot, `PeekBotCount${count}`, "is-selected", count === peekBotCount);
      this.toggle(slot, "PeekMovementStatic", "is-selected", !peekStrafeEnabled);
      this.toggle(slot, "PeekMovementStrafe", "is-selected", peekStrafeEnabled);
    }
    this.toggle(slot, "OpenBotCountSetting", "is-hidden", mode !== "OPEN");
    this.label(slot, "OpenStrafeSetting", "open_strafe_setting", bots.openStrafeEnabled ? "Strafe" : "Static");
    this.toggle(slot, "ToggleOpenStrafe", "is-selected", bots.openStrafeEnabled);
    for (const count of STATIC_BOT_COUNTS) {
      this.toggle(slot, `OpenBotCount${count}`, "is-selected", count === staticBotCount);
    }
    this.toggle(slot, "AdvancedPanel", "is-hidden", !(details || advancedEnabled));
    this.label(slot, "AdvancedSetting", "advanced_setting", advancedEnabled ? "ON" : "OFF");
    const captured = mode === "ANALYSIS" && analysis.trace !== null;
    this.toggle(slot, "SpeedGraphOverlay", "is-hidden", !(speedGraphEnabled || captured));
    this.toggle(slot, "HistogramOverlay", "is-hidden", !histogramEnabled);
    const graphTextClass = graphTextSize === "Default" ? "" : `graph-text-${graphTextSize.toLowerCase()}`;
    this.select(slot, "SpeedGraphOverlay", graphTextClass);
    this.select(slot, "HistogramOverlay", graphTextClass);
    for (const size of GRAPH_TEXT_SIZE_OPTIONS) {
      this.toggle(slot, `GraphTextSize${size}`, "is-selected", size === graphTextSize);
    }
    this.label(slot, "SpeedGraphSetting", "speed_graph_setting", speedGraphEnabled ? "ON" : "OFF");
    const speedPaused = frozenSpeedTrace !== undefined;
    this.toggle(slot, "SpeedGraphPaused", "is-hidden", !(speedPaused || captured));
    this.label(slot, "SpeedGraphPaused", "speed_graph_status", captured ? "CAPTURED" : "PAUSED");
    this.label(slot, "SpeedPauseSetting", "speed_pause_setting", speedPaused || captured ? "RESUME" : "PAUSE");
    for (const interval of SPEED_REFRESH_OPTIONS) {
      this.toggle(slot, `SpeedRefresh${interval}`, "is-selected", interval === speedRefreshTicks);
    }
    this.label(slot, "HistogramSetting", "histogram_setting", histogramEnabled ? "ON" : "OFF");
    this.label(slot, "HistogramGraphTitle", "histogram_graph_title", histogramTitle(histogramFilter));
    for (const filter of HISTOGRAM_FILTERS) {
      this.toggle(slot, `HistogramFilter_${filter}`, "is-selected", filter === histogramFilter);
    }
    this.label(slot, "HistorySetting", "history_setting", String(historyLimit));
    for (const limit of HISTORY_LIMIT_OPTIONS) this.toggle(slot, `History${limit}`, "is-selected", limit === historyLimit);
    const hud = this.activeLayout;
    if (hud && this.changed(slot, "capture", details)) hud.SetInputCaptureEnabled(slot, details);
    this.label(slot, "DirectionAToD", "a_to_d_text", directionText("A→D", stats.directions["A->D"]));
    this.label(slot, "DirectionDToA", "d_to_a_text", directionText("D→A", stats.directions["D->A"]));
    this.label(slot, "SessionText", "session_text", sessionLines(stats).join("\n"));

    this.label(slot, "GradeText", "grade_text", latest ? gradeText(latest.shot) : "READY");
    this.select(slot, "GradeText", latest ? GRADE_CLASS[latest.shot.grade] : "");
    this.label(slot, "StrafeText", "strafe_text", latest ? strafeText(latest.transition) : "—");
    this.select(slot, "StrafeText", latest ? STRAFE_CLASS[latest.transition.type] : "");
    const reaction = latest?.peekReactionMs;
    const timing = reaction == null ? "" : `Peek  ${Math.round(reaction)} ms`;
    this.label(slot, "HitText", "hit_text", [notice, timing].filter(Boolean).join("  ·  "));
  }

  renderAnalysis(slot: number, status: string | null, result: StopAnalysis | null): void {
    this.toggle(slot, "AnalysisPanel", "is-hidden", status === null);
    if (status === null) return;
    this.label(slot, "AnalysisStatus", "analysis_status", status);
    this.toggle(slot, "AnalysisResult", "is-hidden", result === null);
    this.toggle(slot, "AnalysisDetail", "is-hidden", result === null);
    if (result) {
      this.label(slot, "AnalysisResult", "analysis_result", result.label);
      this.label(slot, "AnalysisDetail", "analysis_detail", result.detail);
    }
  }

  renderSpeedGraphOverlay(slot: number, trace: SpeedTrace | null): void {
    const layout = this.activeLayout;
    if (layout && this.changed(slot, "plot/speed", speedPlotKey(trace))) {
      renderSpeedOverlay(this.graphView(slot, layout), trace);
    }
  }

  renderHistogramOverlay(
    slot: number,
    { histogramEnabled, histogramFilter, historyLimit, history }:
      Pick<GraphSettings, "histogramEnabled" | "histogramFilter" | "historyLimit"> & { history: PracticeHistory },
  ): void {
    const layout = this.activeLayout;
    if (!layout || !histogramEnabled) return;
    const attempts = history.recentAttempts(historyLimit, histogramFilter);
    if (this.changed(slot, "plot/histogram", JSON.stringify([historyLimit, attempts]))) {
      renderHistogramOverlay(this.graphView(slot, layout), attempts, historyLimit);
    }
  }

  private graphView(slot: number, layout: CustomHudLayout): GraphHudView {
    return {
      toggle: (panel, name, enabled) => this.toggle(slot, panel, name, enabled, layout),
      select: (panel, name, group) => this.select(slot, panel, name, group, layout),
      label: (panel, variable, value) => this.label(slot, panel, variable, value, layout),
    };
  }

  publishShot(playerName: string, feedback: ShotFeedback): void {
    const { shot, transition, peekReactionMs } = feedback;
    const shotDelay = transition.timeToShotMs === null ? "" : `  ·  Shot +${Math.round(transition.timeToShotMs)} ms`;
    const peekDelay = peekReactionMs === null ? "" : `  ·  Peek ${Math.round(peekReactionMs)} ms`;
    const message = `${playerName}\n${gradeText(shot)} / ${shot.threshold.toFixed(1)} u/s\n${strafeText(transition)}${shotDelay}${peekDelay}`;
    this.entity("wt_feedback")?.FireInput({ input: "SetMessage", value: message });
    Console.Log(`[Counter-Strafe] ${message.replaceAll("\n", " | ")}`);
    if (shot.grade === "PERFECT_STOP" && transition.type === "PERFECT") {
      this.entity("snd_perfect")?.FireInput({ input: "StartSound" });
    } else if (shot.grade === "FAIL_MOVING" || shot.grade === "FAIL_AIRBORNE") {
      this.entity("snd_fail")?.FireInput({ input: "StartSound" });
    }
  }

  publishStats(playerName: string, stats: StatsSummary): void {
    const lines = [playerName, ...sessionLines(stats),
      directionText("A→D", stats.directions["A->D"]),
      directionText("D→A", stats.directions["D->A"])];
    this.entity("wt_stats")?.FireInput({ input: "SetMessage", value: worldText(lines) });
  }

  publishHistogramGraph(attempts: readonly number[], historyLimit: number, filter: HistogramFilter): void {
    this.publishGraph("wt_timing_histogram", this.histogramGraph, JSON.stringify([historyLimit, filter, attempts]),
      () => buildHistogramPlot(attempts, historyLimit, filter), () => formatTimingHistogram(attempts, historyLimit, filter));
  }

  publishSpeedGraph(trace: SpeedTrace | null, speedPaused: boolean): void {
    this.publishGraph("wt_speed_graph", this.speedGraph, `${speedPaused}/${speedPlotKey(trace)}`,
      () => buildSpeedPlot(trace, speedPaused), () => formatSpeedGraph(trace, speedPaused));
  }

  clearNativeGraphs(): void {
    this.histogramGraph.clear();
    this.speedGraph.clear();
    releaseGraphModelAssets();
    this.nativeGraphsReady = false;
    this.nativeGraphSetupPending = false;
  }

  finishNativeGraphSetup(): boolean {
    if (!this.nativeGraphSetupPending || this.histogramGraph.loading || this.speedGraph.loading) return false;
    // Clone map templates after entity Think so their references have been initialized.
    this.nativeGraphSetupPending = false;
    this.nativeGraphsReady = true;
    this.graphDisplays.clear();
    return true;
  }

  private publishGraph(
    name: string,
    graph: NativeWallGraph,
    key: string,
    buildPlot: () => PracticePlot,
    formatText: () => string,
  ): void {
    const anchor = this.entity(name);
    if (!anchor) {
      if (this.graphDisplays.delete(name)) graph.clear();
      return;
    }
    const previous = this.graphDisplays.get(name);
    if (previous?.key === key) return;
    const message = this.nativeGraphsReady && graph.available && graph.render(anchor, buildPlot()) ? "" : formatText();
    if (previous?.message !== message) {
      anchor.FireInput({ input: "SetMessage", value: message });
      if (message && !previous?.message) anchor.FireInput({ input: "Enable" });
    }
    this.graphDisplays.set(name, { key, message });
  }

  private get activeLayout(): CustomHudLayout | undefined {
    return this.layout?.IsValid() ? this.layout : undefined;
  }

  private entity(name: string): Entity | undefined {
    const entity = this.entities.get(name);
    return entity?.IsValid() ? entity : undefined;
  }

  private find(name: string): Entity | undefined {
    const entity = Entities.FindByName(name).find((entry) => entry.IsValid());
    if (entity) this.entities.set(name, entity);
    else if (!this.missing.has(name)) {
      this.missing.add(name);
      Console.Log(`[Counter-Strafe] Missing Hammer entity ${name}`);
    }
    return entity;
  }

  private label(slot: number, panel: string, variable: string, value: string, hud = this.activeLayout): void {
    if (hud && this.changed(slot, `label/${panel}/${variable}`, value)) {
      hud.SetDialogVariableStringForPlayer(slot, panel, variable, value);
    }
  }

  private toggle(slot: number, panel: string, name: string, enabled: boolean, hud = this.activeLayout): void {
    if (hud && this.changed(slot, `${panel}/${name}`, enabled)) {
      hud.SetHasClassForPlayer(slot, panel, name, enabled);
    }
  }

  private select(slot: number, panel: string, name: string, group = "style", hud = this.activeLayout): void {
    if (!hud) return;
    const key = `select/${panel}/${group}`;
    const previous = this.playerValues.get(slot)?.get(key);
    if (!this.changed(slot, key, name)) return;
    if (typeof previous === "string" && previous) hud.SetHasClassForPlayer(slot, panel, previous, false);
    if (name) hud.SetHasClassForPlayer(slot, panel, name, true);
  }

  private changed(slot: number, key: string, value: string | boolean): boolean {
    let cache = this.playerValues.get(slot);
    if (!cache) this.playerValues.set(slot, cache = new Map());
    if (cache.get(key) === value) return false;
    cache.set(key, value);
    return true;
  }
}

function speedPlotKey(trace: SpeedTrace | null): string {
  if (!trace) return "";
  const { startTick, endTick, threshold, samples, counterTicks, shots, timingSpans } = trace;
  // Equal data at the same offsets draws the same rolling graph, even as the tick clock advances.
  return JSON.stringify([
    endTick - startTick,
    threshold,
    samples.map(({ tick, speed }) => [tick - startTick, speed]),
    counterTicks.map((tick) => tick - startTick),
    shots.map(({ tick, speed, hit }) => [tick - startTick, speed, hit]),
    timingSpans?.map(({ kind, startTick: start, endTick: end }) => [kind, start - startTick, end - startTick]),
  ]);
}

function gradeText(shot: ShotResult): string {
  const crouch = shot.crouching ? "  [CROUCH]" : "";
  return `${GRADE_TEXT[shot.grade]}  ·  ${shot.speed2D.toFixed(1)} u/s${crouch}`;
}

function strafeText(transition: ShotTransition): string {
  const { type, deltaTicks, deltaMs } = transition;
  if (type === "NONE") return "—";
  if (type === "COASTING") return "COASTING (No Counter-Key)";
  if (type === "ABORTED_OVERLAP") return "ABORTED OVERLAP";
  const offset = `(${signed(deltaMs)}ms / ${signed(deltaTicks)}t)`;
  if (type === "UNDERLAP" && deltaTicks === 1) return `${type} ${offset}  ·  Near-Perfect`;
  return `${type} ${offset}`;
}

function directionText(direction: string, stats: StatsBucketSummary): string {
  if (stats.shots === 0) return `${direction}  —`;
  return `${direction}  ${percent(stats.successRate)} · ${stats.avgSpeed2D.toFixed(1)} u/s · U ${ms(stats.avgUnderlapMs)} / O ${ms(stats.avgOverlapMs)}`;
}

function sessionLines(stats: StatsSummary): string[] {
  const { overall, recentAvgSpeed2D, validHits, validCounterStrafes, hitCounterStrafes } = stats;
  const { gradePercent, patternPercent } = overall;
  const { perfectCount, underlap, overlap } = validCounterStrafes;
  const validCount = perfectCount + underlap.count + overlap.count;
  const hitCount = hitCounterStrafes.perfectCount + hitCounterStrafes.underlap.count + hitCounterStrafes.overlap.count;
  return [
    `${overall.shots} shots · ${percent(overall.successRate)} stopped · ${validHits} valid heads`,
    `All attempts  P ${percent(patternPercent.PERFECT)} · U ${percent(patternPercent.UNDERLAP)} (${ms(overall.avgUnderlapMs)}) · O ${percent(patternPercent.OVERLAP)} (${ms(overall.avgOverlapMs)}) · C ${percent(patternPercent.COASTING)}`,
    `Valid C-strafe  ${validCount} · Perfect ${perfectCount}`,
    timingText("Underlap", underlap),
    timingText("Overlap", overlap),
    `Hit C-strafe  ${hitCount} · Perfect ${hitCounterStrafes.perfectCount}`,
    timingText("Hit Underlap", hitCounterStrafes.underlap),
    timingText("Hit Overlap", hitCounterStrafes.overlap),
    `Stop ${percent(gradePercent.PERFECT_STOP)} / Good ${percent(gradePercent.GOOD_STOP)} / Moving ${percent(gradePercent.FAIL_MOVING)} / Air ${percent(gradePercent.FAIL_AIRBORNE)}`,
    `Last 10  ${recentAvgSpeed2D.toFixed(1)} u/s · To shot ${ms(overall.avgTimeToShotMs)}`,
    `Streak ${overall.currentStreak}/${overall.bestStreak} · Aborted ${overall.abortedOverlaps}`,
  ];
}

function worldText(lines: string[]): string {
  const visible: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    const lineBytes = worldTextByteLength(line) + (visible.length === 0 ? 0 : 1);
    if (bytes + lineBytes > WORLD_TEXT_BYTES) break;
    bytes += lineBytes;
    visible.push(line);
  }
  return visible.join("\n");
}

function timingText(label: string, { count, avgTicks, avgMs }: CounterStrafeTimingSummary): string {
  const value = avgTicks === null || avgMs === null ? "—" : `${signed(avgMs, 1)} ms (${signed(avgTicks, 1)} t)`;
  return `${label}  ${count} · avg ${value}`;
}

function percent(value: number): string {
  return `${Math.round(value)}%`;
}

function ms(value: number | null): string {
  return value === null ? "—" : `${signed(Math.round(value))}ms`;
}

function signed(value: number, digits?: number): string {
  const magnitude = digits === undefined ? String(value) : value.toFixed(digits);
  return value > 0 ? `+${magnitude}` : magnitude;
}

function gaugeClass(speed: number): string {
  return `gauge-${Math.max(0, Math.min(50, Math.round(speed / 5)))}`;
}
