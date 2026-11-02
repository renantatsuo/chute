import type { KickChannel, KickLivestream } from "./kick";

/** Test fixtures shaped like Kick's API payloads. */

export const kickLive = {
  is_live: true,
  session_title: "hello",
  viewer_count: 1234,
  start_time: "2026-11-02 10:00:00",
  categories: [{ name: "Just Chatting" }],
};

export const kickChannel: KickChannel = {
  slug: "xqc",
  verified: true,
  playback_url: "https://example.com/live.m3u8?token=t",
  user: { username: "xQc", profile_pic: "https://example.com/pic.webp" },
  livestream: kickLive,
};

export const kickLivestream: KickLivestream = {
  title: "stream title",
  viewer_count: 500,
  start_time: "2026-11-02T10:00:00Z",
  thumbnail: { src: "https://example.com/720.webp" },
  channel: { slug: "n3on", username: "N3on", profile_pic: "https://example.com/n3on.webp" },
  category: { name: "IRL" },
};

export const livestreamsBody = (...streams: KickLivestream[]) => ({
  data: { livestreams: streams, pagination: { next_cursor: null } },
  message: "Success",
});
