import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Player, PlayerState } from "../shared/player";
import { $, bindControls, findControls, renderControls, type Controls } from "./controls";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const markup = await Bun.file(new URL("./index.html", import.meta.url)).text();
const body = markup.slice(markup.indexOf("<body>") + 6, markup.indexOf("<script"));

const HLS: Extract<PlayerState, { engine: "hls" }> = {
  engine: "hls",
  paused: false,
  lowLatency: true,
  qualities: [
    { index: 1, label: "1080p60" },
    { index: 0, label: "720p60" },
  ],
  selected: -1,
  current: "720p60",
  latency: 3.24,
  behind: false,
};

const fakePlayer = (initial: PlayerState = HLS) => {
  const calls: string[] = [];
  let current = initial;
  const player: Player = {
    play: () => true,
    stop: () => undefined,
    togglePause: () => void calls.push("togglePause"),
    goLive: () => void calls.push("goLive"),
    setLowLatency: (on) => void calls.push(`lowLatency:${on}`),
    setQuality: (index) => void calls.push(`quality:${index}`),
    state: () => current,
  };
  const set = (next: PlayerState): void => {
    current = next;
  };
  return { player, calls, set };
};

let c: Controls;
beforeEach(() => {
  document.body.innerHTML = body;
  c = findControls();
});

const options = (): string[][] => Array.from(c.quality.options, (o) => [o.value, o.text]);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const key = (k: string, init: KeyboardEventInit = {}, target: EventTarget = document.body): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

test("$ throws for a missing element", () => expect(() => $("nope")).toThrow("missing #nope"));

describe("renderControls", () => {
  test("hides the bar while idle", () => {
    renderControls(c, { engine: "idle", paused: true });
    expect(c.bar.hidden).toBe(true);
    renderControls(c, HLS);
    expect(c.bar.hidden).toBe(false);
  });

  test("reflects play state", () => {
    renderControls(c, { ...HLS, paused: true });
    expect(c.stage.classList.contains("paused")).toBe(true);
    expect(c.play.getAttribute("aria-label")).toBe("Play");
    renderControls(c, HLS);
    expect(c.stage.classList.contains("paused")).toBe(false);
    expect(c.play.getAttribute("aria-label")).toBe("Pause");
  });

  test("shows latency, low-latency mode and the rendition auto resolved to", () => {
    renderControls(c, HLS);
    expect(c.latency.textContent).toBe(" · 3.2s");
    expect(c.lowLatency.checked).toBe(true);
    expect(c.stage.classList.contains("tunable")).toBe(true);
    expect(options()).toEqual([
      ["-1", "Auto (720p60)"],
      ["1", "1080p60"],
      ["0", "720p60"],
    ]);
    expect(c.quality.value).toBe("-1");
  });

  test("marks drifting behind live", () => {
    renderControls(c, { ...HLS, behind: true });
    expect(c.live.classList.contains("behind")).toBe(true);
    expect(c.live.title).toContain("catch up");
    renderControls(c, HLS);
    expect(c.live.classList.contains("behind")).toBe(false);
  });

  test("keeps the same option nodes when only labels or the selection change", () => {
    renderControls(c, { ...HLS, current: null });
    const first = c.quality.options[0];
    expect(first?.text).toBe("Auto");
    renderControls(c, { ...HLS, selected: 1 });
    expect(c.quality.options[0]).toBe(first);
    expect(first?.text).toBe("Auto");
    expect(c.quality.value).toBe("1");
    renderControls(c, { ...HLS, qualities: [{ index: 0, label: "480p" }] });
    expect(options()).toEqual([
      ["-1", "Auto (720p60)"],
      ["0", "480p"],
    ]);
  });

  test("native HLS hides what it can't tune", () => {
    renderControls(c, HLS);
    renderControls(c, { engine: "native", paused: false });
    expect(c.stage.classList.contains("tunable")).toBe(false);
    expect(c.latency.textContent).toBe("");
    expect(c.lowLatency.checked).toBe(false);
  });

  test("no latency yet → no readout", () => {
    renderControls(c, { ...HLS, latency: null });
    expect(c.latency.textContent).toBe("");
  });
});

describe("bindControls", () => {
  test("buttons and inputs drive the player", () => {
    const { player, calls } = fakePlayer();
    bindControls(c, player);
    c.play.click();
    c.video.click();
    c.live.click();
    c.lowLatency.checked = false;
    c.lowLatency.dispatchEvent(new Event("change"));
    c.quality.value = "1";
    c.quality.dispatchEvent(new Event("change"));
    expect(calls).toEqual(["togglePause", "togglePause", "goLive", "lowLatency:false", "quality:1"]);
  });

  test("renders the initial state and refreshes on a timer", async () => {
    const { player, set } = fakePlayer();
    bindControls(c, player, { tickMs: 5, idleMs: 1_000 });
    expect(c.latency.textContent).toBe(" · 3.2s");
    set({ ...HLS, latency: 9.8 });
    await wait(20);
    expect(c.latency.textContent).toBe(" · 9.8s");
  });

  test("mute and volume", () => {
    bindControls(c, fakePlayer().player);
    expect(c.stage.classList.contains("muted")).toBe(true); // starts muted for autoplay
    c.video.volume = 0;
    c.mute.click();
    c.video.dispatchEvent(new Event("volumechange"));
    expect(c.video.muted).toBe(false);
    expect(c.video.volume).toBe(1); // unmuting at zero volume restores it
    expect(c.stage.classList.contains("muted")).toBe(false);
    expect(c.mute.getAttribute("aria-label")).toBe("Mute");

    c.volume.value = "0.4";
    c.volume.dispatchEvent(new Event("input"));
    c.video.dispatchEvent(new Event("volumechange"));
    expect(c.video.volume).toBe(0.4);
    expect(c.volume.value).toBe("0.4");

    c.volume.value = "0";
    c.volume.dispatchEvent(new Event("input"));
    c.video.dispatchEvent(new Event("volumechange"));
    expect(c.video.muted).toBe(true);
    expect(c.mute.getAttribute("aria-label")).toBe("Unmute");
  });

  test("fullscreen toggles the stage", () => {
    const calls: string[] = [];
    let fullscreen: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreen });
    document.exitFullscreen = () => {
      calls.push("exit");
      return Promise.resolve();
    };
    c.stage.requestFullscreen = () => {
      calls.push("request");
      return Promise.reject(new Error("denied")); // must be swallowed
    };
    bindControls(c, fakePlayer().player);
    c.fullscreen.click();
    fullscreen = c.stage;
    c.video.dispatchEvent(new Event("dblclick"));
    expect(calls).toEqual(["request", "exit"]);
  });

  test("fullscreen is skipped where the stage can't go full screen", () => {
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
    Object.defineProperty(c.stage, "requestFullscreen", { value: undefined });
    bindControls(c, fakePlayer().player);
    expect(() => c.fullscreen.click()).not.toThrow();
  });

  test("keyboard shortcuts", () => {
    const { player, calls } = fakePlayer();
    c.stage.requestFullscreen = () => {
      calls.push("fullscreen");
      return Promise.resolve();
    };
    bindControls(c, player);
    expect(key(" ").defaultPrevented).toBe(true);
    key("K");
    key("m");
    key("f");
    expect(calls).toEqual(["togglePause", "togglePause", "fullscreen"]);
    expect(c.video.muted).toBe(false);
  });

  test("shortcuts stay out of the way", () => {
    const { player, calls, set } = fakePlayer();
    bindControls(c, player);
    key("x");
    key("k", { ctrlKey: true });
    key("k", {}, $("handle")); // typing in search
    key(" ", {}, c.play); // the button handles its own Space
    set({ engine: "idle", paused: true });
    renderControls(c, player.state());
    key("k");
    expect(calls).toEqual([]);
  });

  test("the bar idles after pointer inactivity", async () => {
    bindControls(c, fakePlayer().player, { tickMs: 1_000, idleMs: 10 });
    c.stage.dispatchEvent(new Event("pointermove"));
    expect(c.stage.classList.contains("idle")).toBe(false);
    await wait(30);
    expect(c.stage.classList.contains("idle")).toBe(true);
    c.stage.dispatchEvent(new Event("focusin"));
    expect(c.stage.classList.contains("idle")).toBe(false);
    c.stage.dispatchEvent(new Event("pointerleave"));
    expect(c.stage.classList.contains("idle")).toBe(true);
  });
});
