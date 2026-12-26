export const TICK_MS = 1000 / 64;
export const MIN_ATTEMPT_SPEED = 135.2;
export const COASTING_TICKS = 12;

export const DIRECTIONS = ["A->D", "D->A"] as const;
export const STRAFE_PATTERNS = ["PERFECT", "UNDERLAP", "OVERLAP", "COASTING"] as const;

export type Direction = typeof DIRECTIONS[number];
export type StrafePattern = typeof STRAFE_PATTERNS[number];
export type TransitionType = StrafePattern | "ABORTED_OVERLAP" | "NONE";

type Side = "left" | "right";
type Input = Side | "neutral" | "both";

export interface StrafeSample {
  left: boolean;
  right: boolean;
  speed2D: number;
  timeMs: number;
}

export interface StrafeTransition {
  type: TransitionType;
  direction: Direction | null;
  deltaTicks: number;
  deltaMs: number;
  counterPressTime: number | null;
}

/** Observed input interval in milliseconds, with an inclusive start and exclusive end. */
export interface StrafeTimingSpan {
  kind: "underlap" | "overlap";
  startTime: number;
  endTime: number;
}

export interface CompletedStrafeTransition extends StrafeTransition {
  timingSpans?: readonly StrafeTimingSpan[];
}

export interface ShotTransition extends StrafeTransition {
  timeToShotMs: number | null;
}

interface PendingTransition {
  from: Side;
  neutralTicks: number;
  overlapTicks: number;
  counterPressTime: number | null;
  startTime?: number;
}

export interface StrafeTrackerSnapshot {
  previousInput: Input;
  previousSpeed: number;
  pending: PendingTransition | null;
  latest: StrafeTransition | null;
}

const NO_TRANSITION: StrafeTransition = {
  type: "NONE",
  direction: null,
  deltaTicks: 0,
  deltaMs: 0,
  counterPressTime: null,
};

export class StrafeTracker {
  private previousInput: Input;
  private previousSpeed: number;
  private pending: PendingTransition | null;
  private latest: StrafeTransition | null;

  constructor(snapshot?: StrafeTrackerSnapshot) {
    this.previousInput = snapshot?.previousInput ?? "neutral";
    this.previousSpeed = snapshot?.previousSpeed ?? 0;
    this.pending = snapshot?.pending ? { ...snapshot.pending } : null;
    this.latest = snapshot?.latest ? { ...snapshot.latest } : null;
  }

  update(sample: StrafeSample): CompletedStrafeTransition | undefined {
    const input = readInput(sample);

    if (
      !this.pending && input !== this.previousInput &&
      (this.previousInput === "left" || this.previousInput === "right") &&
      this.previousSpeed >= MIN_ATTEMPT_SPEED
    ) {
      this.latest = null;
      this.pending = {
        from: this.previousInput,
        neutralTicks: 0,
        overlapTicks: 0,
        counterPressTime: null,
        startTime: sample.timeMs,
      };
    }

    const completed = this.pending ? this.advance(this.pending, input, sample.timeMs) : undefined;

    this.previousInput = input;
    this.previousSpeed = sample.speed2D;
    return completed ? { ...completed } : undefined;
  }

  consumeShot(timeMs: number): ShotTransition {
    if (this.pending && this.previousInput === "neutral") {
      this.finish(this.pending, "COASTING");
    }

    const transition = this.latest ?? NO_TRANSITION;
    this.latest = null;
    return {
      ...transition,
      timeToShotMs: transition.counterPressTime === null
        ? null
        : Math.max(0, timeMs - transition.counterPressTime),
    };
  }

  snapshot(): StrafeTrackerSnapshot {
    return {
      previousInput: this.previousInput,
      previousSpeed: this.previousSpeed,
      pending: this.pending ? { ...this.pending } : null,
      latest: this.latest ? { ...this.latest } : null,
    };
  }

  private advance(
    pending: PendingTransition,
    input: Input,
    timeMs: number,
  ): CompletedStrafeTransition | undefined {
    if (input === "neutral") {
      if (pending.counterPressTime !== null) {
        this.finish(pending, "ABORTED_OVERLAP");
      } else if (++pending.neutralTicks >= COASTING_TICKS) {
        this.finish(pending, "COASTING");
      }
      return;
    }

    if (input === "both") {
      pending.counterPressTime ??= timeMs;
      if (pending.neutralTicks === 0) pending.overlapTicks++;
      return;
    }

    if (input === pending.from) {
      if (pending.counterPressTime !== null) {
        this.finish(pending, "ABORTED_OVERLAP");
      } else {
        this.pending = null;
      }
      return;
    }

    const counterPressTime = pending.counterPressTime ?? timeMs;
    const timingSpans: StrafeTimingSpan[] = [];
    // Older reload snapshots might only have a count, without the observed start time.
    if (pending.neutralTicks > 0 && pending.startTime !== undefined && pending.startTime < counterPressTime) {
      timingSpans.push({ kind: "underlap", startTime: pending.startTime, endTime: counterPressTime });
    }
    if (pending.counterPressTime !== null && pending.counterPressTime < timeMs) {
      timingSpans.push({ kind: "overlap", startTime: pending.counterPressTime, endTime: timeMs });
    }
    const deltaTicks = pending.neutralTicks - pending.overlapTicks;
    const type = deltaTicks > 0 ? "UNDERLAP" : deltaTicks < 0 ? "OVERLAP" : "PERFECT";
    const completed = this.finish(pending, type, deltaTicks, counterPressTime);
    return timingSpans.length > 0 ? { ...completed, timingSpans } : completed;
  }

  private finish(
    pending: PendingTransition,
    type: StrafePattern | "ABORTED_OVERLAP",
    deltaTicks = 0,
    counterPressTime: number | null = null,
  ): StrafeTransition {
    this.latest = {
      type,
      direction: pending.from === "left" ? "A->D" : "D->A",
      deltaTicks,
      deltaMs: Math.sign(deltaTicks) * Math.round(Math.abs(deltaTicks) * TICK_MS),
      counterPressTime,
    };
    this.pending = null;
    return this.latest;
  }
}

function readInput({ left, right }: StrafeSample): Input {
  if (left && right) return "both";
  if (left) return "left";
  if (right) return "right";
  return "neutral";
}
