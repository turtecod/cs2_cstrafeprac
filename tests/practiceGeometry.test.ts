import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpeedTrace } from "../src/core/practiceHistory";
import {
  buildHistogramPlot, buildSpeedPlot, speedPlotCeiling, type GraphPoint, type PracticePlot,
} from "../src/ui/practiceGeometry";

const plotLeft = 0.12;
const plotRight = 0.96;
const plotBottom = 0.22;
const plotTop = 0.84;
const startTick = 110;
const endTick = 149;

function tickX(tick: number): number {
  return plotLeft + (tick - startTick) / (endTick - startTick) * (plotRight - plotLeft);
}

function speedY(speed: number): number {
  return plotBottom + speed / 250 * (plotTop - plotBottom);
}

function near(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) < 1e-9;
}

function samePoint(actual: GraphPoint, expected: GraphPoint): boolean {
  return near(actual.x, expected.x) && near(actual.y, expected.y);
}

function strokeBetween(plot: PracticePlot, start: GraphPoint, end: GraphPoint) {
  const stroke = plot.strokes.find((item) => samePoint(item.start, start) && samePoint(item.end, end));
  assert.ok(stroke, `expected line from (${start.x}, ${start.y}) to (${end.x}, ${end.y})`);
  return stroke;
}

function labelWithText(plot: PracticePlot, text: string) {
  const label = plot.labels.find((item) => item.text === text);
  assert.ok(label, `expected label "${text}"`);
  return label;
}

test("native speed geometry connects consecutive samples at linear tick and speed positions", () => {
  const trace: SpeedTrace = {
    startTick,
    endTick,
    threshold: 76.5,
    samples: [
      { tick: 110, speed: 0 },
      { tick: 111, speed: 125 },
      { tick: 112, speed: 250 },
      { tick: 114, speed: 100 },
      { tick: 115, speed: 100 },
      { tick: 117, speed: 200 },
    ],
    counterTicks: [],
    shots: [],
  };
  const plot = buildSpeedPlot(trace);
  const first = strokeBetween(plot, { x: tickX(110), y: speedY(0) }, { x: tickX(111), y: speedY(125) });
  const second = strokeBetween(plot, { x: tickX(111), y: speedY(125) }, { x: tickX(112), y: speedY(250) });
  const flat = strokeBetween(plot, { x: tickX(114), y: speedY(100) }, { x: tickX(115), y: speedY(100) });
  assert.equal(second.color, first.color);
  assert.equal(flat.color, first.color);

  const series = plot.strokes.filter((stroke) => stroke.color === first.color);
  assert.equal(series.length, 4);
  const isolated = series.find((stroke) => near(stroke.start.y, speedY(200)));
  assert.ok(isolated);
  assert.ok(near(isolated.end.y, speedY(200)));
  assert.ok(near((isolated.start.x + isolated.end.x) / 2, tickX(117)));
  assert.ok(isolated.end.x - isolated.start.x < tickX(111) - tickX(110));
});

test("speed references, counter press, and shot symbols use their exact data coordinates", () => {
  const plot = buildSpeedPlot({
    startTick,
    endTick,
    threshold: 76.5,
    samples: [{ tick: 138, speed: 130 }, { tick: 140, speed: 120 }],
    counterTicks: [139, 139],
    shots: [
      { tick: 138, speed: 34, hit: false },
      { tick: 140, speed: 30, hit: true },
      { tick: 140, speed: 25, hit: false },
    ],
  });
  for (const [text, speed] of [["Stop <= 15", 15], ["Accuracy <= 76.5", 76.5]] as const) {
    const reference = strokeBetween(plot, { x: plotLeft, y: speedY(speed) }, { x: plotRight, y: speedY(speed) });
    assert.equal(reference.color, labelWithText(plot, text).color);
  }

  assert.ok(near(labelWithText(plot, "39").position.x, plotLeft));
  assert.ok(near(labelWithText(plot, "20").position.x, tickX(129)));
  assert.ok(plot.labels.some((label) => label.text === "0" && near(label.position.x, plotRight)));
  labelWithText(plot, "Ticks ago");
  strokeBetween(plot, { x: plotRight, y: plotBottom }, { x: plotRight, y: plotTop });

  const counterColor = labelWithText(plot, "| Counter key").color;
  const counter = plot.strokes.filter((stroke) => stroke.color === counterColor);
  assert.equal(counter.length, 1);
  const [press] = counter;
  assert.ok(press);
  assert.ok(near(press.start.x, tickX(139)) && near(press.end.x, tickX(139)));
  assert.ok(press.start.y < plotBottom && press.end.y > plotBottom);

  const missColor = labelWithText(plot, "X Shot miss").color;
  const cross = plot.strokes.filter((stroke) => stroke.color === missColor);
  assert.equal(cross.length, 2);
  const slopes = cross.map(({ start, end }) => {
    assert.ok(samePoint({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      { x: tickX(138), y: speedY(34) }));
    return Math.sign((end.y - start.y) * (end.x - start.x));
  });
  assert.deepEqual(slopes.sort(), [-1, 1]);

  const hitColor = labelWithText(plot, "O Shot hit").color;
  const ring = plot.strokes.filter((stroke) => stroke.color === hitColor);
  assert.ok(ring.length >= 4);
  assert.ok(ring.every(({ end }) => ring.some(({ start }) => samePoint(start, end))));
  const x = ring.map(({ start }) => start.x);
  const y = ring.map(({ start }) => start.y);
  assert.ok(near((Math.min(...x) + Math.max(...x)) / 2, tickX(140)));
  assert.ok(near((Math.min(...y) + Math.max(...y)) / 2, speedY(30)));
});

test("native speed colors apply only to the recorded transition segments", () => {
  const trace: SpeedTrace = {
    startTick,
    endTick,
    threshold: null,
    samples: [110, 111, 112, 113, 115, 116, 117, 118].map((tick) => ({ tick, speed: tick })),
    counterTicks: [],
    shots: [],
    timingSpans: [
      { kind: "underlap", startTick: 111, endTick: 113 },
      { kind: "overlap", startTick: 114, endTick: 117 },
    ],
  };
  const plot = buildSpeedPlot(trace);
  for (const [tick, color] of [
    [110, "255 255 255"], [111, "255 227 79"], [112, "255 227 79"],
    [115, "255 102 102"], [116, "255 102 102"], [117, "255 255 255"],
  ] as const) {
    const stroke = strokeBetween(plot, { x: tickX(tick), y: speedY(tick) }, { x: tickX(tick + 1), y: speedY(tick + 1) });
    assert.equal(stroke.color, color);
  }
  assert.ok(!plot.strokes.some(({ start, end }) => near(start.x, tickX(113)) && near(end.x, tickX(115))));
  assert.equal(labelWithText(plot, "Underlap").color, "255 227 79");
  assert.equal(labelWithText(plot, "Overlap").color, "255 102 102");
});

test("the shared speed ceiling accounts for the rolling window and actual shot speed", () => {
  const trace: SpeedTrace = {
    startTick,
    endTick,
    threshold: 73.1,
    samples: [{ tick: startTick - 1, speed: 900 }, { tick: endTick, speed: 255 }],
    counterTicks: [],
    shots: [{ tick: endTick, speed: 312, hit: false }],
  };
  assert.equal(speedPlotCeiling(null), 250);
  assert.equal(speedPlotCeiling(trace), 350);
  labelWithText(buildSpeedPlot(trace), "350");
  labelWithText(buildSpeedPlot(null), "Waiting for speed samples.");
});

test("native histogram marks signed bins as bars using only the requested recent attempts", () => {
  const plot = buildHistogramPlot([-7, 7, -30, -9, -1, 0, 0, 2, 8], 7);
  labelWithText(plot, "A/D SWITCH TIMING  N=7/7");
  const overlap = labelWithText(plot, "OVERLAP (-)");
  const perfect = labelWithText(plot, "PERFECT (0)");
  const underlap = labelWithText(plot, "UNDERLAP (+)");
  const barColors = new Set([overlap.color, perfect.color, underlap.color]);
  assert.equal(barColors.size, 3);
  const bars = plot.strokes.filter((stroke) => stroke.bar);
  assert.equal(bars.length, 5);

  const spacing = (plotRight - plotLeft) / 17;
  const center = (plotLeft + plotRight) / 2;
  const expected = [
    { text: "<-7", bin: -8, count: 2, color: overlap.color },
    { text: "-1", bin: -1, count: 1, color: overlap.color },
    { text: "0", bin: 0, count: 2, color: perfect.color },
    { text: "+2", bin: 2, count: 1, color: underlap.color },
    { text: ">+7", bin: 8, count: 1, color: underlap.color },
  ];
  for (const { text, bin, count, color } of expected) {
    const x = center + bin * spacing;
    const height = plotBottom + count / 2 * (plotTop - plotBottom);
    const tick = plot.labels.find((label) => label.text === text && near(label.position.x, x));
    assert.ok(tick);
    assert.ok(tick.position.y < plotBottom);
    const bar = strokeBetween(plot, { x, y: plotBottom }, { x, y: height });
    assert.equal(bar.color, color);
    assert.equal(bar.bar, true);
    assert.ok(plot.labels.some((label) =>
      label.text === String(count) && near(label.position.x, x) && label.position.y > height));
  }
});

test("dense plots keep strokes and labels within the native drawing budget", () => {
  const ticks = Array.from({ length: 40 }, (_, index) => startTick + index);
  const speed = buildSpeedPlot({
    startTick,
    endTick,
    threshold: 76.5,
    samples: ticks.map((tick, index) => ({ tick, speed: index % 2 === 0 ? 0 : 250 })),
    counterTicks: ticks,
    shots: ticks.map((tick) => ({ tick, speed: 0, hit: true })),
  });
  const histogram = buildHistogramPlot(Array.from({ length: 170 }, (_, index) => index % 17 - 8), 200);
  const hitColor = labelWithText(speed, "O Shot hit").color;
  const hits = speed.strokes.filter((stroke) => stroke.color === hitColor);
  assert.ok(hits.some(({ start }) => near(start.x, plotRight) && start.y > plotBottom));
  labelWithText(histogram, "A/D SWITCH TIMING  N=170/200");

  for (const plot of [speed, histogram]) {
    assert.ok(plot.strokes.length <= 128);
    assert.ok(plot.labels.length <= 45);
    const points = [
      ...plot.strokes.flatMap(({ start, end }) => [start, end]),
      ...plot.labels.map(({ position }) => position),
    ];
    assert.ok(points.every(({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
  }
});
