import { Console, CustomHudLayout, Entities, Instance, type CSPrecache, type Entity } from "cs_script/point_script";
import type { SpeedTrace } from "../core/practiceHistory";
import type { ShotGrade, ShotResult } from "../core/shotAnalyzer";
import type { CounterStrafeTimingSummary, StatsBucketSummary, StatsSummary } from "../core/statsManager";
import type { ShotTransition, TransitionType } from "../core/strafeTracker";
import type { PracticeMode } from "../game/botManager";
import { BEAM_MATERIAL, NativeWallGraph } from "./nativeWallGraph";
import { buildHistogramPlot, buildSpeedPlot, type PracticePlot } from "./practiceGeometry";
import { formatSpeedGraph, formatTimingHistogram } from "./practiceGraphs";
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

export class HudController {
  private layout: CustomHudLayout | undefined;
  private readonly entities = new Map<string, Entity>();
  private readonly missing = new Set<string>();
  private readonly playerValues = new Map<number, Map<string, string | boolean>>();
  private readonly histogramGraph = new NativeWallGraph("wt_timing_histogram");
  private readonly speedGraph = new NativeWallGraph("wt_speed_graph");
  private readonly graphDisplays = new Map<string, { key: string; message: string }>();
  private graphPrecache: CSPrecache | undefined;
  private graphPrecacheRequested = false;
  private graphLoadDeadline: number | undefined;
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
    this.prepareNativeGraphs();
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
    mode: PracticeMode,
    { details, advancedEnabled, historyLimit }: { details: boolean; advancedEnabled: boolean; historyLimit: number },
    stats: StatsSummary,
    latest: ShotFeedback | null,
    notice: string,
  ): void {
    this.label(slot, "ModeText", "mode_text", mode.replaceAll("_", " "));
    this.toggle(slot, "DetailsPanel", "is-hidden", !details);
    this.toggle(slot, "AdvancedPanel", "is-hidden", !(details || advancedEnabled));
    this.label(slot, "AdvancedSetting", "advanced_setting", advancedEnabled ? "ON" : "OFF");
    this.label(slot, "HistorySetting", "history_setting", String(historyLimit));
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

  publishGraphs(attempts: readonly number[], historyLimit: number, trace: SpeedTrace | null): void {
    this.publishGraph("wt_timing_histogram", this.histogramGraph, JSON.stringify([historyLimit, attempts]),
      () => buildHistogramPlot(attempts, historyLimit), () => formatTimingHistogram(attempts, historyLimit));
    this.publishGraph("wt_speed_graph", this.speedGraph, JSON.stringify(trace),
      () => buildSpeedPlot(trace), () => formatSpeedGraph(trace));
  }

  clearNativeGraphs(): void {
    this.histogramGraph.clear();
    this.speedGraph.clear();
    this.nativeGraphsReady = false;
    this.graphLoadDeadline = undefined;
    const precache = this.graphPrecache;
    this.graphPrecache = undefined;
    this.graphPrecacheRequested = false;
    try {
      precache?.Release();
    } catch (error) {
      Console.Log(`[Counter-Strafe] unable to release native graph precache: ${String(error)}`);
    }
  }

  finishNativeGraphSetup(): boolean {
    const deadline = this.graphLoadDeadline;
    if (deadline === undefined) return false;
    try {
      if (this.graphPrecache && !this.graphPrecache.IsServerLoaded()) {
        if (Instance.GetGameTime() < deadline) return false;
        Console.Log("[Counter-Strafe] native graph precache still pending; trying runtime spawn.");
      }
    } catch (error) {
      Console.Log(`[Counter-Strafe] unable to check native graph precache: ${String(error)}`);
    }
    this.graphLoadDeadline = undefined;
    this.nativeGraphsReady = true;
    this.graphDisplays.clear();
    return true;
  }

  private prepareNativeGraphs(): void {
    this.nativeGraphsReady = false;
    this.graphLoadDeadline = undefined;
    if (!this.histogramGraph.available && !this.speedGraph.available) return;

    // The first native spawn happens after entity Think, not inside map activation.
    this.graphLoadDeadline = Instance.GetGameTime() + 3;
    if (this.graphPrecacheRequested || typeof Instance.Precache !== "function") return;
    this.graphPrecacheRequested = true;
    try {
      this.graphPrecache = Instance.Precache({
        entities: ["env_beam", "point_worldtext"],
        resources: [BEAM_MATERIAL],
      });
    } catch (error) {
      Console.Log(`[Counter-Strafe] unable to precache native graph resources: ${String(error)}`);
    }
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
    if (previous?.message !== message) anchor.FireInput({ input: "SetMessage", value: message });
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

  private label(slot: number, panel: string, variable: string, value: string): void {
    const hud = this.activeLayout;
    if (hud && this.changed(slot, variable, value)) {
      hud.SetDialogVariableStringForPlayer(slot, panel, variable, value);
    }
  }

  private toggle(slot: number, panel: string, name: string, enabled: boolean): void {
    const hud = this.activeLayout;
    if (hud && this.changed(slot, `${panel}/${name}`, enabled)) {
      hud.SetHasClassForPlayer(slot, panel, name, enabled);
    }
  }

  private select(slot: number, panel: string, name: string): void {
    const hud = this.activeLayout;
    if (!hud) return;
    const previous = this.playerValues.get(slot)?.get(panel);
    if (!this.changed(slot, panel, name)) return;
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
