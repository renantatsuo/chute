import type { Channel, ChannelError, ChannelResult } from "../shared/types";

const KICK_API = "https://kick.com/api/v2/channels";

// Kick sits behind Cloudflare; a browser-like UA keeps requests from being challenged.
const HEADERS = {
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
};

/** Subset of Kick's v2 channel payload that we rely on. */
export type KickChannel = {
  slug: string;
  verified: boolean | null;
  playback_url: string | null;
  user: { username: string; profile_pic: string | null };
  livestream: {
    is_live: boolean;
    session_title: string;
    viewer_count: number;
    start_time: string;
    categories: { name: string }[];
  } | null;
};

type Failure = { ok: false; error: ChannelError };
type RawResult = { ok: true; raw: KickChannel } | Failure;
export type PlaylistResult = { ok: true; playlist: string } | Failure;

const HANDLE_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export const isValidHandle = (handle: string): boolean => HANDLE_RE.test(handle);

const liveUrl = (raw: KickChannel): string | null =>
  raw.livestream?.is_live && raw.playback_url ? raw.playback_url : null;

export const toChannel = (raw: KickChannel): Channel => {
  const { slug, verified, user, livestream: live } = raw;
  return {
    slug,
    username: user.username,
    avatarUrl: user.profile_pic,
    verified: Boolean(verified),
    stream:
      live && liveUrl(raw)
        ? {
            title: live.session_title,
            viewers: live.viewer_count,
            startedAt: live.start_time,
            category: live.categories[0]?.name ?? null,
          }
        : null,
  };
};

const fetchRaw = async (handle: string, fetcher: typeof fetch): Promise<RawResult> => {
  if (!isValidHandle(handle)) return { ok: false, error: "not_found" };

  const res = await fetcher(`${KICK_API}/${encodeURIComponent(handle)}`, { headers: HEADERS }).catch(
    () => null,
  );
  if (!res) return { ok: false, error: "upstream_error" };
  if (res.status === 404) return { ok: false, error: "not_found" };
  if (!res.ok) return { ok: false, error: "upstream_error" };

  const raw = (await res.json().catch(() => null)) as KickChannel | null;
  return raw?.user ? { ok: true, raw } : { ok: false, error: "upstream_error" };
};

export const fetchChannel = async (handle: string, fetcher: typeof fetch = fetch): Promise<ChannelResult> => {
  const result = await fetchRaw(handle, fetcher);
  return result.ok ? { ok: true, channel: toChannel(result.raw) } : result;
};

/**
 * Some channels' master playlists are served without CORS headers, so we proxy just the master.
 * Variant playlists and segments it references are absolute URLs that do send CORS headers.
 */
export const fetchMasterPlaylist = async (
  handle: string,
  fetcher: typeof fetch = fetch,
): Promise<PlaylistResult> => {
  const result = await fetchRaw(handle, fetcher);
  if (!result.ok) return result;

  const url = liveUrl(result.raw);
  if (!url) return { ok: false, error: "not_found" };

  const res = await fetcher(url).catch(() => null);
  const playlist = res?.ok ? await res.text().catch(() => null) : null;
  return playlist?.startsWith("#EXTM3U") ? { ok: true, playlist } : { ok: false, error: "upstream_error" };
};
