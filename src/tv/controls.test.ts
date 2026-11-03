import { describe, expect, test } from "bun:test";
import type { PlayerState } from "../shared/player";
import { controlItems, moveControlFocus, nextQuality, qualityLabel, resolveFocus } from "./controls";

const HLS: Extract<PlayerState, { engine: "hls" }> = {
  engine: "hls",
  paused: false,
  lowLatency: true,
  qualities: [
    { index: 2, label: "1080p60" },
    { index: 1, label: "720p60" },
    { index: 0, label: "480p" },
  ],
  selected: -1,
  current: "720p60",
  latency: 3.25,
  behind: false,
};

const labels = (state: PlayerState): string[] => controlItems(state).map((i) => i.label);

describe("controlItems", () => {
  test("hls.js: play, live, quality, low latency", () => {
    expect(controlItems(HLS).map((i) => i.id)).toEqual(["playPause", "live", "quality", "lowLatency"]);
    expect(labels(HLS)).toEqual(["Pause", "LIVE · 3.3s", "Quality: Auto (720p60)", "Low latency: On"]);
    expect(labels({ ...HLS, paused: true, lowLatency: false, latency: 25, behind: true, selected: 2 })).toEqual([
      "Play",
      "Go live (25.0s behind)",
      "Quality: 1080p60",
      "Low latency: Off",
    ]);
    expect(labels({ ...HLS, latency: null })[1]).toBe("LIVE");
  });

  test("native playback can only pause and seek to live", () => {
    expect(labels({ engine: "native", paused: true })).toEqual(["Play", "Go live"]);
  });

  test("nothing while idle", () => expect(controlItems({ engine: "idle", paused: true }, true)).toEqual([]));

  test("a chat toggle last, only when the channel has chat", () => {
    expect(controlItems(HLS, null).map((i) => i.id)).not.toContain("chat");
    expect(controlItems(HLS, false).at(-1)).toEqual({ id: "chat", label: "Chat: Off" });
    expect(controlItems({ engine: "native", paused: false }, true).map((i) => i.label)).toEqual([
      "Pause",
      "Go live",
      "Chat: On",
    ]);
  });
});

test("qualityLabel", () => {
  expect(qualityLabel({ ...HLS, current: null })).toBe("Auto");
  expect(qualityLabel({ ...HLS, selected: 0 })).toBe("480p");
  expect(qualityLabel({ ...HLS, selected: 9 })).toBe("Auto"); // stale index after a stream change
});

describe("focus", () => {
  const items = controlItems(HLS);
  const native = controlItems({ engine: "native", paused: false });

  test("resolveFocus keeps a visible control, else the first", () => {
    expect(resolveFocus(items, "quality")).toBe("quality");
    expect(resolveFocus(native, "quality")).toBe("playPause");
    expect(resolveFocus([], "quality")).toBe("quality");
  });

  test("moveControlFocus steps and stops at the ends", () => {
    expect(moveControlFocus(items, "playPause", 1)).toBe("live");
    expect(moveControlFocus(items, "live", -1)).toBe("playPause");
    expect(moveControlFocus(items, "playPause", -1)).toBe("playPause");
    expect(moveControlFocus(items, "lowLatency", 1)).toBe("lowLatency");
    expect(moveControlFocus(native, "lowLatency", 1)).toBe("live");
    expect(moveControlFocus([], "live", 1)).toBe("live");
  });
});

test("nextQuality cycles auto → best → … → lowest → auto", () => {
  const order: number[] = [];
  let state = HLS;
  for (let i = 0; i < 4; i++) {
    const next = nextQuality(state);
    order.push(next);
    state = { ...state, selected: next };
  }
  expect(order).toEqual([2, 1, 0, -1]);
  expect(nextQuality({ ...HLS, qualities: [] })).toBe(-1);
});
