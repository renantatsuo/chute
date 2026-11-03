/**
 * Pure playback rules shared by the web and TV players: latency targets, quality labels and the
 * viewer's saved preferences.
 *
 * Kick's IVS media playlists use 2s segments but advertise `#EXT-X-TARGETDURATION:6` and carry no
 * LL-HLS parts, so hls.js's `lowLatencyMode` alone changes nothing and segment-count settings
 * (`liveSyncDurationCount`) are 6s per step. Latency is therefore set in seconds.
 */

/** Seconds behind the live edge each mode aims for. */
export const TARGET_LATENCY = { low: 3, standard: 12 } as const;
/** Low-latency mode speeds playback up to this rate to catch up after a stall. */
export const CATCH_UP_RATE = 1.5;
/** How far past the target latency still counts as "live". */
const LIVE_SLACK = 3;

export type QualityPref = "auto" | number; // number = preferred height in pixels
export type Prefs = { lowLatency: boolean; quality: QualityPref };
export const DEFAULT_PREFS: Prefs = { lowLatency: true, quality: "auto" };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const toQuality = (value: unknown): QualityPref =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : "auto";

/** Reads saved preferences; anything missing or malformed falls back to the defaults. */
export const parsePrefs = (raw: string | null): Prefs => {
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    return DEFAULT_PREFS;
  }
  if (!isRecord(data)) return DEFAULT_PREFS;
  return {
    lowLatency: typeof data.lowLatency === "boolean" ? data.lowLatency : DEFAULT_PREFS.lowLatency,
    quality: toQuality(data.quality),
  };
};

/** The subset of an hls.js `Level` the rules need. */
export type Rendition = { height: number; frameRate: number; bitrate: number };
export type QualityOption = { index: number; label: string };

/** "1080p60", "720p60", "480p" — Kick's own naming (frame rate only when above 30). */
export const renditionLabel = ({ height, frameRate, bitrate }: Rendition): string =>
  height > 0 ? `${height}p${frameRate > 30 ? Math.round(frameRate) : ""}` : `${Math.round(bitrate / 1000)} kbps`;

const better = (a: Rendition, b: Rendition): number => b.height - a.height || b.bitrate - a.bitrate;

/** Renditions best first, keeping their index into the player's level list. */
export const qualityOptions = (levels: readonly Rendition[]): QualityOption[] =>
  levels
    .map((level, index) => ({ level, index }))
    .sort((a, b) => better(a.level, b.level))
    .map(({ level, index }) => ({ index, label: renditionLabel(level) }));

/**
 * Level index for a saved preference: -1 (auto), else the best rendition no taller than the preferred
 * height (so "1080" picks 720p on a 720p-only stream), else the smallest one.
 */
export const pickLevel = (levels: readonly Rendition[], pref: QualityPref): number => {
  if (pref === "auto" || levels.length === 0) return -1;
  const ranked = qualityOptions(levels);
  const fits = ranked.find(({ index }) => (levels[index]?.height ?? 0) <= pref);
  return (fits ?? ranked[ranked.length - 1])?.index ?? -1;
};

/** The preference to remember after choosing level `index` (-1 = auto). */
export const prefFor = (levels: readonly Rendition[], index: number): QualityPref => levels[index]?.height || "auto";

/** Whether playback has drifted far enough behind its target to offer (or force) a jump to live. */
export const isBehindLive = (latency: number | null, target: number | null): boolean =>
  latency !== null && target !== null && latency > target + LIVE_SLACK;

/**
 * Whether resuming should jump to `syncPosition` (hls.js's live sync point). hls.js only refreshes its
 * latency on `timeupdate`, so it's stale after a pause; the sync position is estimated from the
 * playlist's age and stays current.
 */
export const shouldRejoin = (syncPosition: number | null, currentTime: number): boolean =>
  syncPosition !== null && syncPosition - currentTime > LIVE_SLACK;

const PREFS_KEY = "chute.player";

export type PrefsStore = { load: () => Prefs; save: (prefs: Prefs) => void };

/** Preferences in localStorage; storage that's missing or throws (private mode, quota) is ignored. */
export const prefsStore = (storage: () => Pick<Storage, "getItem" | "setItem">): PrefsStore => ({
  load: () => {
    try {
      return parsePrefs(storage().getItem(PREFS_KEY));
    } catch {
      return DEFAULT_PREFS;
    }
  },
  save: (prefs) => {
    try {
      storage().setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // keep the in-memory preference
    }
  },
});
