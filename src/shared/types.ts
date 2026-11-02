/** Normalized channel shape returned by `/api/channels/:handle`. */
export type Channel = {
  slug: string;
  username: string;
  avatarUrl: string | null;
  verified: boolean;
  stream: LiveStream | null;
};

export type LiveStream = {
  title: string;
  viewers: number;
  startedAt: string;
  category: string | null;
};

export type ChannelError = "not_found" | "upstream_error";

export type ChannelResult =
  | { ok: true; channel: Channel }
  | { ok: false; error: ChannelError };
