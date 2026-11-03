import { browserSocket, chatRelayUrl, type OpenSocket, relayedSocket } from "../shared/chat-client";
import { fetchKickChannel, fetchLiveChannels, liveUrl, toChannel, type Fetcher } from "../shared/kick";
import type { Channel, ChannelError, ChannelResult, LiveResult } from "../shared/types";

/** A channel plus the HLS URL to play (null while offline). */
export type Playable = { ok: true; channel: Channel; src: string | null } | { ok: false; error: ChannelError };

/** Where the TV app gets channel data and stream URLs from. */
export type Source = {
  channel: (handle: string) => Promise<Playable>;
  live: (language: string | null) => Promise<LiveResult>;
};

export type SourceConfig = { kind: "direct" } | { kind: "proxy"; base: string };

/**
 * - A `<meta name="chute-server">` baked in at build time → proxy through that chute server.
 * - Served over http(s) (the `/tv` dev route) → proxy through the serving origin.
 * - Otherwise (packaged on the TV, `file://`) → call Kick directly.
 */
export const resolveSourceConfig = (server: string | null, page: { protocol: string; origin: string }): SourceConfig => {
  if (server) return { kind: "proxy", base: server.replace(/\/+$/, "") };
  return page.protocol === "http:" || page.protocol === "https:" ? { kind: "proxy", base: page.origin } : { kind: "direct" };
};

/** Talks to Kick from the device. Needs a runtime without CORS enforcement (packaged Tizen app). */
export const directSource = (fetcher: Fetcher): Source => ({
  channel: async (handle) => {
    const result = await fetchKickChannel(handle, fetcher);
    return result.ok ? { ok: true, channel: toChannel(result.raw), src: liveUrl(result.raw) } : result;
  },
  live: (language) => fetchLiveChannels(language, fetcher),
});

const UPSTREAM_ERROR = { ok: false, error: "upstream_error" } as const;

/** Talks to a chute server, which proxies Kick's API and the HLS master playlist. */
export const proxySource = (base: string, fetcher: Fetcher): Source => {
  const get = <T>(path: string): Promise<T | typeof UPSTREAM_ERROR> =>
    fetcher(base + path)
      .then((r) => r.json() as Promise<T>)
      .catch(() => UPSTREAM_ERROR);

  return {
    channel: async (handle) => {
      const result = await get<ChannelResult>(`/api/channels/${encodeURIComponent(handle)}`);
      if (!result.ok) return result;
      const { channel } = result;
      const src = channel.stream ? `${base}/api/channels/${encodeURIComponent(channel.slug)}/master.m3u8` : null;
      return { ok: true, channel, src };
    },
    live: (language) => get<LiveResult>(`/api/live${language ? `?language=${encodeURIComponent(language)}` : ""}`),
  };
};

export const createSource = (config: SourceConfig, fetcher: Fetcher): Source =>
  config.kind === "direct" ? directSource(fetcher) : proxySource(config.base, fetcher);

/**
 * How chat websockets connect. Kick's chat server rejects any Origin but kick.com (or none), so proxy
 * mode goes through the server's relay. Direct mode connects straight to Kick, which only works if the
 * TV sends no Origin for a packaged app (unverified; `null`/`file://` are rejected).
 */
export const chatSocketFor = (config: SourceConfig, open: OpenSocket = browserSocket): OpenSocket =>
  config.kind === "direct" ? open : relayedSocket(chatRelayUrl(config.base), open);
