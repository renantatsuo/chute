import Hls from "hls.js";

export type Player = {
  /** Starts playing `src`; false when this device can't play HLS at all. */
  play: (src: string) => boolean;
  stop: () => void;
  togglePause: () => void;
};

/**
 * Prefers hls.js wherever MSE exists (Tizen 2.4+, Chrome): it's the path verified against Kick's IVS
 * streams. Some players that claim native HLS (e.g. recent desktop Chrome) fail on them with
 * MEDIA_ERR_SRC_NOT_SUPPORTED. Native HLS is the fallback (Safari/iOS without MSE).
 * `onFatal` fires once per failed/ended playback.
 */
export const createPlayer = (video: HTMLVideoElement, onFatal: () => void): Player => {
  let mode: "native" | "hls" | null = null;
  let hls: Hls | null = null;

  const stop = (): void => {
    mode = null;
    hls?.destroy();
    hls = null;
    video.removeAttribute("src");
    video.load();
  };

  const fail = (): void => {
    stop();
    onFatal();
  };

  // Native playback reports problems on the element; a live stream "ends" when the broadcast stops.
  const onNativeFailure = (): void => {
    if (mode === "native") fail();
  };
  video.addEventListener("error", onNativeFailure);
  video.addEventListener("ended", onNativeFailure);

  const play = (src: string): boolean => {
    stop();
    if (Hls.isSupported()) {
      mode = "hls";
      hls = new Hls({ lowLatencyMode: true, liveSyncDurationCount: 2 });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) fail();
      });
      hls.loadSource(src);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      mode = "native";
      video.src = src;
    } else {
      return false;
    }
    void video.play().catch(() => undefined);
    return true;
  };

  const togglePause = (): void => {
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };

  return { play, stop, togglePause };
};
