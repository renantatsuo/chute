import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { DEFAULT_PREFS, TARGET_LATENCY, type Prefs, type Rendition } from "./playback";

type Handler = (event: string, data: { fatal: boolean }) => void;

const LEVELS: Rendition[] = [
  { height: 480, frameRate: 30, bitrate: 1_400_000 },
  { height: 720, frameRate: 60, bitrate: 3_400_000 },
  { height: 1080, frameRate: 60, bitrate: 7_900_000 },
];

/** Stand-in for hls.js: records calls and lets tests emit events. */
class FakeHls {
  static supported = true;
  static instances: FakeHls[] = [];
  static Events = { ERROR: "hlsError", MANIFEST_PARSED: "manifestParsed", LEVEL_SWITCHED: "levelSwitched" };
  static isSupported = (): boolean => FakeHls.supported;

  source: string | null = null;
  media: HTMLVideoElement | null = null;
  destroyed = false;
  levels: Rendition[] = [];
  currentLevel = -1;
  manualLevel = -1;
  loadLevel = -1;
  latency = 0;
  liveSyncPosition: number | null = null;
  targetLatency: number | null;
  config: { lowLatencyMode: boolean };
  private handlers = new Map<string, Handler>();

  constructor(readonly options: { lowLatencyMode: boolean; liveSyncDuration: number; maxLiveSyncPlaybackRate: number }) {
    this.config = { lowLatencyMode: options.lowLatencyMode };
    this.targetLatency = options.liveSyncDuration;
    FakeHls.instances.push(this);
  }
  on(event: string, handler: Handler): void {
    this.handlers.set(event, handler);
  }
  set nextLevel(index: number) {
    this.manualLevel = index;
  }
  loadSource(src: string): void {
    this.source = src;
  }
  attachMedia(video: HTMLVideoElement): void {
    this.media = video;
  }
  destroy(): void {
    this.destroyed = true;
  }
  emit(event: string, fatal = false): void {
    this.handlers.get(event)?.(event, { fatal });
  }
  parseManifest(levels = LEVELS): void {
    this.levels = levels;
    this.emit(FakeHls.Events.MANIFEST_PARSED);
  }
}

mock.module("hls.js", () => ({ default: FakeHls }));
const { createPlayer } = await import("./player");

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const setup = ({ nativeHls = "", prefs }: { nativeHls?: "" | "maybe"; prefs?: Prefs } = {}) => {
  const video = document.createElement("video");
  let paused = true;
  let seekableEnd: number | null = null;
  const calls = { play: 0, pause: 0, fatal: 0, changes: 0, prefs: [] as Prefs[] };
  Object.defineProperty(video, "paused", { get: () => paused });
  Object.defineProperty(video, "seekable", {
    get: () => ({ length: seekableEnd === null ? 0 : 1, end: () => seekableEnd ?? 0 }),
  });
  const setSeekableEnd = (end: number | null): void => {
    seekableEnd = end;
  };
  video.canPlayType = () => nativeHls;
  video.load = () => undefined;
  video.play = () => {
    calls.play++;
    paused = false;
    video.dispatchEvent(new Event("play"));
    return Promise.reject(new Error("autoplay blocked")); // must be swallowed
  };
  video.pause = () => {
    calls.pause++;
    paused = true;
    video.dispatchEvent(new Event("pause"));
  };
  const player = createPlayer(video, {
    onFatal: () => calls.fatal++,
    onChange: () => calls.changes++,
    onPrefs: (p) => calls.prefs.push(p),
    prefs,
  });
  return { video, player, calls, setSeekableEnd };
};

const lastHls = (): FakeHls => {
  const hls = FakeHls.instances[FakeHls.instances.length - 1];
  if (!hls) throw new Error("no hls instance");
  return hls;
};

beforeEach(() => {
  FakeHls.supported = true;
  FakeHls.instances = [];
});

describe("with MSE (hls.js)", () => {
  test("loads the source into hls.js and starts playback", () => {
    const { video, player, calls } = setup({ nativeHls: "maybe" });
    expect(player.play("https://x/master.m3u8")).toBe(true);
    const hls = lastHls();
    expect(hls.source).toBe("https://x/master.m3u8");
    expect(hls.media).toBe(video);
    expect(video.getAttribute("src")).toBeNull(); // hls.js preferred even when native HLS is claimed
    expect(calls.play).toBe(1);
  });

  test("a fatal error tears down and reports once; non-fatal errors are ignored", () => {
    const { player, calls } = setup();
    player.play("https://x/a.m3u8");
    const hls = lastHls();
    hls.emit(FakeHls.Events.ERROR, false);
    expect(calls.fatal).toBe(0);
    hls.emit(FakeHls.Events.ERROR, true);
    expect(calls.fatal).toBe(1);
    expect(hls.destroyed).toBe(true);
    expect(player.state().engine).toBe("idle");
  });

  test("playing again or stopping destroys the previous instance", () => {
    const { player } = setup();
    player.play("https://x/a.m3u8");
    player.play("https://x/b.m3u8");
    expect(FakeHls.instances.map((h) => h.destroyed)).toEqual([true, false]);
    player.stop();
    expect(lastHls().destroyed).toBe(true);
  });

  test("element errors don't count while hls.js owns playback", () => {
    const { video, player, calls } = setup();
    player.play("https://x/a.m3u8");
    video.dispatchEvent(new Event("error"));
    expect(calls.fatal).toBe(0);
  });

  test("reports renditions, the selection and latency", () => {
    const { player } = setup();
    player.play("https://x/a.m3u8");
    const hls = lastHls();
    expect(player.state()).toMatchObject({ engine: "hls", qualities: [], current: null, latency: null, behind: false });

    hls.parseManifest();
    hls.currentLevel = 1;
    hls.latency = 4.2;
    expect(player.state()).toEqual({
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
      latency: 4.2,
      behind: false,
    });
    hls.latency = TARGET_LATENCY.low + 3.5;
    expect(player.state()).toMatchObject({ behind: true });
  });

  test("notifies on manifest, level switches and play/pause", () => {
    const { video, player, calls } = setup();
    player.play("https://x/a.m3u8");
    const before = calls.changes;
    lastHls().parseManifest();
    lastHls().emit(FakeHls.Events.LEVEL_SWITCHED);
    video.pause();
    expect(calls.changes - before).toBe(3);
  });
});

describe("low latency", () => {
  test("configures hls.js from the saved preference", () => {
    setup().player.play("https://x/a.m3u8");
    expect(lastHls().options).toEqual({ lowLatencyMode: true, liveSyncDuration: TARGET_LATENCY.low, maxLiveSyncPlaybackRate: 1.5 });

    setup({ prefs: { lowLatency: false, quality: "auto" } }).player.play("https://x/a.m3u8");
    expect(lastHls().options).toMatchObject({ lowLatencyMode: false, liveSyncDuration: TARGET_LATENCY.standard });
  });

  test("switches at runtime: retargets, seeks to the new sync point and saves", () => {
    const { video, player, calls } = setup();
    player.play("https://x/a.m3u8");
    const hls = lastHls();
    hls.liveSyncPosition = 88;
    player.setLowLatency(false);
    expect(hls.config.lowLatencyMode).toBe(false);
    expect(hls.targetLatency).toBe(TARGET_LATENCY.standard);
    expect(video.currentTime).toBe(88);
    expect(player.state()).toMatchObject({ lowLatency: false });
    expect(calls.prefs).toEqual([{ lowLatency: false, quality: "auto" }]);
    expect(FakeHls.instances).toHaveLength(1); // no reload

    player.setLowLatency(true);
    expect(hls.config.lowLatencyMode).toBe(true);
    expect(hls.targetLatency).toBe(TARGET_LATENCY.low);
  });

  test("turning it off ends a catch-up in progress", () => {
    const { video, player } = setup();
    player.play("https://x/a.m3u8");
    video.playbackRate = 1.5; // hls.js catching up
    player.setLowLatency(true);
    expect(video.playbackRate).toBe(1.5); // still hls.js's to manage
    player.setLowLatency(false);
    expect(video.playbackRate).toBe(1);
  });

  test("can be set before anything plays", () => {
    const { player, calls } = setup();
    player.setLowLatency(false);
    expect(calls.prefs).toEqual([{ lowLatency: false, quality: "auto" }]);
    player.play("https://x/a.m3u8");
    expect(lastHls().options.lowLatencyMode).toBe(false);
  });
});

describe("quality", () => {
  test("applies the saved preference once the manifest is parsed", () => {
    setup({ prefs: { lowLatency: true, quality: 720 } }).player.play("https://x/a.m3u8");
    lastHls().parseManifest();
    expect(lastHls().loadLevel).toBe(1);

    setup().player.play("https://x/a.m3u8");
    lastHls().parseManifest();
    expect(lastHls().loadLevel).toBe(-1); // auto: left to ABR
  });

  test("setQuality switches level and remembers the height", () => {
    const { player, calls } = setup();
    player.play("https://x/a.m3u8");
    lastHls().parseManifest();
    player.setQuality(2);
    expect(player.state()).toMatchObject({ selected: 2 });
    player.setQuality(-1);
    expect(player.state()).toMatchObject({ selected: -1 });
    expect(calls.prefs).toEqual([
      { ...DEFAULT_PREFS, quality: 1080 },
      { ...DEFAULT_PREFS, quality: "auto" },
    ]);
  });

  test("setQuality is a no-op without hls.js", () => {
    const { player, calls } = setup();
    player.setQuality(1);
    expect(calls.prefs).toEqual([]);
  });
});

describe("pause and live edge", () => {
  test("togglePause alternates play and pause", () => {
    const { player, calls } = setup();
    player.togglePause();
    expect(calls.play).toBe(1);
    player.togglePause();
    expect(calls.pause).toBe(1);
  });

  test("resuming far behind the sync point jumps to it; a short pause doesn't", () => {
    const { video, player } = setup();
    player.play("https://x/a.m3u8");
    const hls = lastHls();
    hls.latency = 2.5; // stale while paused: must not drive the decision
    video.currentTime = 100;
    player.togglePause();
    hls.liveSyncPosition = 102;
    player.togglePause();
    expect(video.currentTime).toBe(100);

    player.togglePause();
    hls.liveSyncPosition = 120;
    player.togglePause();
    expect(video.currentTime).toBe(120);
  });

  test("hides the latency while paused", () => {
    const { video, player } = setup();
    player.play("https://x/a.m3u8");
    lastHls().latency = 30;
    expect(player.state()).toMatchObject({ latency: 30, behind: true });
    video.pause();
    expect(player.state()).toMatchObject({ latency: null, behind: false });
  });

  test("goLive does nothing until the sync position is known, or while idle", () => {
    const { video, player } = setup();
    video.currentTime = 5;
    player.goLive();
    player.play("https://x/a.m3u8");
    player.goLive();
    expect(video.currentTime).toBe(5);
  });
});

describe("without MSE", () => {
  test("uses native HLS and reports element errors and stream end", () => {
    FakeHls.supported = false;
    const { video, player, calls } = setup({ nativeHls: "maybe" });
    expect(player.play("https://x/a.m3u8")).toBe(true);
    expect(video.getAttribute("src")).toBe("https://x/a.m3u8");
    expect(FakeHls.instances).toHaveLength(0);
    expect(player.state()).toEqual({ engine: "native", paused: false });

    video.dispatchEvent(new Event("error"));
    expect(calls.fatal).toBe(1);
    expect(video.getAttribute("src")).toBeNull();

    player.play("https://x/a.m3u8");
    video.dispatchEvent(new Event("ended"));
    expect(calls.fatal).toBe(2);
  });

  test("goLive seeks to the end of the seekable range", () => {
    FakeHls.supported = false;
    const { video, player, setSeekableEnd } = setup({ nativeHls: "maybe" });
    player.play("https://x/a.m3u8");
    video.currentTime = 3;
    player.goLive();
    expect(video.currentTime).toBe(3); // nothing seekable yet
    setSeekableEnd(42);
    player.goLive();
    expect(video.currentTime).toBe(42);
  });

  test("ignores element events after stop", () => {
    FakeHls.supported = false;
    const { video, player, calls } = setup({ nativeHls: "maybe" });
    player.play("https://x/a.m3u8");
    player.stop();
    video.dispatchEvent(new Event("error"));
    expect(calls.fatal).toBe(0);
  });

  test("returns false when HLS can't be played at all", () => {
    FakeHls.supported = false;
    const { player, calls } = setup();
    expect(player.play("https://x/a.m3u8")).toBe(false);
    expect(calls.play).toBe(0);
  });
});

test("works without optional callbacks", () => {
  const video = document.createElement("video");
  video.load = () => undefined;
  video.play = () => Promise.resolve();
  const player = createPlayer(video, { onFatal: () => undefined });
  player.play("https://x/a.m3u8");
  lastHls().parseManifest();
  player.setQuality(0);
  player.setLowLatency(false);
  expect(player.state()).toMatchObject({ engine: "hls", lowLatency: false, selected: 0 });
});
