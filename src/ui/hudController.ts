import { Console, CustomHudLayout, Entities, type Entity } from "cs_script/point_script";
import type { ShotGrade, ShotResult } from "../core/shotAnalyzer";
import type { StatsBucketSummary, StatsSummary } from "../core/statsManager";
import type { ShotTransition, TransitionType } from "../core/strafeTracker";
import type { PracticeMode } from "../game/botManager";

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

  refreshEntities(): void {
    for (const slot of this.playerValues.keys()) this.activeLayout?.ResetForPlayer(slot);
    this.entities.clear();
    const entity = this.find("cs_practice_hud");
    this.layout = entity instanceof CustomHudLayout ? entity : undefined;
    this.playerValues.clear();
    for (const name of ["wt_feedback", "wt_stats", "snd_perfect", "snd_fail"]) this.find(name);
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
    details: boolean,
    stats: StatsSummary,
    latest: ShotFeedback | null,
    notice: string,
  ): void {
    this.label(slot, "ModeText", "mode_text", mode.replaceAll("_", " "));
    this.toggle(slot, "DetailsPanel", "is-hidden", !details);
    const hud = this.activeLayout;
    if (hud && this.changed(slot, "capture", details)) hud.SetInputCaptureEnabled(slot, details);
    this.label(slot, "DirectionAToD", "a_to_d_text", directionText("A→D", stats.directions["A->D"]));
    this.label(slot, "DirectionDToA", "d_to_a_text", directionText("D→A", stats.directions["D->A"]));
    this.label(slot, "SessionText", "session_text", sessionText(stats));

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
    const text = [playerName, sessionText(stats),
      directionText("A→D", stats.directions["A->D"]),
      directionText("D→A", stats.directions["D->A"])].join("\n");
    this.entity("wt_stats")?.FireInput({ input: "SetMessage", value: text });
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

function sessionText(stats: StatsSummary): string {
  const { overall, recentAvgSpeed2D, validHits } = stats;
  const { gradePercent, patternPercent } = overall;
  return [
    `${overall.shots} shots · ${percent(overall.successRate)} stopped · ${validHits} valid heads`,
    `Stop ${percent(gradePercent.PERFECT_STOP)} / Good ${percent(gradePercent.GOOD_STOP)} / Moving ${percent(gradePercent.FAIL_MOVING)} / Air ${percent(gradePercent.FAIL_AIRBORNE)}`,
    `P ${percent(patternPercent.PERFECT)} · U ${percent(patternPercent.UNDERLAP)} (${ms(overall.avgUnderlapMs)}) · O ${percent(patternPercent.OVERLAP)} (${ms(overall.avgOverlapMs)}) · C ${percent(patternPercent.COASTING)}`,
    `Last 10  ${recentAvgSpeed2D.toFixed(1)} u/s · To shot ${ms(overall.avgTimeToShotMs)}`,
    `Streak ${overall.currentStreak}/${overall.bestStreak} · Aborted ${overall.abortedOverlaps}`,
  ].join("\n");
}

function percent(value: number): string {
  return `${Math.round(value)}%`;
}

function ms(value: number | null): string {
  return value === null ? "—" : `${signed(Math.round(value))}ms`;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function gaugeClass(speed: number): string {
  return `gauge-${Math.max(0, Math.min(50, Math.round(speed / 5)))}`;
}
