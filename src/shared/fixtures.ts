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
  id: 668,
  slug: "xqc",
  verified: true,
  playback_url: "https://example.com/live.m3u8?token=t",
  user_id: 676,
  chatroom: { id: 669 },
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

/** A Kick chat message as Centrifugo pushes it: the Kick payload is a JSON string inside `pub.data.data`. */
export const chatPush = (event: string, payload: object, roomId = 668): string =>
  JSON.stringify({
    push: { channel: `chatrooms.${roomId}.v2`, pub: { data: { event, data: JSON.stringify(payload) } } },
  });

export const kickChatMessage = {
  id: "bb154107-57fb-4007-954c-d3c93fdce106",
  chatroom_id: 668,
  content: "hi [emote:37226:KEKW] Nerd",
  type: "message",
  created_at: "2026-11-03T12:13:35+00:00",
  sender: { id: 1, username: "RedGoat999", slug: "redgoat999", identity: { color: "#E9113C", badges: [] } },
};

/** A reply as the live socket pushes it: `metadata` is an object naming the original sender. */
export const kickChatReply = {
  id: "5c0f0c1e-3a4b-4d6e-9f10-2b3c4d5e6f70",
  chatroom_id: 668,
  content: "same",
  type: "reply",
  created_at: "2026-11-03T12:14:02+00:00",
  sender: { id: 2, username: "teebaa199", slug: "teebaa199", identity: { color: "#1475E1", badges: [] } },
  metadata: {
    original_sender: { id: 3, username: "Wassan123" },
    original_message: { id: "9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b4", content: "تو قلبي[emote:2702256:muvxnhe]" },
    message_ref: "1793710919530442",
  },
};

/** The same reply from the history endpoint: `metadata` is a JSON string, the sender nested in the original. */
export const kickHistoryReply = {
  ...kickChatReply,
  metadata: JSON.stringify({
    original_message: {
      id: kickChatReply.metadata.original_message.id,
      content: kickChatReply.metadata.original_message.content,
      sender: { id: 3, username: "Wassan123" },
    },
    message_ref: kickChatReply.metadata.message_ref,
  }),
};

export const sevenTvEmote = (name: string, id: string, flags = 0) => ({
  id,
  name,
  flags: 0,
  data: { id, name, flags, host: { url: `//cdn.7tv.app/emote/${id}` } },
});

/** `kick.com/api/v2/channels/<id>/messages`: newest first. */
export const chatHistoryBody = (...messages: (object | null)[]) => ({
  status: { error: false, code: 200, message: "SUCCESS" },
  data: { messages, cursor: "1793710919530441", pinned_message: null },
});
