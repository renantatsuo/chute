/** Normalized channel shape returned by `/api/channels/:handle`. */
export type Channel = {
  slug: string;
  username: string;
  avatarUrl: string | null;
  verified: boolean;
  /** Kick channel id: keys the chat history endpoint. */
  channelId: number;
  /** Kick user id: what 7TV keys Kick channels by. */
  userId: number;
  /** Live chat room (`chatrooms.<id>.v2`); null if Kick sent none. */
  chatroomId: number | null;
  stream: LiveStream | null;
};

export type LiveStream = {
  title: string;
  viewers: number;
  startedAt: string;
  category: string | null;
};

/** A channel from the "live now" listing (`/api/live`) — always streaming. */
export type LiveChannel = Pick<Channel, "slug" | "username" | "avatarUrl"> & {
  stream: LiveStream;
  /** Only the listing has working thumbnails; the channel endpoint's are 403/missing. */
  thumbnailUrl: string | null;
};

export type ChannelError = "not_found" | "upstream_error";

export type ChannelResult =
  | { ok: true; channel: Channel }
  | { ok: false; error: ChannelError };

export type LiveResult =
  | { ok: true; channels: LiveChannel[] }
  | { ok: false; error: "upstream_error" };
