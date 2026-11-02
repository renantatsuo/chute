import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

type ErrorData = { fatal: boolean };

/** Stand-in for hls.js: records calls and lets tests emit errors. */
class FakeHls {
  static supported = true;
  static instances: FakeHls[] = [];
  static Events = { ERROR: "hlsError" };
  static isSupported = (): boolean => FakeHls.supported;

  source: string | null = null;
  media: HTMLVideoElement | null = null;
  destroyed = false;
  private onError: ((event: string, data: ErrorData) => void) | null = null;

  constructor() {
    FakeHls.instances.push(this);
  }
  on(_event: string, handler: (event: string, data: ErrorData) => void): void {
    this.onError = handler;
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
  emitError(fatal: boolean): void {
    this.onError?.(FakeHls.Events.ERROR, { fatal });
  }
}

mock.module("hls.js", () => ({ default: FakeHls }));
const { createPlayer } = await import("./player");

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const setup = (nativeHls: "" | "maybe" = "") => {
  const video = document.createElement("video");
  let paused = true;
  const calls = { play: 0, pause: 0, fatal: 0 };
  Object.defineProperty(video, "paused", { get: () => paused });
  video.canPlayType = () => nativeHls;
  video.load = () => undefined;
  video.play = () => {
    calls.play++;
    paused = false;
    return Promise.reject(new Error("autoplay blocked")); // must be swallowed
  };
  video.pause = () => {
    calls.pause++;
    paused = true;
  };
  const player = createPlayer(video, () => calls.fatal++);
  return { video, player, calls };
};

beforeEach(() => {
  FakeHls.supported = true;
  FakeHls.instances = [];
});

describe("with MSE (hls.js)", () => {
  test("loads the source into hls.js and starts playback", () => {
    const { video, player, calls } = setup("maybe");
    expect(player.play("https://x/master.m3u8")).toBe(true);
    const [hls] = FakeHls.instances;
    expect(hls?.source).toBe("https://x/master.m3u8");
    expect(hls?.media).toBe(video);
    expect(video.getAttribute("src")).toBeNull(); // hls.js preferred even when native HLS is claimed
    expect(calls.play).toBe(1);
  });

  test("a fatal error tears down and reports once; non-fatal errors are ignored", () => {
    const { player, calls } = setup();
    player.play("https://x/a.m3u8");
    const hls = FakeHls.instances[0];
    hls?.emitError(false);
    expect(calls.fatal).toBe(0);
    hls?.emitError(true);
    expect(calls.fatal).toBe(1);
    expect(hls?.destroyed).toBe(true);
  });

  test("playing again or stopping destroys the previous instance", () => {
    const { player } = setup();
    player.play("https://x/a.m3u8");
    player.play("https://x/b.m3u8");
    expect(FakeHls.instances.map((h) => h.destroyed)).toEqual([true, false]);
    player.stop();
    expect(FakeHls.instances[1]?.destroyed).toBe(true);
  });

  test("element errors don't count while hls.js owns playback", () => {
    const { video, player, calls } = setup();
    player.play("https://x/a.m3u8");
    video.dispatchEvent(new Event("error"));
    expect(calls.fatal).toBe(0);
  });
});

describe("without MSE", () => {
  test("uses native HLS and reports element errors and stream end", () => {
    FakeHls.supported = false;
    const { video, player, calls } = setup("maybe");
    expect(player.play("https://x/a.m3u8")).toBe(true);
    expect(video.getAttribute("src")).toBe("https://x/a.m3u8");
    expect(FakeHls.instances).toHaveLength(0);

    video.dispatchEvent(new Event("error"));
    expect(calls.fatal).toBe(1);
    expect(video.getAttribute("src")).toBeNull();

    player.play("https://x/a.m3u8");
    video.dispatchEvent(new Event("ended"));
    expect(calls.fatal).toBe(2);
  });

  test("ignores element events after stop", () => {
    FakeHls.supported = false;
    const { video, player, calls } = setup("maybe");
    player.play("https://x/a.m3u8");
    player.stop();
    video.dispatchEvent(new Event("error"));
    expect(calls.fatal).toBe(0);
  });

  test("returns false when HLS can't be played at all", () => {
    FakeHls.supported = false;
    const { player, calls } = setup("");
    expect(player.play("https://x/a.m3u8")).toBe(false);
    expect(calls.play).toBe(0);
  });
});

test("togglePause alternates play and pause", () => {
  const { player, calls } = setup();
  player.togglePause();
  expect(calls.play).toBe(1);
  player.togglePause();
  expect(calls.pause).toBe(1);
});
