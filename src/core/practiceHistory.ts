export const DEFAULT_HISTORY_LIMIT = 10;
export const MAX_HISTORY_LIMIT = 200;
export const SPEED_WINDOW_TICKS = 40;
export const SPEED_POST_TICKS = 8;
export const HISTOGRAM_TICK_RADIUS = 7;
export const HISTOGRAM_TAIL_BUCKET = HISTOGRAM_TICK_RADIUS + 1;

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

export interface SpeedTrace {
  startTick: number;
  endTick: number;
  threshold: number | null;
  samples: readonly SpeedSample[];
  counterTicks: readonly number[];
  shots: readonly ShotMarker[];
}

export interface PracticeHistorySnapshot {
  attempts: readonly number[];
  samples: readonly SpeedSample[];
  counterTicks: readonly number[];
  shots: readonly ShotMarker[];
  threshold: number | null;
  trace: SpeedTrace | null;
}

type SpeedCapture = Omit<SpeedTrace, "samples"> & { samples: SpeedSample[] };

export class PracticeHistory {
  private readonly attempts: number[];
  private readonly samples: SpeedSample[];
  private readonly counterTicks: number[];
  private readonly shots: ShotMarker[];
  private threshold: number | null;
  private trace: SpeedCapture | null;

  constructor(snapshot?: PracticeHistorySnapshot) {
    this.attempts = snapshot?.attempts.slice(-MAX_HISTORY_LIMIT) ?? [];
    this.samples = snapshot?.samples.map((sample) => ({ ...sample })) ?? [];
    this.counterTicks = [...(snapshot?.counterTicks ?? [])];
    this.shots = snapshot?.shots.map((shot) => ({ ...shot })) ?? [];
    this.threshold = snapshot?.threshold ?? null;
    this.trace = snapshot?.trace ? copyTrace(snapshot.trace) : null;
  }

  recordSample(tick: number, speed: number, threshold?: number): boolean {
    const previousTick = this.samples.at(-1)?.tick;
    if (previousTick !== undefined && tick < previousTick) return false;

    const sample = { tick, speed };
    appendSample(this.samples, sample);
    this.threshold = threshold ?? null;
    this.trimBuffers(tick);

    const trace = this.trace;
    if (!trace || (previousTick !== undefined && previousTick >= trace.endTick)) return false;
    if (tick >= trace.startTick && tick <= trace.endTick) appendSample(trace.samples, sample);
    return tick >= trace.endTick;
  }

  recordAttempt(deltaTicks: number, counterPressTick: number, completionTick: number): void {
    this.attempts.push(deltaTicks);
    if (this.attempts.length > MAX_HISTORY_LIMIT) this.attempts.shift();
    this.counterTicks.push(counterPressTick);
    this.capture(completionTick, this.threshold);
  }

  recordShot(tick: number, speed: number, threshold: number, hit: boolean): void {
    this.shots.push({ tick, speed, hit });
    this.capture(tick, threshold);
  }

  recentAttempts(limit = DEFAULT_HISTORY_LIMIT): number[] {
    if (!(limit > 0)) return [];
    const count = Math.min(MAX_HISTORY_LIMIT, Math.trunc(limit));
    return this.attempts.slice(Math.max(0, this.attempts.length - count));
  }

  speedTrace(): SpeedTrace | null {
    return this.trace ? copyTrace(this.trace) : null;
  }

  resetSpeed(): void {
    this.samples.length = 0;
    this.counterTicks.length = 0;
    this.shots.length = 0;
    this.threshold = null;
    this.trace = null;
  }

  snapshot(): PracticeHistorySnapshot {
    return {
      attempts: [...this.attempts],
      samples: this.samples.map((sample) => ({ ...sample })),
      counterTicks: [...this.counterTicks],
      shots: this.shots.map((shot) => ({ ...shot })),
      threshold: this.threshold,
      trace: this.speedTrace(),
    };
  }

  private trimBuffers(tick: number): void {
    const earliest = tick - SPEED_WINDOW_TICKS + 1;
    discardBefore(this.samples, earliest, (sample) => sample.tick);
    discardBefore(this.counterTicks, earliest, (counterTick) => counterTick);
    discardBefore(this.shots, earliest, (shot) => shot.tick);
  }

  private capture(tick: number, threshold: number | null): void {
    this.trimBuffers(tick);
    const endTick = tick + SPEED_POST_TICKS;
    const startTick = endTick - SPEED_WINDOW_TICKS + 1;
    const inWindow = (markerTick: number) => markerTick >= startTick && markerTick <= endTick;
    this.trace = {
      startTick,
      endTick,
      threshold,
      samples: this.samples.filter((sample) => inWindow(sample.tick)),
      counterTicks: this.counterTicks.filter(inWindow),
      shots: this.shots.filter((shot) => inWindow(shot.tick)),
    };
  }
}

function appendSample(samples: SpeedSample[], sample: SpeedSample): void {
  if (samples.at(-1)?.tick === sample.tick) samples[samples.length - 1] = sample;
  else samples.push(sample);
}

function discardBefore<T>(items: T[], earliest: number, tickOf: (item: T) => number): void {
  for (let first = items[0]; first !== undefined && tickOf(first) < earliest; first = items[0]) {
    items.shift();
  }
}

function copyTrace(trace: SpeedTrace): SpeedCapture {
  return {
    ...trace,
    samples: trace.samples.map((sample) => ({ ...sample })),
    counterTicks: [...trace.counterTicks],
    shots: trace.shots.map((shot) => ({ ...shot })),
  };
}
