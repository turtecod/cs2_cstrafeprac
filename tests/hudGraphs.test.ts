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
  assert.equal(view.selected("SpeedStopLine", "y"), "hud-speed-y-68");
  assert.equal(view.selected("SpeedLimitLine", "y"), "hud-speed-y-50");
  assert.equal(view.hasClass("SpeedLimitLine", "is-hidden"), false);

  assert.equal(view.hasClass("SpeedSegment122", "is-hidden"), false);
  assert.equal(view.selected("SpeedSegment122", "y"), "hud-speed-y-0");
  assert.equal(view.selected("SpeedSegment122", "slope"), "hud-speed-slope-108");
  for (const index of [121, 123, 124, 125, 126]) {
    assert.equal(view.hasClass(`SpeedSegment${index}`, "is-hidden"), true);
  }
  assert.equal(view.hasClass("SpeedPoint125", "is-hidden"), false);
  assert.equal(view.selected("SpeedPoint125", "y"), "hud-speed-y-58");
  assert.equal(view.hasClass("SpeedPoint127", "is-hidden"), false);
  assert.equal(view.selected("SpeedPoint127", "y"), "hud-speed-y-72");

  assert.equal(view.hasClass("SpeedCounter124", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedCounter127", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedShot123", "is-miss"), true);
  assert.equal(view.selected("SpeedShot123", "y"), "hud-speed-y-53");
  assert.equal(view.hasClass("SpeedShot126", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedShot126", "is-hit"), true);
  assert.equal(view.hasClass("SpeedShot126", "is-miss"), false);
  assert.equal(view.selected("SpeedShot126", "y"), "hud-speed-y-66");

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

  assert.equal(view.selected("SpeedSegment0", "y"), "hud-speed-y-72");
  assert.equal(view.selected("SpeedSegment0", "slope"), "hud-speed-slope-0");
  assert.equal(view.selected("SpeedSegment126", "y"), "hud-speed-y-0");
  assert.equal(view.selected("SpeedSegment126", "slope"), "hud-speed-slope-144");
  assert.equal(view.hasClass("SpeedSegment127", "is-hidden"), undefined);
  assert.equal(view.hasClass("SpeedCounter0", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedCounter127", "is-hidden"), false);
  assert.equal(view.hasClass("SpeedCounter128", "is-hidden"), undefined);
  assert.equal(view.hasClass("SpeedShot0", "is-hit"), true);
  assert.equal(view.hasClass("SpeedShot127", "is-miss"), true);
  assert.equal(view.hasClass("SpeedShot128", "is-hidden"), undefined);
});

test("speed HUD colors timing intervals without connecting gaps or keeping old colors", () => {
  const view = new RecordingView();
  const trace: SpeedTrace = {
    startTick: 20,
    endTick: 149,
    threshold: null,
    samples: [
      { tick: 22, speed: 125 }, { tick: 23, speed: 128 }, { tick: 24, speed: 130 }, { tick: 25, speed: 125 },
      { tick: 27, speed: 120 }, { tick: 29, speed: 100 }, { tick: 30, speed: 95 },
    ],
    timingSpans: [
      { kind: "underlap", startTick: 18, endTick: 24 },
      { kind: "overlap", startTick: 24, endTick: 28 },
    ],
    counterTicks: [],
    shots: [],
  };
  renderSpeedOverlay(view, trace);

  assert.equal(view.selected("SpeedSegment0", "y"), "hud-speed-y-36");
  assert.equal(view.selected("SpeedSegment0", "slope"), "hud-speed-slope-71");
  assert.equal(view.selected("SpeedSegment0", "timing"), "hud-speed-underlap");
  assert.equal(view.selected("SpeedSegment1", "timing"), "hud-speed-underlap");
  assert.equal(view.selected("SpeedSegment2", "timing"), "hud-speed-overlap");
  assert.equal(view.hasClass("SpeedSegment3", "is-hidden"), true);
  assert.equal(view.hasClass("SpeedSegment4", "is-hidden"), true);
  assert.equal(view.hasClass("SpeedSegment5", "is-hidden"), true);
  assert.equal(view.hasClass("SpeedPoint5", "is-hidden"), false);
  assert.equal(view.selected("SpeedPoint5", "timing"), "hud-speed-overlap");
  assert.equal(view.selected("SpeedSegment7", "timing"), "");

  renderSpeedOverlay(view, { ...trace, timingSpans: [] });
  assert.equal(view.selected("SpeedSegment0", "timing"), "");
  assert.equal(view.selected("SpeedSegment2", "timing"), "");
  assert.equal(view.selected("SpeedPoint5", "timing"), "");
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
