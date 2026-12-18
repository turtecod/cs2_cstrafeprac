import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpeedTrace } from "../src/core/practiceHistory";
import { formatSpeedGraph, formatTimingHistogram } from "../src/ui/practiceGraphs";

function wallRows(text: string): string[] {
  const rows = text.split("\n");
  assert.ok(rows.length <= 15);
  assert.ok(Buffer.byteLength(text, "utf8") <= 511);
  return rows;
}

function plotRow(rows: string[], label: string): string {
  const row = rows.find((line) => line.slice(0, line.indexOf("|")).trim() === label);
  assert.ok(row, `missing plot row ${label}`);
  return row.slice(row.indexOf("|") + 1);
}

test("the timing histogram places overlap left, underlap right, and retains both overflow counts", () => {
  const attempts = [-30, -8, -7, -1, -1, 0, 0, 0, 1, 7, 8, 29];
  const text = formatTimingHistogram(attempts, 16);
  const rows = wallRows(text);
  assert.match(text, /N=12\/16/);
  assert.match(text, /^\s*\d+\|[^\n]*█/m);

  const ticks = rows.find((row) => row.trimStart().startsWith("tick|"));
  const counts = rows.find((row) => row.trimStart().startsWith("count|"));
  assert.ok(ticks);
  assert.ok(counts);
  assert.deepEqual(ticks.slice(ticks.indexOf("|") + 1).trim().split(/\s+/), [
    "<", "-7", "-6", "-5", "-4", "-3", "-2", "-1", "0", "+1", "+2", "+3", "+4", "+5", "+6", "+7", ">",
  ]);
  const countCells = counts.slice(counts.indexOf("|") + 1);
  assert.deepEqual(
    Array.from({ length: 17 }, (_, index) => Number(countCells.slice(index * 3, (index + 1) * 3))),
    [2, 1, 0, 0, 0, 0, 0, 2, 3, 1, 0, 0, 0, 0, 0, 1, 2],
  );
  const recent = wallRows(formatTimingHistogram([100, ...attempts], 12));
  assert.match(recent.join("\n"), /N=12\/12/);
  assert.ok(recent.includes(counts));
  wallRows(formatTimingHistogram(Array<number>(200).fill(29), 200));
  const filledBins = Array.from({ length: 170 }, (_, index) => index % 17 - 8);
  const dense = wallRows(formatTimingHistogram(filledBins, 200));
  assert.equal(plotRow(dense, "count"), " 10".repeat(17));
  assert.equal(plotRow(dense, "tick"), plotRow(rows, "tick"));
});

test("the speed chart aligns sample, miss, hit, and counter-key markers by tick", () => {
  const trace: SpeedTrace = {
    startTick: 110,
    endTick: 149,
    threshold: 76.5,
    samples: [
      { tick: 112, speed: 240 },
      { tick: 139, speed: 76.5 },
      { tick: 141, speed: 15 },
    ],
    counterTicks: [139, 141],
    shots: [
      { tick: 139, speed: 76.5, hit: false },
      { tick: 141, speed: 15, hit: true },
    ],
  };
  const rows = wallRows(formatSpeedGraph(trace));
  assert.equal(plotRow(rows, "250")[2], "■");
  assert.equal(plotRow(rows, "15P")[31], "o");
  assert.equal(plotRow(rows, "76.5A")[29], "x");
  const keyPlot = plotRow(rows, "key");
  assert.equal(keyPlot[29], "C");
  assert.equal(keyPlot[31], "C");
  const timeAxis = plotRow(rows, "t ago");
  assert.ok(timeAxis.startsWith("39"));
  assert.equal(timeAxis.slice(19, 21), "20");
  assert.equal(timeAxis[39], "0");
  assert.match(formatSpeedGraph(null), /Waiting for speed samples/);
});

test("consecutive samples form a step line with a gap across unsampled ticks", () => {
  const trace: SpeedTrace = {
    startTick: 110,
    endTick: 149,
    threshold: 76.5,
    samples: [
      { tick: 112, speed: 240 },
      { tick: 113, speed: 240 },
      { tick: 114, speed: 76.5 },
      { tick: 115, speed: 76.5 },
      { tick: 117, speed: 76.5 },
    ],
    counterTicks: [],
    shots: [],
  };
  const rows = wallRows(formatSpeedGraph(trace));
  assert.equal(plotRow(rows, "250").slice(3, 5), "═╗");
  assert.equal(plotRow(rows, "192")[4], "║");
  assert.equal(plotRow(rows, "134")[4], "║");
  const accuracy = plotRow(rows, "76.5A");
  assert.equal(accuracy[4], "╚");
  assert.equal(accuracy[6], accuracy[0]);
  assert.equal(accuracy[7], "■");
});

test("the compact legend keeps a solid line for a full braking and recovery window", () => {
  const speeds = [
    122, 137, 156, 174, 188, 199, 210, 215, 215, 215, 215, 215, 215, 215, 215, 215,
    178, 143, 92, 51, 14, 11, 29, 41, 73, 102, 133, 155, 177, 199, 205, 209,
    210, 210, 175, 131, 92, 54, 28, 10,
  ];
  const rows = wallRows(formatSpeedGraph({
    startTick: 0,
    endTick: 39,
    threshold: 73.1,
    samples: speeds.map((speed, tick) => ({ tick, speed })),
    counterTicks: [16, 34],
    shots: [{ tick: 31, speed: 209, hit: false }],
  }));
  assert.match(plotRow(rows, "250"), /═.*x/);
  assert.equal(plotRow(rows, "key")[34], "C");
});

test("the plotted line stays connected in the ASCII fallback for a dense speed trace", () => {
  const trace: SpeedTrace = {
    startTick: 110,
    endTick: 149,
    threshold: 76.5,
    samples: Array.from({ length: 40 }, (_, index) => ({
      tick: 110 + index,
      speed: index % 2 === 0 ? 0 : 250,
    })),
    counterTicks: [149],
    shots: [],
  };
  const text = formatSpeedGraph(trace);
  const rows = wallRows(text);
  assert.doesNotMatch(text, /[■═║╝╚╩╗╔╦╣╠╬]/);
  assert.equal(plotRow(rows, "250").slice(1, 3), "++");
  assert.equal(plotRow(rows, "76.5A").slice(1, 3), "||");
  assert.equal(plotRow(rows, "0").slice(1, 3), "++");
  assert.equal(plotRow(rows, "key")[39], "C");
});
