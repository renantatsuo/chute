import { describe, expect, test } from "bun:test";
import {
  DEFAULT_PREFS,
  isBehindLive,
  parsePrefs,
  pickLevel,
  prefFor,
  prefsStore,
  qualityOptions,
  renditionLabel,
  shouldRejoin,
  type Rendition,
} from "./playback";

// hls.js orders levels by bitrate, lowest first; Kick's ladder.
const KICK: Rendition[] = [
  { height: 160, frameRate: 30, bitrate: 230_000 },
  { height: 360, frameRate: 30, bitrate: 630_000 },
  { height: 480, frameRate: 30, bitrate: 1_427_999 },
  { height: 720, frameRate: 60, bitrate: 3_422_999 },
  { height: 1080, frameRate: 60, bitrate: 7_935_908 },
];

describe("parsePrefs", () => {
  test.each([null, "", "not json", "42", "null", "[]"])("%p → defaults", (raw) => expect(parsePrefs(raw)).toEqual(DEFAULT_PREFS));

  test("reads valid values", () => {
    expect(parsePrefs('{"lowLatency":false,"quality":720}')).toEqual({ lowLatency: false, quality: 720 });
    expect(parsePrefs('{"lowLatency":true,"quality":"auto"}')).toEqual({ lowLatency: true, quality: "auto" });
  });

  test("replaces malformed fields individually", () => {
    expect(parsePrefs('{"lowLatency":"no","quality":720}')).toEqual({ lowLatency: true, quality: 720 });
    expect(parsePrefs('{"lowLatency":false,"quality":-1}')).toEqual({ lowLatency: false, quality: "auto" });
    expect(parsePrefs('{"lowLatency":false,"quality":7.5}')).toEqual({ lowLatency: false, quality: "auto" });
    expect(parsePrefs('{"lowLatency":false,"quality":"1080"}')).toEqual({ lowLatency: false, quality: "auto" });
  });
});

describe("renditionLabel", () => {
  test("matches Kick's naming", () => {
    expect(KICK.map(renditionLabel)).toEqual(["160p", "360p", "480p", "720p60", "1080p60"]);
  });

  test("rounds fractional frame rates", () => expect(renditionLabel({ height: 720, frameRate: 59.94, bitrate: 1 })).toBe("720p60"));

  test("falls back to bitrate without a resolution", () =>
    expect(renditionLabel({ height: 0, frameRate: 0, bitrate: 128_400 })).toBe("128 kbps"));
});

test("qualityOptions lists best first with original indexes", () => {
  expect(qualityOptions(KICK)).toEqual([
    { index: 4, label: "1080p60" },
    { index: 3, label: "720p60" },
    { index: 2, label: "480p" },
    { index: 1, label: "360p" },
    { index: 0, label: "160p" },
  ]);
  const sameHeight: Rendition[] = [
    { height: 720, frameRate: 30, bitrate: 2_000 },
    { height: 720, frameRate: 60, bitrate: 3_000 },
  ];
  expect(qualityOptions(sameHeight).map((o) => o.index)).toEqual([1, 0]);
});

describe("pickLevel", () => {
  test("auto or no levels → -1", () => {
    expect(pickLevel(KICK, "auto")).toBe(-1);
    expect(pickLevel([], 720)).toBe(-1);
  });

  test("exact height", () => expect(pickLevel(KICK, 720)).toBe(3));
  test("best rendition below the preference", () => expect(pickLevel(KICK, 900)).toBe(3));
  test("smallest rendition when all are taller", () => expect(pickLevel(KICK.slice(2), 144)).toBe(0));
});

test("prefFor remembers the chosen height, or auto", () => {
  expect(prefFor(KICK, 4)).toBe(1080);
  expect(prefFor(KICK, -1)).toBe("auto");
  expect(prefFor([{ height: 0, frameRate: 0, bitrate: 1 }], 0)).toBe("auto");
});

test("isBehindLive", () => {
  expect(isBehindLive(null, 3)).toBe(false);
  expect(isBehindLive(10, null)).toBe(false);
  expect(isBehindLive(6, 3)).toBe(false);
  expect(isBehindLive(6.1, 3)).toBe(true);
});

test("shouldRejoin", () => {
  expect(shouldRejoin(null, 10)).toBe(false);
  expect(shouldRejoin(13, 10)).toBe(false);
  expect(shouldRejoin(13.1, 10)).toBe(true);
});

describe("prefsStore", () => {
  test("round-trips through storage", () => {
    const data = new Map<string, string>();
    const store = prefsStore(() => ({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }));
    expect(store.load()).toEqual(DEFAULT_PREFS);
    store.save({ lowLatency: false, quality: 480 });
    expect(data.get("chute.player")).toBe('{"lowLatency":false,"quality":480}');
    expect(store.load()).toEqual({ lowLatency: false, quality: 480 });
  });

  test("survives storage that throws", () => {
    const store = prefsStore(() => {
      throw new Error("SecurityError");
    });
    expect(store.load()).toEqual(DEFAULT_PREFS);
    expect(() => store.save(DEFAULT_PREFS)).not.toThrow();
  });
});
