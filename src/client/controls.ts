import type { QualityOption } from "../shared/playback";
import type { Player, PlayerState } from "../shared/player";

export const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

export type Controls = {
  stage: HTMLElement;
  video: HTMLVideoElement;
  bar: HTMLElement;
  play: HTMLButtonElement;
  mute: HTMLButtonElement;
  volume: HTMLInputElement;
  live: HTMLButtonElement;
  latency: HTMLElement;
  lowLatency: HTMLInputElement;
  quality: HTMLSelectElement;
  fullscreen: HTMLButtonElement;
};

export const findControls = (): Controls => ({
  stage: $("stage"),
  video: $("player"),
  bar: $("controls"),
  play: $("c-play"),
  mute: $("c-mute"),
  volume: $("c-volume"),
  live: $("c-live"),
  latency: $("c-latency"),
  lowLatency: $("c-low-latency"),
  quality: $("c-quality"),
  fullscreen: $("c-fullscreen"),
});

const ignore = (): void => undefined;

/** Rebuilds the options only when the rendition list changes, so an open dropdown isn't disturbed. */
const syncQuality = (select: HTMLSelectElement, options: readonly QualityOption[], selected: number): void => {
  const key = options.map((o) => o.index).join(",");
  if (select.dataset.key !== key) {
    select.textContent = "";
    for (const o of options) {
      const option = document.createElement("option");
      option.value = String(o.index);
      option.text = o.label;
      select.add(option);
    }
    select.dataset.key = key;
  }
  options.forEach((o, i) => {
    const option = select.options[i];
    if (option && option.text !== o.label) option.text = o.label;
  });
  if (select.value !== String(selected)) select.value = String(selected);
};

export const renderControls = (c: Controls, state: PlayerState): void => {
  c.bar.hidden = state.engine === "idle";
  c.stage.classList.toggle("paused", state.paused);
  c.play.setAttribute("aria-label", state.paused ? "Play" : "Pause");

  const hls = state.engine === "hls" ? state : null;
  c.latency.textContent = hls?.latency ? ` · ${hls.latency.toFixed(1)}s` : "";
  c.live.classList.toggle("behind", hls?.behind ?? false);
  c.live.title = hls?.behind ? "Behind live: click to catch up" : "Jump to live";
  // Native HLS (Safari without MSE) picks renditions and latency itself.
  c.stage.classList.toggle("tunable", hls !== null);
  c.lowLatency.checked = hls?.lowLatency ?? false;
  if (!hls) return;
  const auto = hls.selected === -1 && hls.current ? `Auto (${hls.current})` : "Auto";
  syncQuality(c.quality, [{ index: -1, label: auto }, ...hls.qualities], hls.selected);
};

const renderVolume = ({ stage, video, mute, volume }: Controls): void => {
  const silent = video.muted || video.volume === 0;
  stage.classList.toggle("muted", silent);
  mute.setAttribute("aria-label", silent ? "Unmute" : "Mute");
  volume.value = silent ? "0" : String(video.volume);
};

const toggleMute = (video: HTMLVideoElement): void => {
  video.muted = !video.muted;
  if (!video.muted && video.volume === 0) video.volume = 1;
};

const setVolume = (video: HTMLVideoElement, value: number): void => {
  video.volume = value;
  video.muted = value === 0;
};

const toggleFullscreen = (stage: HTMLElement): void => {
  if (document.fullscreenElement) void document.exitFullscreen().catch(ignore);
  else if (typeof stage.requestFullscreen === "function") void stage.requestFullscreen().catch(ignore); // not on iPhone
};

/** Shows the bar while the pointer moves over the stage; CSS keeps it up while paused or focused. */
const trackActivity = (stage: HTMLElement, idleMs: number): void => {
  let timer = 0;
  const wake = (): void => {
    stage.classList.remove("idle");
    clearTimeout(timer);
    timer = window.setTimeout(() => stage.classList.add("idle"), idleMs);
  };
  for (const event of ["pointermove", "pointerdown", "focusin"]) stage.addEventListener(event, wake);
  stage.addEventListener("pointerleave", () => stage.classList.add("idle"));
};

const shortcuts = (c: Controls, player: Player): Record<string, () => void> => ({
  " ": player.togglePause,
  k: player.togglePause,
  m: () => toggleMute(c.video),
  f: () => toggleFullscreen(c.stage),
});

const bindKeys = (c: Controls, player: Player): void => {
  const keys = shortcuts(c, player);
  document.addEventListener("keydown", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (c.bar.hidden || e.altKey || e.ctrlKey || e.metaKey || target?.closest("input, select, textarea, button")) return;
    const run = keys[e.key.toLowerCase()];
    if (!run) return;
    e.preventDefault();
    run();
  });
};

export type ControlTimings = { tickMs: number; idleMs: number };

/** Wires the custom controls to `player`. Render player changes with `renderControls`. */
export const bindControls = (c: Controls, player: Player, timings: ControlTimings = { tickMs: 1_000, idleMs: 2_500 }): void => {
  c.play.addEventListener("click", () => player.togglePause());
  c.video.addEventListener("click", () => player.togglePause());
  c.video.addEventListener("dblclick", () => toggleFullscreen(c.stage));
  c.fullscreen.addEventListener("click", () => toggleFullscreen(c.stage));
  c.mute.addEventListener("click", () => toggleMute(c.video));
  c.volume.addEventListener("input", () => setVolume(c.video, Number(c.volume.value)));
  c.video.addEventListener("volumechange", () => renderVolume(c));
  c.live.addEventListener("click", () => player.goLive());
  c.lowLatency.addEventListener("change", () => player.setLowLatency(c.lowLatency.checked));
  c.quality.addEventListener("change", () => player.setQuality(Number(c.quality.value)));
  bindKeys(c, player);
  trackActivity(c.stage, timings.idleMs);
  renderVolume(c);
  renderControls(c, player.state());
  window.setInterval(() => renderControls(c, player.state()), timings.tickMs); // latency moves continuously
};
