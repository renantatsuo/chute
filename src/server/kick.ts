import { fetchKickChannel, fetchLiveChannels, liveUrl, toChannel, type Fetcher } from "../shared/kick";
import type { ChannelError, ChannelResult, LiveResult } from "../shared/types";

// Kick sits behind Cloudflare; a browser-like UA keeps requests from being challenged.
const INIT: RequestInit = {
  headers: {
    Accept: "application/json",
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  },
};

export type PlaylistResult = { ok: true; playlist: string } | { ok: false; error: ChannelError };

export const fetchChannel = async (handle: string, fetcher: Fetcher = fetch): Promise<ChannelResult> => {
  const result = await fetchKickChannel(handle, fetcher, INIT);
  return result.ok ? { ok: true, channel: toChannel(result.raw) } : result;
};

export const fetchLive = (language: string | null, fetcher: Fetcher = fetch): Promise<LiveResult> =>
  fetchLiveChannels(language, fetcher, INIT);

/**
 * Some channels' master playlists are served without CORS headers, so we proxy just the master.
 * Variant playlists and segments it references are absolute URLs that do send CORS headers.
 */
export const fetchMasterPlaylist = async (handle: string, fetcher: Fetcher = fetch): Promise<PlaylistResult> => {
  const result = await fetchKickChannel(handle, fetcher, INIT);
  if (!result.ok) return result;

  const url = liveUrl(result.raw);
  if (!url) return { ok: false, error: "not_found" };

  const res = await fetcher(url).catch(() => null);
  const playlist = res?.ok ? await res.text().catch(() => null) : null;
  return playlist?.startsWith("#EXTM3U") ? { ok: true, playlist } : { ok: false, error: "upstream_error" };
};
