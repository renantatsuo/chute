/**
 * Kick chat: pure parsing of Kick's realtime (Centrifugo) frames and message tokenizing.
 * Kick's own emotes arrive inline as `[emote:<id>:<name>]`; 7TV emotes are plain words
 * looked up in an `EmoteMap` (see `emotes.ts`).
 */

export type Emote = { name: string; url: string; /** 7TV zero-width: drawn over the previous emote. */ overlay: boolean };
export type EmoteMap = ReadonlyMap<string, Emote>;

export type Token = { kind: "text"; text: string } | { kind: "emote"; emote: Emote; overlays: Emote[] };

export type ChatMessage = { id: string; username: string; color: string | null; content: string };

export type ChatEvent =
  | { kind: "ping" }
  | { kind: "connected" }
  | { kind: "error"; message: string }
  | { kind: "message"; message: ChatMessage }
  | { kind: "deleted"; id: string }
  | { kind: "cleared" };

/** Kick pushes the same event names on Centrifugo as it did on Pusher. */
const KICK_EVENTS = {
  message: "App\\Events\\ChatMessageEvent",
  deleted: "App\\Events\\MessageDeletedEvent",
  cleared: "App\\Events\\ChatroomClearEvent",
} as const;

const CONNECT_ID = 1;

export const chatChannel = (roomId: number): string => `chatrooms.${roomId}.v2`;

/** Centrifugo JSON protocol: connect with the guest token, then subscribe to the public chatroom channel. */
export const connectFrames = (token: string, roomId: number): string =>
  [
    JSON.stringify({ id: CONNECT_ID, connect: { token, name: "chute" } }),
    JSON.stringify({ id: CONNECT_ID + 1, subscribe: { channel: chatChannel(roomId) } }),
  ].join("\n");

type KickSender = { username?: string; identity?: { color?: string } };
type KickPayload = { id?: string; content?: string; sender?: KickSender; message?: { id?: string } };
type Reply = {
  id?: number;
  connect?: object;
  error?: { message?: string };
  push?: { pub?: { data?: { event?: string; data?: string } }; disconnect?: { reason?: string } };
};

const COLOR_RE = /^#[0-9a-f]{3,8}$/i;

const parseJson = <T>(text: string): T | null => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
};

/** Drops nulls. Not `flatMap`: the TV build targets Chromium 56, which lacks it (69). */
const compact = <T>(items: (T | null)[]): T[] => items.filter((item): item is T => item !== null);

const toMessage = (p: KickPayload): ChatMessage | null => {
  const color = p.sender?.identity?.color ?? "";
  return p.id && p.sender?.username && typeof p.content === "string"
    ? { id: p.id, username: p.sender.username, color: COLOR_RE.test(color) ? color : null, content: p.content }
    : null;
};

/** Kick's recent-messages body (`/api/v2/channels/<channel id>/messages`, newest first) → oldest first. */
export const parseHistory = (body: unknown): ChatMessage[] => {
  const messages = (body as { data?: { messages?: unknown } } | null)?.data?.messages;
  if (!Array.isArray(messages)) return [];
  return compact(messages.map((m: KickPayload | null) => (m ? toMessage(m) : null))).reverse();
};

const fromKickEvent = (event: string | undefined, data: string | undefined): ChatEvent | null => {
  const payload = parseJson<KickPayload>(data ?? "") ?? {};
  switch (event) {
    case KICK_EVENTS.message: {
      const message = toMessage(payload);
      return message ? { kind: "message", message } : null;
    }
    case KICK_EVENTS.deleted:
      return payload.message?.id ? { kind: "deleted", id: payload.message.id } : null;
    case KICK_EVENTS.cleared:
      return { kind: "cleared" };
    default:
      return null;
  }
};

const fromReply = (reply: Reply): ChatEvent | null => {
  if (reply.error) return { kind: "error", message: reply.error.message ?? "error" };
  if (reply.connect && reply.id === CONNECT_ID) return { kind: "connected" };
  if (reply.push?.disconnect) return { kind: "error", message: reply.push.disconnect.reason ?? "disconnected" };
  const pub = reply.push?.pub?.data;
  return pub ? fromKickEvent(pub.event, pub.data) : null;
};

/** One websocket frame may hold several newline-separated replies; `{}` is the server's ping. */
export const parseFrame = (frame: string): ChatEvent[] =>
  compact(
    frame.split("\n").map((line): ChatEvent | null => {
      if (line.trim() === "{}") return { kind: "ping" };
      const reply = parseJson<Reply>(line);
      return reply && typeof reply === "object" ? fromReply(reply) : null;
    }),
  );

export const kickEmoteUrl = (id: string): string => `https://files.kick.com/emotes/${id}/fullsize`;

const PARTS_RE = /(\[emote:\d+:[^\]\s]*\]|\s+)/;
const KICK_EMOTE_RE = /^\[emote:(\d+):([^\]\s]*)\]$/;

const emoteFor = (part: string, emotes: EmoteMap): Emote | null => {
  const kick = KICK_EMOTE_RE.exec(part);
  return kick ? { name: kick[2] ?? "", url: kickEmoteUrl(kick[1] ?? ""), overlay: false } : (emotes.get(part) ?? null);
};

/** Splits message content into text runs and emotes; zero-width emotes stack onto the emote before them. */
export const tokenize = (content: string, emotes: EmoteMap): Token[] => {
  const tokens: Token[] = [];
  let text = "";
  for (const part of content.split(PARTS_RE)) {
    if (!part) continue;
    const emote = emoteFor(part, emotes);
    const last = tokens[tokens.length - 1];
    if (!emote) text += part;
    else if (emote.overlay && last?.kind === "emote" && !text.trim()) {
      last.overlays.push(emote);
      text = "";
    } else {
      if (text) tokens.push({ kind: "text", text });
      text = "";
      tokens.push({ kind: "emote", emote, overlays: [] });
    }
  }
  if (text) tokens.push({ kind: "text", text });
  return tokens;
};
