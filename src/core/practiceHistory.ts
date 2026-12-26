export const DEFAULT_HISTORY_LIMIT = 30;
export const HISTORY_LIMIT_OPTIONS = [15, 30, 50, 100] as const;
export const MAX_HISTORY_LIMIT = 200;
export const HISTOGRAM_FILTERS = ["all", "shots", "hits"] as const;
export type HistogramFilter = (typeof HISTOGRAM_FILTERS)[number];
export const SPEED_WINDOW_TICKS = 40;
export const HUD_SPEED_WINDOW_TICKS = 128;
export const SPEED_REFRESH_OPTIONS = [1, 2, 4] as const;
export type SpeedRefreshTicks = (typeof SPEED_REFRESH_OPTIONS)[number];
export const DEFAULT_SPEED_REFRESH_TICKS: SpeedRefreshTicks = 1;
export const HISTOGRAM_TICK_RADIUS = 7;
export const HISTOGRAM_TAIL_BUCKET = HISTOGRAM_TICK_RADIUS + 1;

export function isHistoryLimit(value: number): value is (typeof HISTORY_LIMIT_OPTIONS)[number] {
  return HISTORY_LIMIT_OPTIONS.some((limit) => limit === value);
}

export function isHistogramFilter(value: unknown): value is HistogramFilter {
  return HISTOGRAM_FILTERS.some((filter) => filter === value);
}

export function isSpeedRefreshTicks(value: number): value is SpeedRefreshTicks {
  return SPEED_REFRESH_OPTIONS.some((ticks) => ticks === value);
}

export function timingHistogram(attempts: readonly number[], historyLimit: number) {
  const limit = Number.isFinite(historyLimit)
    ? Math.min(MAX_HISTORY_LIMIT, Math.max(1, Math.trunc(historyLimit)))
    : DEFAULT_HISTORY_LIMIT;
  const recent = attempts.slice(-limit).filter(Number.isInteger);
  const counts = Array<number>(2 * HISTOGRAM_TAIL_BUCKET + 1).fill(0);
  for (const tick of recent) {
    const bucket = HISTOGRAM_TAIL_BUCKET + Math.max(-HISTOGRAM_TAIL_BUCKET, Math.min(HISTOGRAM_TAIL_BUCKET, tick));
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  return { limit, total: recent.length, counts };
}

interface SpeedSample {
  tick: number;
  speed: number;
}

interface ShotMarker extends SpeedSample {
  hit: boolean;
}

interface AttemptRecord {
  deltaTicks: number;
  counterPressTick?: number;
  completedTick?: number;
  result?: "shot" | "hit";
}

/** Colors the speed segments starting at startTick up to, but excluding, endTick. */
export interface SpeedTimingSpan {
  kind: "underlap" | "overlap";
  startTick: number;
  endTick: number;
}

export interface SpeedTrace {
  startTick: number;
  endTick: number;
  threshold: number | null;
  samples: readonly SpeedSample[];
  counterTicks: readonly number[];
  shots: readonly ShotMarker[];
  timingSpans?: readonly SpeedTimingSpan[];
}

export function sliceSpeedTrace(trace: SpeedTrace, windowTicks: number): SpeedTrace {
  const startTick = trace.endTick - windowTicks + 1;
  if (startTick <= trace.startTick) return trace;
  return {
    ...trace,
    startTick,
    samples: trace.samples.filter((sample) => sample.tick >= startTick),
    counterTicks: trace.counterTicks.filter((tick) => tick >= startTick),
    shots: trace.shots.filter((shot) => shot.tick >= startTick),
    timingSpans: clipTimingSpans(trace.timingSpans ?? [], startTick, trace.endTick),
  };
}

function clipTimingSpans(spans: readonly SpeedTimingSpan[], startTick: number, endTick: number): SpeedTimingSpan[] {
  const clipped: SpeedTimingSpan[] = [];
  for (const span of spans) {
    const start = Math.max(startTick, span.startTick);
    const end = Math.min(endTick, span.endTick);
    if (start < end) clipped.push({ kind: span.kind, startTick: start, endTick: end });
  }
  return clipped;
}

export interface PracticeHistorySnapshot {
  attempts: readonly number[];
  attemptRecords?: readonly AttemptRecord[];
  olderShotAttempts?: readonly number[];
  olderHitAttempts?: readonly number[];
  samples: readonly SpeedSample[];
  counterTicks: readonly number[];
  shots: readonly ShotMarker[];
  timingSpans?: readonly SpeedTimingSpan[];
  threshold: number | null;
}

export class PracticeHistory {
  private readonly attempts: AttemptRecord[];
  private readonly olderShotAttempts: number[];
  private readonly olderHitAttempts: number[];
  private readonly samples: SpeedSample[];
  private readonly counterTicks: number[];
  private readonly shots: ShotMarker[];
  private readonly timingSpans: SpeedTimingSpan[];
  private threshold: number | null;

  constructor(snapshot?: PracticeHistorySnapshot) {
    this.attempts = snapshot?.attemptRecords?.slice(-MAX_HISTORY_LIMIT).map((attempt) => ({ ...attempt }))
      ?? snapshot?.attempts.slice(-MAX_HISTORY_LIMIT).map((deltaTicks) => ({ deltaTicks })) ?? [];
    this.olderShotAttempts = snapshot?.olderShotAttempts?.slice(-MAX_HISTORY_LIMIT) ?? [];
    this.olderHitAttempts = snapshot?.olderHitAttempts?.slice(-MAX_HISTORY_LIMIT) ?? [];
    this.trimAttemptArchives();
    this.samples = snapshot?.samples.map((sample) => ({ ...sample })) ?? [];
    this.counterTicks = [...(snapshot?.counterTicks ?? [])];
    this.shots = snapshot?.shots.map((shot) => ({ ...shot })) ?? [];
    this.timingSpans = snapshot?.timingSpans?.map((span) => ({ ...span })) ?? [];
    this.threshold = snapshot?.threshold ?? null;
    const newestSample = this.samples.at(-1);
    if (newestSample) this.trimBuffers(newestSample.tick);
  }

  recordSample(tick: number, speed: number, threshold?: number): void {
    const previousTick = this.samples.at(-1)?.tick;
    if (previousTick !== undefined && tick < previousTick) return;

    const sample = { tick, speed };
    if (previousTick === tick) this.samples[this.samples.length - 1] = sample;
    else this.samples.push(sample);
    this.threshold = threshold ?? null;
    this.trimBuffers(tick);
  }

  recordAttempt(
    deltaTicks: number, counterPressTick: number, completedTick = counterPressTick,
    timingSpans: readonly SpeedTimingSpan[] = [],
  ): void {
    this.attempts.push({ deltaTicks, counterPressTick, completedTick });
    if (this.attempts.length > MAX_HISTORY_LIMIT) {
      const oldest = this.attempts.shift();
      if (oldest?.result) this.olderShotAttempts.push(oldest.deltaTicks);
      if (oldest?.result === "hit") this.olderHitAttempts.push(oldest.deltaTicks);
    }
    this.counterTicks.push(counterPressTick);
    for (const span of timingSpans) {
      if (span.startTick < span.endTick) this.timingSpans.push({ ...span });
    }
    this.trimBuffers(this.samples.at(-1)?.tick ?? counterPressTick);
  }

  recordAttemptResult(counterPressTick: number, fireTick: number, hit: boolean): void {
    for (let index = this.attempts.length - 1; index >= 0; index--) {
      const attempt = this.attempts[index];
      if (attempt?.counterPressTick !== counterPressTick) continue;
      if (attempt.completedTick === undefined || attempt.completedTick > fireTick) return;
      if (attempt.result === "hit" || (attempt.result === "shot" && !hit)) return;
      attempt.result = hit ? "hit" : "shot";
      this.trimAttemptArchives();
      return;
    }
  }

  recordShot(tick: number, speed: number, threshold: number, hit: boolean): void {
    this.shots.push({ tick, speed, hit });
    const newest = this.samples.at(-1)?.tick;
    if (newest === tick) this.threshold ??= threshold;
    this.trimBuffers(newest ?? tick);
  }

  recentAttempts(limit = DEFAULT_HISTORY_LIMIT, filter: HistogramFilter = "all"): number[] {
    if (!(limit > 0)) return [];
    const count = Math.min(MAX_HISTORY_LIMIT, Math.trunc(limit));
    if (count === 0) return [];
    if (filter === "all") return this.attempts.slice(-count).map(({ deltaTicks }) => deltaTicks);

    const recent = this.attempts
      .filter(({ result }) => filter === "shots" ? result !== undefined : result === "hit")
      .slice(-count)
      .map(({ deltaTicks }) => deltaTicks);
    const remaining = count - recent.length;
    const older = filter === "shots" ? this.olderShotAttempts : this.olderHitAttempts;
    return remaining > 0 ? [...older.slice(-remaining), ...recent] : recent;
  }

  speedTrace(windowTicks = SPEED_WINDOW_TICKS): SpeedTrace | null {
    const newest = this.samples.at(-1);
    if (!newest) return null;

    const endTick = newest.tick;
    const startTick = endTick - windowTicks + 1;
    return {
      startTick,
      endTick,
      threshold: this.threshold,
      samples: this.samples.filter((sample) => sample.tick >= startTick).map((sample) => ({ ...sample })),
      counterTicks: this.counterTicks.filter((tick) => tick >= startTick && tick <= endTick),
      shots: this.shots.filter((shot) => shot.tick >= startTick && shot.tick <= endTick).map((shot) => ({ ...shot })),
      timingSpans: clipTimingSpans(this.timingSpans, startTick, endTick),
    };
  }

  resetSpeed(): void {
    this.samples.length = 0;
    this.counterTicks.length = 0;
    this.shots.length = 0;
    this.timingSpans.length = 0;
    this.threshold = null;
  }

  snapshot(): PracticeHistorySnapshot {
    return {
      attempts: this.recentAttempts(MAX_HISTORY_LIMIT),
      attemptRecords: this.attempts.map((attempt) => ({ ...attempt })),
      olderShotAttempts: [...this.olderShotAttempts],
      olderHitAttempts: [...this.olderHitAttempts],
      samples: this.samples.map((sample) => ({ ...sample })),
      counterTicks: [...this.counterTicks],
      shots: this.shots.map((shot) => ({ ...shot })),
      timingSpans: this.timingSpans.map((span) => ({ ...span })),
      threshold: this.threshold,
    };
  }

  private trimAttemptArchives(): void {
    if (this.olderShotAttempts.length === 0 && this.olderHitAttempts.length === 0) return;
    let recentShots = 0;
    let recentHits = 0;
    for (const { result } of this.attempts) {
      if (result !== undefined) recentShots++;
      if (result === "hit") recentHits++;
    }
    // Expiring an All record moves a qualifying value into its archive without increasing its population.
    this.olderShotAttempts.splice(0, Math.max(0, this.olderShotAttempts.length + recentShots - MAX_HISTORY_LIMIT));
    this.olderHitAttempts.splice(0, Math.max(0, this.olderHitAttempts.length + recentHits - MAX_HISTORY_LIMIT));
  }

  private trimBuffers(tick: number): void {
    const earliest = tick - HUD_SPEED_WINDOW_TICKS + 1;
    discardBefore(this.samples, earliest, (sample) => sample.tick);
    keepRecent(this.counterTicks, earliest, (counterTick) => counterTick);
    keepRecent(this.shots, earliest, (shot) => shot.tick);
    keepRecent(this.timingSpans, earliest, (span) => span.endTick - 1);
  }
}

function discardBefore<T>(items: T[], earliest: number, tickOf: (item: T) => number): void {
  for (let first = items[0]; first !== undefined && tickOf(first) < earliest; first = items[0]) {
    items.shift();
  }
}

function keepRecent<T>(items: T[], earliest: number, tickOf: (item: T) => number): void {
  // Queued gun-fire events may be received after tick sampling.
  let length = 0;
  for (const item of items) {
    if (tickOf(item) >= earliest) items[length++] = item;
  }
  items.length = length;
}
