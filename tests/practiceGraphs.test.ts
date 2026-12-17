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

test("the timing histogram places overlap left, underlap right, and retains both overflow counts", () => {
  const attempts = [-30, -8, -7, -1, -1, 0, 0, 0, 1, 7, 8, 29];
  const text = formatTimingHistogram(attempts, 16);
  const rows = wallRows(text);
  assert.match(text, /N=12\/16/);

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
});

test("the speed chart aligns sample, miss, hit, and counter-key markers by tick", () => {
  const trace: SpeedTrace = {
    startTick: 110,
    endTick: 149,
    threshold: 76.5,
    samples: [
      { tick: 112, speed: 240 },
      { tick: 139, speed: 140 },
      { tick: 141, speed: 110 },
    ],
    counterTicks: [139, 141],
    shots: [
      { tick: 139, speed: 76.5, hit: false },
      { tick: 141, speed: 15, hit: true },
    ],
  };
  const rows = wallRows(formatSpeedGraph(trace));
  const plot = rows
    .filter((row) => /^\s*\d+(?:\.\d+)?[PA ]\|/.test(row))
    .map((row) => row.slice(row.indexOf("|") + 1));
  assert.ok(plot.some((row) => row[2] === "."));
  const perfect = rows.find((row) => row.trimStart().startsWith("15P|"));
  const accurate = rows.find((row) => row.trimStart().startsWith("76.5A|"));
  assert.ok(perfect);
  assert.ok(accurate);
  assert.equal(perfect.slice(perfect.indexOf("|") + 1)[31], "o");
  assert.equal(accurate.slice(accurate.indexOf("|") + 1)[29], "x");
  const keys = rows.find((row) => row.trimStart().startsWith("key"));
  assert.ok(keys);
  const keyPlot = keys.slice(keys.indexOf("|") + 1);
  assert.equal(keyPlot[29], "C");
  assert.equal(keyPlot[31], "C");

  const lateSamples = [0, 15, 45, 76.5, 125, 180, 250]
    .map((speed, index) => ({ tick: 143 + index, speed }));
  wallRows(formatSpeedGraph({ ...trace, samples: lateSamples, counterTicks: [149] }));
});
