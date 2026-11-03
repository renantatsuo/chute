import { type ChatEvent, type ChatMessage, connectFrames, parseFrame, parseHistory } from "./chat";
import type { Fetcher } from "./kick";

/**
 * Live Kick chat over Kick's realtime service, the way kick.com does it for logged-out viewers:
 * ask which provider to use (we accept only Centrifugo), get a guest token, open the websocket,
 * subscribe to the public chatroom. Any failure or close retries after 5s, with a fresh token.
 */

const KICK_REALTIME = "https://web.kick.com/api/v1/realtime";
export const CHAT_RETRY_MS = 5_000;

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

/** What the chat UI receives: parsed events (minus pings) plus the client's own reconnect notice. */
export type ChatUpdate = Exclude<ChatEvent, { kind: "ping" }> | { kind: "retrying" };

export type ChatOptions = {
  fetcher: Fetcher;
  openSocket: OpenSocket;
  onUpdate: (update: ChatUpdate) => void;
  schedule?: (fn: () => void, ms: number) => unknown;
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

export const negotiate = async (fetcher: Fetcher, clientId = newClientId()): Promise<Session | null> => {
  const conn = await postJson<ConnectionBody>(
    `${KICK_REALTIME}/connection`,
    { client: { id: clientId, type: "web" }, capabilities: { accepted_providers: [{ provider: "centrifugo" }] } },
    fetcher,
  );
  const url = conn?.data?.connections?.find((c) => c.provider === "centrifugo")?.credentials?.url;
  if (!url) return null;
  const auth = await postJson<{ data?: { token?: string } }>(`${KICK_REALTIME}/auth/connection`, { client_id: clientId }, fetcher);
  const token = auth?.data?.token;
  return token ? { url, token } : null;
};

export const connectChat = (roomId: number, opts: ChatOptions): { close(): void } => {
  const schedule = opts.schedule ?? setTimeout;
  let closed = false;
  let socket: Socket | null = null;

  const retry = (): void => {
    socket = null;
    if (closed) return;
    opts.onUpdate({ kind: "retrying" });
    schedule(() => void start(), CHAT_RETRY_MS);
  };

  const onMessage = (data: string): void => {
    for (const event of parseFrame(data)) {
      if (event.kind === "ping") socket?.send("{}");
      else opts.onUpdate(event);
      // The server rejected us (expired token, failed subscribe…): drop the socket; close() retries.
      if (event.kind === "error") socket?.close();
    }
  };

  const start = async (): Promise<void> => {
    const session = await negotiate(opts.fetcher);
    if (closed) return;
    if (!session) return retry();
    const opened = opts.openSocket(session.url, {
      open: () => opened.send(connectFrames(session.token, roomId)),
      message: (data) => (socket === opened ? onMessage(data) : undefined),
      close: () => (socket === opened ? retry() : undefined),
    });
    socket = opened;
  };

  void start();
  return {
    close: () => {
      closed = true;
      const s = socket;
      socket = null;
      s?.close();
    },
  };
};
