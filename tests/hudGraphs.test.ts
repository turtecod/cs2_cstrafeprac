import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpeedTrace } from "../src/core/practiceHistory";
import { renderHistogramOverlay, renderSpeedOverlay, type GraphHudView } from "../src/ui/hudGraphs";

class RecordingView implements GraphHudView {
  private readonly classes = new Map<string, boolean>();
  private readonly selections = new Map<string, string>();
  private readonly labels = new Map<string, string>();

  toggle(panelId: string, className: string, enabled: boolean) {
    this.classes.set(`${panelId}/${className}`, enabled);
  }

  select(panelId: string, value: string, group = "") {
    this.selections.set(`${panelId}/${group}`, value);
  }

  label(panelId: string, variable: string, value: string) {
    this.labels.set(`${panelId}/${variable}`, value);
  }

  hasClass(panelId: string, className: string) {
    return this.classes.get(`${panelId}/${className}`);
  }

  selected(panelId: string, group: string) {
    return this.selections.get(`${panelId}/${group}`);
  }

  value(panelId: string, variable: string) {
    return this.labels.get(`${panelId}/${variable}`);
  }
}

test("speed HUD anchors recent ticks at the right and preserves shot markers across sample gaps", () => {
  const view = new RecordingView();
  const trace: SpeedTrace = {
    startTick: 142,
    endTick: 149,
    threshold: 76.5,
    samples: [
      { tick: 144, speed: 250 },
      { tick: 145, speed: 125 },
      { tick: 147, speed: 50 },
      { tick: 149, speed: 0 },
    ],
    counterTicks: [146, 149],
    shots: [
      { tick: 145, speed: 65, hit: false },
      { tick: 148, speed: 20, hit: true },
      { tick: 148, speed: 200, hit: false },
    ],
  };
  renderSpeedOverlay(view, trace);

  assert.equal(view.value("SpeedGraphScale", "speed_graph_scale"), "250 u/s");
  assert.equal(view.selected("SpeedStopLine", "y"), "hud-speed-y-23");
  assert.equal(view.selected("SpeedLimitLine", "y"), "hud-speed-y-17");
  assert.equal(view.hasClass("SpeedLimitLine", "is-hidden"), false);

  assert.equal(view.hasClass("SpeedSegment122", "is-hidden"), false);
  assert.equal(view.selected("SpeedSegment122", "y"), "hud-speed-y-0");
  assert.equal(view.selected("SpeedSegment122", "slope"), "hud-speed-slope-36");
  for (const index of [121, 123, 124, 125, 126]) {
    assert.equal(view.hasClass(`SpeedSegment${index}`, "is-hidden"), true);
  }
  assert.equal(view.hasClass("SpeedPoint125", "is-hidden"), false);
  assert.equal(view.selected("SpeedPoint125", "y"), "hud-speed-y-19");
  assert.equal(view.hasClass("SpeedPoint127", "is-hidden"), false);
  assert.equal(view.selected("SpeedPoint127", "y"), "hud-speed-y-24");

  assert.equal(view.hasClass("SpeedCounter124", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedCounter127", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedShot123", "is-miss"), true);
  assert.equal(view.selected("SpeedShot123", "y"), "hud-speed-y-18");
  assert.equal(view.hasClass("SpeedShot126", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedShot126", "is-hit"), true);
  assert.equal(view.hasClass("SpeedShot126", "is-miss"), false);
  assert.equal(view.selected("SpeedShot126", "y"), "hud-speed-y-22");

  renderSpeedOverlay(view, { ...trace, threshold: null, samples: trace.samples.slice(-1) });
  assert.equal(view.hasClass("SpeedSegment122", "is-hidden"), true);
  assert.equal(view.hasClass("SpeedShot126", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedLimitLine", "is-hidden"), true);

  renderSpeedOverlay(view, null);
  assert.equal(view.hasClass("SpeedPoint127", "is-hidden"), true);
  assert.equal(view.hasClass("SpeedCounter127", "is-hidden"), true);
  assert.equal(view.hasClass("SpeedShot126", "is-hidden"), true);
});

test("speed HUD spans 128 ticks and clips samples and markers outside that range", () => {
  const view = new RecordingView();
  renderSpeedOverlay(view, {
    startTick: 20,
    endTick: 149,
    threshold: null,
    samples: [
      { tick: 21, speed: 15 },
      { tick: 22, speed: 0 },
      { tick: 23, speed: 250 },
      { tick: 148, speed: 250 },
      { tick: 149, speed: 0 },
      { tick: 150, speed: 250 },
    ],
    counterTicks: [21, 22, 149, 150],
    shots: [
      { tick: 21, speed: 15, hit: false },
      { tick: 22, speed: 0, hit: true },
      { tick: 149, speed: 0, hit: false },
      { tick: 150, speed: 250, hit: true },
    ],
  });

  assert.equal(view.selected("SpeedSegment0", "y"), "hud-speed-y-24");
  assert.equal(view.selected("SpeedSegment0", "slope"), "hud-speed-slope-0");
  assert.equal(view.selected("SpeedSegment126", "y"), "hud-speed-y-0");
  assert.equal(view.selected("SpeedSegment126", "slope"), "hud-speed-slope-48");
  assert.equal(view.hasClass("SpeedSegment127", "is-hidden"), undefined);
  assert.equal(view.hasClass("SpeedCounter0", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedCounter127", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedCounter128", "is-hidden"), undefined);
  assert.equal(view.hasClass("SpeedShot0", "is-hit"), true);
  assert.equal(view.hasClass("SpeedShot127", "is-miss"), true);
  assert.equal(view.hasClass("SpeedShot128", "is-hidden"), undefined);
});

test("histogram HUD uses the latest window, with signed bins and overflow normalized to the peak count", () => {
  const view = new RecordingView();
  const attempts = [-7, 7, -15, -8, -1, 0, 0, 0, 2, 2, 8, 0, -8, 3, 3, 3, 3];
  renderHistogramOverlay(view, attempts, 15);

  assert.equal(view.value("HistogramGraphTotal", "histogram_graph_total"), "15/15");
  assert.equal(view.value("HistogramGraphScale", "histogram_graph_scale"), "4");
  const counts = [3, 0, 0, 0, 0, 0, 0, 1, 4, 0, 2, 4, 0, 0, 0, 0, 1];
  for (const [index, count] of counts.entries()) {
    assert.equal(view.value(`HistogramCount${index}`, "bin_count"), count === 0 ? "" : String(count));
    assert.equal(view.selected(`HistogramBar${index}`, "height"), `hud-hist-height-${count * 5}`);
  }

  renderHistogramOverlay(view, [], 30);
  assert.equal(view.value("HistogramGraphTotal", "histogram_graph_total"), "0/30");
  assert.equal(view.value("HistogramGraphScale", "histogram_graph_scale"), "1");
  assert.equal(view.value("HistogramCount8", "bin_count"), "");
  assert.equal(view.selected("HistogramBar8", "height"), "hud-hist-height-0");
});
