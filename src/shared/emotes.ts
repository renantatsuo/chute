import type { Emote, EmoteMap } from "./chat";
import type { Fetcher } from "./kick";

/**
 * 7TV emotes for a Kick channel: 7TV globals plus the channel's active set (channel wins on name clashes).
 * BTTV is deliberately left out: it has no Kick channel sets, and its globals went unused in a
 * 2026-11-03 sample of ~8.8k Kick messages. 7TV's own extension also loads only 7TV on Kick.
 */

const SEVENTV = "https://7tv.io/v3";
/** `EmoteFlags.ZeroWidth` on the emote itself. */
const ZERO_WIDTH = 1 << 8;

type SevenTvEmote = { name: string; data: { flags: number; host: { url: string } } };
type SevenTvSet = { emotes?: SevenTvEmote[] | null };

const toEmote = (e: SevenTvEmote): Emote => ({
  name: e.name,
  url: `https:${e.data.host.url}/2x.webp`,
  overlay: (e.data.flags & ZERO_WIDTH) !== 0,
});

const getJson = async <T>(url: string, fetcher: Fetcher): Promise<T | null> => {
  const res = await fetcher(url).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
};

/** Never rejects: a missing 7TV account (404) or an outage just means fewer emotes. */
export const fetchSevenTvEmotes = async (kickUserId: number, fetcher: Fetcher): Promise<EmoteMap> => {
  const [global, user] = await Promise.all([
    getJson<SevenTvSet>(`${SEVENTV}/emote-sets/global`, fetcher),
    getJson<{ emote_set?: SevenTvSet | null }>(`${SEVENTV}/users/kick/${kickUserId}`, fetcher),
  ]);
  const emotes = new Map<string, Emote>();
  for (const e of [...(global?.emotes ?? []), ...(user?.emote_set?.emotes ?? [])]) emotes.set(e.name, toEmote(e));
  return emotes;
};
