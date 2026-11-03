import { type ChatEvent, type ChatMessage, connectFrames, parseFrame, parseHistory, refreshFrame } from "./chat";
import type { Fetcher } from "./kick";

/**
 * Live Kick chat over Kick's realtime service, the way kick.com does it for logged-out viewers:
 * ask which provider to use (we accept only Centrifugo), get a guest token, open the websocket,
 * subscribe to the public chatroom. The guest token is refreshed on the open socket before it
 * expires. Any failure or close reconnects with a fresh token, backing off from 5s to 60s.
 */

const KICK_REALTIME = "https://web.kick.com/api/v1/realtime";
export const CHAT_RETRY_MS = 5_000;
const CHAT_MAX_RETRY_MS = 60_000;

/** Wait before retry number `attempt` (0-based): 5s, 10s, 20s, 40s, then 60s. Never 0. */
export const retryDelay = (attempt: number): number => Math.min(CHAT_RETRY_MS * 2 ** attempt, CHAT_MAX_RETRY_MS);

/** Refresh a token living `ttl` seconds a minute early (or halfway, for short ones). */
const refreshDelayMs = (ttl: number): number => Math.max(ttl - 60, ttl / 2) * 1000;

/** The last ~25 messages, oldest first. Never rejects: no history just means an empty backlog. */
export const fetchChatHistory = async (channelId: number, fetcher: Fetcher): Promise<ChatMessage[]> => {
  const res = await fetcher(`https://kick.com/api/v2/channels/${channelId}/messages`).catch(() => null);
  return res?.ok ? parseHistory(await res.json().catch(() => null)) : [];
};

export type SocketHandlers = { open(): void; message(data: string): void; close(): void };
export type Socket = { send(data: string): void; close(): void };
export type OpenSocket = (url: string, on: SocketHandlers) => Socket;

export const browserSocket: OpenSocket = (url, on) => {
  const ws = new WebSocket(url);
  ws.onopen = () => on.open();
  ws.onmessage = (e) => on.message(String(e.data));
  ws.onclose = () => on.close();
  return ws;
};

/** The relay's websocket URL on a chute server at `httpBase` (http → ws, https → wss). */
export const chatRelayUrl = (httpBase: string): string => `${httpBase.replace(/^http/, "ws")}/api/chat/socket`;

/** Routes the socket through a chute server's relay (`/api/chat/socket`); see `src/server/chat-relay.ts`. */
export const relayedSocket =
  (relayUrl: string, open: OpenSocket = browserSocket): OpenSocket =>
  (url, on) =>
    open(`${relayUrl}?upstream=${encodeURIComponent(url)}`, on);

/** What the chat UI receives: parsed events minus connection upkeep (pings, token refreshes), plus reconnect notices. */
export type ChatUpdate =
  | Exclude<ChatEvent, { kind: "ping" | "refreshed" | "connected" }>
  | { kind: "connected" }
  | { kind: "retrying" };

/** Runs `fn` after `ms`; returns a function that cancels it. */
export type Schedule = (fn: () => void, ms: number) => () => void;

export type ChatOptions = {
  fetcher: Fetcher;
  openSocket: OpenSocket;
  onUpdate: (update: ChatUpdate) => void;
  schedule?: Schedule;
};

type Session = { url: string; token: string };
type ConnectionBody = { data?: { connections?: { provider?: string; credentials?: { url?: string } }[] } };

const postJson = async <T>(url: string, body: unknown, fetcher: Fetcher): Promise<T | null> => {
  const res = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
};

const newClientId = (): string => `chute-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** A guest token (sub `guest:<clientId>`); also how a live connection gets a refreshed one. */
export const guestToken = async (fetcher: Fetcher, clientId: string): Promise<string | null> => {
  const auth = await postJson<{ data?: { token?: string } }>(`${KICK_REALTIME}/auth/connection`, { client_id: clientId }, fetcher);
  return auth?.data?.token || null;
};

export const negotiate = async (fetcher: Fetcher, clientId = newClientId()): Promise<Session | null> => {
  const conn = await postJson<ConnectionBody>(
    `${KICK_REALTIME}/connection`,
    { client: { id: clientId, type: "web" }, capabilities: { accepted_providers: [{ provider: "centrifugo" }] } },
    fetcher,
  );
  const url = conn?.data?.connections?.find((c) => c.provider === "centrifugo")?.credentials?.url;
  if (!url) return null;
  const token = await guestToken(fetcher, clientId);
  return token ? { url, token } : null;
};

const timeout: Schedule = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

/** Holds the one pending timer (a reconnect, or a token refresh on the live socket): setting another cancels it. */
const timerSlot = (schedule: Schedule) => {
  let cancel = (): void => {};
  return {
    set: (fn: () => void, ms: number): void => {
      cancel();
      cancel = schedule(fn, ms);
    },
    cancel: (): void => cancel(),
  };
};

type FrameContext = {
  socket: Socket;
  /** False once the socket was replaced or closed (also by an earlier event's handler). */
  current: () => boolean;
  onUpdate: (update: ChatUpdate) => void;
  /** (Re)authenticated: the token now lives `ttl` seconds (null: no expiry). */
  onToken: (ttl: number | null) => void;
};

const handleFrame = (data: string, ctx: FrameContext): void => {
  for (const event of parseFrame(data)) {
    if (!ctx.current()) return;
    if (event.kind === "ping") ctx.socket.send("{}");
    else if (event.kind === "connected" || event.kind === "refreshed") {
      ctx.onToken(event.ttl);
      if (event.kind === "connected") ctx.onUpdate({ kind: "connected" });
    } else ctx.onUpdate(event);
    // The server rejected us (expired token, failed subscribe…): drop the socket; its close retries.
    if (event.kind === "error") ctx.socket.close();
  }
};

export const connectChat = (roomId: number, opts: ChatOptions): { close(): void } => {
  const timer = timerSlot(opts.schedule ?? timeout);
  let closed = false;
  let socket: Socket | null = null;
  let failures = 0;
  let lastId = 2; // connectFrames uses ids 1 and 2

  const retry = (): void => {
    socket = null;
    if (closed) return;
    opts.onUpdate({ kind: "retrying" });
    timer.set(() => void start(), retryDelay(failures++));
  };

  // A new token for the same client id, sent on the same socket; dropped if that socket is gone.
  const refresh = async (on: Socket, clientId: string): Promise<void> => {
    const token = await guestToken(opts.fetcher, clientId);
    if (socket !== on) return;
    if (token) on.send(refreshFrame(++lastId, token));
    else timer.set(() => void refresh(on, clientId), retryDelay(failures++));
  };

  const start = async (): Promise<void> => {
    const clientId = newClientId();
    const session = await negotiate(opts.fetcher, clientId);
    if (closed) return;
    if (!session) return retry();
    const onToken = (ttl: number | null): void => {
      failures = 0;
      if (ttl !== null) timer.set(() => void refresh(opened, clientId), refreshDelayMs(ttl));
    };
    const opened = opts.openSocket(session.url, {
      open: () => opened.send(connectFrames(session.token, roomId)),
      message: (data) =>
        handleFrame(data, { socket: opened, current: () => socket === opened, onUpdate: opts.onUpdate, onToken }),
      close: () => (socket === opened ? retry() : undefined),
    });
    socket = opened;
  };

  void start();
  return {
    close: () => {
      closed = true;
      timer.cancel();
      socket?.close();
      socket = null;
    },
  };
};
