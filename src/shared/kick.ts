import type { Channel, ChannelError, LiveChannel, LiveResult } from "./types";

/**
 * Kick API access shared by the server proxy and the TV app (which calls Kick directly).
 * Only the request headers differ: the server sends a browser UA to pass Cloudflare.
 */

const KICK_CHANNELS = "https://kick.com/api/v2/channels";
const KICK_LIVESTREAMS = "https://web.kick.com/api/v1/livestreams";
const LIVE_LIMIT = 24;

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** Subset of Kick's v2 channel payload that we rely on. */
export type KickChannel = {
  id: number;
  slug: string;
  verified: boolean | null;
  playback_url: string | null;
  user_id: number;
  chatroom: { id: number } | null;
  user: { username: string; profile_pic: string | null };
  livestream: {
    is_live: boolean;
    session_title: string;
    viewer_count: number;
    start_time: string;
    categories: { name: string }[];
  } | null;
};

/** Subset of an item from `web.kick.com/api/v1/livestreams`. */
export type KickLivestream = {
  title: string;
  viewer_count: number;
  start_time: string;
  thumbnail: { src: string } | null;
  channel: { slug: string; username: string; profile_pic: string | null };
  category: { name: string } | null;
};

export type RawChannelResult = { ok: true; raw: KickChannel } | { ok: false; error: ChannelError };

const HANDLE_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const LANGUAGE_RE = /^[a-z]{2}$/;

export const isValidHandle = (handle: string): boolean => HANDLE_RE.test(handle);

/** The signed HLS master URL, only while the channel is live. */
export const liveUrl = (raw: KickChannel): string | null =>
  raw.livestream?.is_live && raw.playback_url ? raw.playback_url : null;

export const toChannel = (raw: KickChannel): Channel => {
  const { slug, verified, user, livestream: live } = raw;
  return {
    slug,
    username: user.username,
    avatarUrl: user.profile_pic,
    verified: Boolean(verified),
    channelId: raw.id,
    userId: raw.user_id,
    chatroomId: raw.chatroom?.id ?? null,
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

export const toLiveChannel = (s: KickLivestream): LiveChannel => ({
  slug: s.channel.slug,
  username: s.channel.username,
  avatarUrl: s.channel.profile_pic,
  stream: {
    title: s.title,
    viewers: s.viewer_count,
    startedAt: s.start_time,
    category: s.category?.name ?? null,
  },
  thumbnailUrl: s.thumbnail?.src ?? null,
});

const safeFetch = async (url: string, fetcher: Fetcher, init?: RequestInit): Promise<Response | null> =>
  fetcher(url, init).catch(() => null);

export const fetchKickChannel = async (
  handle: string,
  fetcher: Fetcher,
  init?: RequestInit,
): Promise<RawChannelResult> => {
  if (!isValidHandle(handle)) return { ok: false, error: "not_found" };

  const res = await safeFetch(`${KICK_CHANNELS}/${encodeURIComponent(handle)}`, fetcher, init);
  if (!res) return { ok: false, error: "upstream_error" };
  if (res.status === 404) return { ok: false, error: "not_found" };
  if (!res.ok) return { ok: false, error: "upstream_error" };

  const raw = (await res.json().catch(() => null)) as KickChannel | null;
  return raw?.user ? { ok: true, raw } : { ok: false, error: "upstream_error" };
};

/** Most-watched live channels, optionally filtered by a two-letter language code (e.g. "en"). */
export const fetchLiveChannels = async (
  language: string | null,
  fetcher: Fetcher,
  init?: RequestInit,
): Promise<LiveResult> => {
  const lang = language && LANGUAGE_RE.test(language) ? `&language=${language}` : "";
  const res = await safeFetch(`${KICK_LIVESTREAMS}?limit=${LIVE_LIMIT}&sort=viewer_count_desc${lang}`, fetcher, init);
  const body = res?.ok
    ? ((await res.json().catch(() => null)) as { data?: { livestreams?: KickLivestream[] } } | null)
    : null;
  const streams = body?.data?.livestreams;
  return Array.isArray(streams)
    ? { ok: true, channels: streams.map(toLiveChannel) }
    : { ok: false, error: "upstream_error" };
};
