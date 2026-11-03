import Hls from "hls.js";
import {
  CATCH_UP_RATE,
  DEFAULT_PREFS,
  isBehindLive,
  pickLevel,
  shouldRejoin,
  prefFor,
  qualityOptions,
  renditionLabel,
  TARGET_LATENCY,
  type Prefs,
  type QualityOption,
} from "./playback";

/** What the controls can show. Only hls.js exposes renditions and latency; native HLS is a black box. */
export type PlayerState =
  | { engine: "idle"; paused: boolean }
  | { engine: "native"; paused: boolean }
  | {
      engine: "hls";
      paused: boolean;
      lowLatency: boolean;
      /** Selectable renditions, best first. */
      qualities: readonly QualityOption[];
      /** Chosen level index; -1 = auto. */
      selected: number;
      /** Rendition playing right now (what "auto" resolved to). */
      current: string | null;
      /** Seconds behind the live edge, once known; null while paused (hls.js stops updating it). */
      latency: number | null;
      /** Far enough behind the target that "go live" is worth offering. */
      behind: boolean;
    };

export type PlayerOptions = {
  /** Fires once per failed/ended playback; the player has already stopped. */
  onFatal: () => void;
  /** Play/pause, rendition and mode changes (latency changes continuously: poll `state()` for it). */
  onChange?: (state: PlayerState) => void;
  prefs?: Prefs;
  /** The viewer changed a preference; persist it. */
  onPrefs?: (prefs: Prefs) => void;
};

export type Player = {
  /** Starts playing `src`; false when this device can't play HLS at all. */
  play: (src: string) => boolean;
  stop: () => void;
  /** Resuming after drifting behind (e.g. a long pause) rejoins the live edge. */
  togglePause: () => void;
  goLive: () => void;
  setLowLatency: (on: boolean) => void;
  /** Level index from `state().qualities`, or -1 for auto. */
  setQuality: (index: number) => void;
  state: () => PlayerState;
};

const ignore = (): void => undefined;

const targetFor = (lowLatency: boolean): number => TARGET_LATENCY[lowLatency ? "low" : "standard"];

const hlsState = (hls: Hls, paused: boolean, lowLatency: boolean): PlayerState => {
  const latency = !paused && hls.latency > 0 ? hls.latency : null; // 0 until the first playlist loads
  const level = hls.levels[hls.currentLevel];
  return {
    engine: "hls",
    paused,
    lowLatency,
    qualities: qualityOptions(hls.levels),
    selected: hls.manualLevel,
    current: level ? renditionLabel(level) : null,
    latency,
    behind: isBehindLive(latency, hls.targetLatency),
  };
};

type HlsEvents = { onFatal: () => void; onChange: () => void };

const startHls = (video: HTMLVideoElement, src: string, prefs: Prefs, events: HlsEvents): Hls => {
  const hls = new Hls({
    lowLatencyMode: prefs.lowLatency,
    liveSyncDuration: targetFor(prefs.lowLatency),
    maxLiveSyncPlaybackRate: CATCH_UP_RATE,
  });
  hls.on(Hls.Events.ERROR, (_, data) => {
    if (data.fatal) events.onFatal();
  });
  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    const index = pickLevel(hls.levels, prefs.quality);
    if (index >= 0) hls.loadLevel = index; // before the first segment: no flush needed
    events.onChange();
  });
  hls.on(Hls.Events.LEVEL_SWITCHED, events.onChange);
  hls.loadSource(src);
  hls.attachMedia(video);
  return hls;
};

const seekToLive = (video: HTMLVideoElement, hls: Hls | null): void => {
  const { seekable } = video;
  const position = hls ? hls.liveSyncPosition : seekable.length > 0 ? seekable.end(seekable.length - 1) : null;
  if (position !== null) video.currentTime = position;
};

/**
 * Prefers hls.js wherever MSE exists (Tizen 2.4+, Chrome): it's the path verified against Kick's IVS
 * streams. Some players that claim native HLS (e.g. recent desktop Chrome) fail on them with
 * MEDIA_ERR_SRC_NOT_SUPPORTED. Native HLS is the fallback (Safari/iOS without MSE).
 *
 * Low latency is a runtime switch: hls.js reads `targetLatency` and `config.lowLatencyMode` (which
 * gates the catch-up playback rate) on every tick, so toggling only needs a seek, not a reload.
 */
export const createPlayer = (video: HTMLVideoElement, options: PlayerOptions): Player => {
  const { onFatal, onChange = ignore, onPrefs = ignore } = options;
  let prefs = options.prefs ?? DEFAULT_PREFS;
  let mode: "native" | "hls" | null = null;
  let hls: Hls | null = null;

  const state = (): PlayerState =>
    hls ? hlsState(hls, video.paused, prefs.lowLatency) : { engine: mode === "native" ? "native" : "idle", paused: video.paused };
  const emit = (): void => onChange(state());
  const save = (next: Prefs): void => {
    prefs = next;
    onPrefs(next);
  };

  const stop = (): void => {
    mode = null;
    hls?.destroy();
    hls = null;
    video.removeAttribute("src");
    video.load();
    emit();
  };
  const fail = (): void => {
    stop();
    onFatal();
  };

  // Native playback reports problems on the element; a live stream "ends" when the broadcast stops.
  const onNativeFailure = (): void => {
    if (mode === "native") fail();
  };
  for (const event of ["error", "ended"]) video.addEventListener(event, onNativeFailure);
  for (const event of ["play", "pause"]) video.addEventListener(event, emit);

  const play = (src: string): boolean => {
    stop();
    if (Hls.isSupported()) {
      mode = "hls";
      hls = startHls(video, src, prefs, { onFatal: fail, onChange: emit });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      mode = "native";
      video.src = src;
    } else return false;
    void video.play().catch(ignore);
    return true;
  };

  const goLive = (): void => {
    if (mode) seekToLive(video, hls);
  };

  const togglePause = (): void => {
    if (!video.paused) return video.pause();
    const sync = hls?.liveSyncPosition ?? null;
    if (sync !== null && shouldRejoin(sync, video.currentTime)) video.currentTime = sync;
    void video.play().catch(ignore);
  };

  const setLowLatency = (on: boolean): void => {
    save({ ...prefs, lowLatency: on });
    if (hls) {
      hls.config.lowLatencyMode = on;
      hls.targetLatency = targetFor(on);
      // hls.js stops managing the rate once lowLatencyMode is off, so end any catch-up ourselves.
      if (!on) video.playbackRate = 1;
      goLive(); // jump to the new target now instead of drifting there
    }
    emit();
  };

  const setQuality = (index: number): void => {
    if (!hls) return;
    save({ ...prefs, quality: prefFor(hls.levels, index) });
    hls.nextLevel = index; // switches at the next segment without stalling playback
    emit();
  };

  return { play, stop, togglePause, goLive, setLowLatency, setQuality, state };
};
