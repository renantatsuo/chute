import { afterEach, describe, expect, test } from "bun:test";
import { connectFrames, refreshFrame } from "./chat";
import {
  browserSocket,
  CHAT_RETRY_MS,
  chatRelayUrl,
  type ChatUpdate,
  connectChat,
  fetchChatHistory,
  negotiate,
  type OpenSocket,
  relayedSocket,
  retryDelay,
  type Schedule,
  type SocketHandlers,
} from "./chat-client";
import { fakeFetch } from "./fake-fetch";
import { chatHistoryBody, chatPush, kickChatMessage } from "./fixtures";

const WS_URL = "wss://realtime.us-west-2.platform.kick.com/connection/websocket";
const connection = (provider = "centrifugo") =>
  Response.json({ data: { connections: [{ provider, credentials: { url: WS_URL } }], mode: "websocket" } });
const auth = (token = "jwt") => Response.json({ data: { token } });
const flush = () => new Promise((r) => setTimeout(r, 0));

type FakeSocket = { url: string; on: SocketHandlers; sent: string[]; closed: boolean };
const fakeSockets = () => {
  const sockets: FakeSocket[] = [];
  const open: OpenSocket = (url, on) => {
    const s: FakeSocket = { url, on, sent: [], closed: false };
    sockets.push(s);
    return { send: (d) => void s.sent.push(d), close: () => void (s.closed = true) };
  };
  return { sockets, open };
};
type Job = { fn: () => void; ms: number; cancelled: boolean };
const fakeSchedule = () => {
  const jobs: Job[] = [];
  const schedule: Schedule = (fn, ms) => {
    const job: Job = { fn, ms, cancelled: false };
    jobs.push(job);
    return () => void (job.cancelled = true);
  };
  return { jobs, schedule };
};
const connected = (ttl?: number) => JSON.stringify({ id: 1, connect: { client: "c", expires: ttl !== undefined, ttl } });
const clientIdOf = (call: { init?: RequestInit } | undefined): string => JSON.parse(String(call?.init?.body)).client_id;

test("retryDelay doubles from 5s and caps at 60s", () => {
  expect([0, 1, 2, 3, 4, 5, 50, 5000].map(retryDelay)).toEqual([
    5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000,
  ]);
});

describe("negotiate", () => {
  test("asks for Centrifugo, then a guest token for the same client id", async () => {
    const fetcher = fakeFetch(connection(), auth());
    expect(await negotiate(fetcher, "cid")).toEqual({ url: WS_URL, token: "jwt" });
    expect(fetcher.calls.map((c) => [c.url, c.init?.method, JSON.parse(String(c.init?.body))])).toEqual([
      [
        "https://web.kick.com/api/v1/realtime/connection",
        "POST",
        { client: { id: "cid", type: "web" }, capabilities: { accepted_providers: [{ provider: "centrifugo" }] } },
      ],
      ["https://web.kick.com/api/v1/realtime/auth/connection", "POST", { client_id: "cid" }],
    ]);
  });

  test("generates a client id", async () => {
    const fetcher = fakeFetch(connection(), auth());
    await negotiate(fetcher);
    expect(JSON.parse(String(fetcher.calls[1]?.init?.body)).client_id).toMatch(/^chute-[a-z0-9]+$/);
  });

  test("null when Kick offers no Centrifugo, no token, or fails", async () => {
    expect(await negotiate(fakeFetch(connection("pusher")))).toBeNull();
    expect(await negotiate(fakeFetch(connection(), Response.json({ data: {} })))).toBeNull();
    expect(await negotiate(fakeFetch(new Error("offline")))).toBeNull();
    expect(await negotiate(fakeFetch(new Response("nope", { status: 500 })))).toBeNull();
    expect(await negotiate(fakeFetch(new Response("<html>")))).toBeNull();
  });
});

describe("connectChat", () => {
  const start = (...responses: (Response | Error)[]) => {
    const { sockets, open } = fakeSockets();
    const { jobs, schedule } = fakeSchedule();
    const updates: ChatUpdate[] = [];
    const fetcher = fakeFetch(...responses);
    const chat = connectChat(668, { fetcher, openSocket: open, onUpdate: (u) => updates.push(u), schedule });
    return { chat, fetcher, sockets, jobs, updates };
  };

  test("connects and subscribes once the socket opens", async () => {
    const { sockets } = start(connection(), auth("t1"));
    await flush();
    expect(sockets.map((s) => s.url)).toEqual([WS_URL]);
    sockets[0]?.on.open();
    expect(sockets[0]?.sent).toEqual([connectFrames("t1", 668)]);
  });

  test("forwards events and answers pings", async () => {
    const { sockets, updates } = start(connection(), auth());
    await flush();
    const s = sockets[0] as FakeSocket;
    s.on.message(`${JSON.stringify({ id: 1, connect: {} })}\n{}`);
    s.on.message(chatPush("App\\Events\\ChatMessageEvent", kickChatMessage));
    expect(s.sent).toEqual(["{}"]);
    expect(updates.map((u) => u.kind)).toEqual(["connected", "message"]);
  });

  test("the UI sees connected without the ttl, and never refreshes", async () => {
    const { sockets, updates } = start(connection(), auth());
    await flush();
    sockets[0]?.on.message([connected(2699), JSON.stringify({ id: 3, refresh: { expires: true, ttl: 2699 } })].join("\n"));
    expect(updates).toEqual([{ kind: "connected" }]);
  });

  test("refreshes the token a minute before it expires, for the same client id", async () => {
    const { fetcher, sockets, jobs, updates } = start(connection(), auth("t1"), auth("t2"), auth("t3"));
    await flush();
    const s = sockets[0] as FakeSocket;
    s.on.message(connected(2699));
    expect(jobs.map((j) => j.ms)).toEqual([2_639_000]);
    jobs[0]?.fn();
    await flush();
    expect(clientIdOf(fetcher.calls[2])).toBe(clientIdOf(fetcher.calls[1]));
    expect(s.sent).toEqual([refreshFrame(3, "t2")]);
    // Short tokens refresh halfway; each refresh reply schedules the next one.
    s.on.message(JSON.stringify({ id: 3, refresh: { expires: true, ttl: 100 } }));
    expect(jobs.map((j) => j.ms)).toEqual([2_639_000, 50_000]);
    jobs[1]?.fn();
    await flush();
    expect(s.sent).toEqual([refreshFrame(3, "t2"), refreshFrame(4, "t3")]);
    expect(updates).toEqual([{ kind: "connected" }]);
  });

  test("no refresh when the token doesn't expire", async () => {
    const { sockets, jobs } = start(connection(), auth());
    await flush();
    sockets[0]?.on.message(connected());
    expect(jobs).toEqual([]);
  });

  test("a failed refresh tries again after the retry delay", async () => {
    const { sockets, jobs } = start(connection(), auth("t1"), new Error("offline"), auth("t2"));
    await flush();
    const s = sockets[0] as FakeSocket;
    s.on.message(connected(2699));
    jobs[0]?.fn();
    await flush();
    expect(s.sent).toEqual([]);
    expect(jobs.map((j) => j.ms)).toEqual([2_639_000, 5_000]);
    jobs[1]?.fn();
    await flush();
    expect(s.sent).toEqual([refreshFrame(3, "t2")]);
  });

  test("a refresh for a socket that closed meanwhile is dropped", async () => {
    const { sockets, jobs } = start(connection(), auth("t1"), auth("t2"));
    await flush();
    const s = sockets[0] as FakeSocket;
    s.on.message(connected(2699));
    jobs[0]?.fn();
    s.on.close();
    await flush();
    expect(s.sent).toEqual([]);
    expect(jobs.map((j) => j.ms)).toEqual([2_639_000, 5_000]);
  });

  test("close() cancels a pending refresh", async () => {
    const { chat, sockets, jobs } = start(connection(), auth());
    await flush();
    sockets[0]?.on.message(connected(2699));
    chat.close();
    expect(jobs.map((j) => j.cancelled)).toEqual([true]);
  });

  test("stops handling a frame once the UI closes the chat", async () => {
    const { sockets, open } = fakeSockets();
    const seen: string[] = [];
    const chat = connectChat(668, {
      fetcher: fakeFetch(connection(), auth()),
      openSocket: open,
      onUpdate: (u) => {
        seen.push(u.kind);
        chat.close();
      },
      schedule: fakeSchedule().schedule,
    });
    await flush();
    sockets[0]?.on.message([connected(), "{}"].join("\n"));
    expect(seen).toEqual(["connected"]);
    expect(sockets[0]?.sent).toEqual([]);
  });

  test("a server error closes the socket", async () => {
    const { sockets, updates } = start(connection(), auth());
    await flush();
    sockets[0]?.on.message(JSON.stringify({ push: { disconnect: { reason: "token expired" } } }));
    expect(updates).toEqual([{ kind: "error", message: "token expired" }]);
    expect(sockets[0]?.closed).toBe(true);
  });

  test("retries 5s after the socket closes, with a fresh token", async () => {
    const { sockets, jobs, updates } = start(connection(), auth("t1"), connection(), auth("t2"));
    await flush();
    sockets[0]?.on.close();
    expect(updates).toEqual([{ kind: "retrying" }]);
    expect(jobs.map((j) => j.ms)).toEqual([CHAT_RETRY_MS]);
    jobs[0]?.fn();
    await flush();
    sockets[1]?.on.open();
    expect(sockets[1]?.sent).toEqual([connectFrames("t2", 668)]);
  });

  test("retries 5s after a failed negotiation", async () => {
    const { sockets, jobs, updates } = start(connection("pusher"));
    await flush();
    expect(sockets).toEqual([]);
    expect(updates).toEqual([{ kind: "retrying" }]);
    expect(jobs.map((j) => j.ms)).toEqual([CHAT_RETRY_MS]);
  });

  test("backs off on repeated failures, back to 5s once connected", async () => {
    const pusher = () => connection("pusher");
    const { sockets, jobs } = start(pusher(), pusher(), connection(), auth(), connection(), auth());
    const runLast = async () => {
      jobs[jobs.length - 1]?.fn();
      await flush();
    };
    await flush();
    await runLast();
    await runLast();
    sockets[0]?.on.close();
    await runLast();
    sockets[1]?.on.message(connected());
    sockets[1]?.on.close();
    expect(jobs.map((j) => j.ms)).toEqual([5_000, 10_000, 20_000, 5_000]);
  });

  test("schedules with setTimeout by default", async () => {
    const updates: ChatUpdate[] = [];
    const chat = connectChat(668, {
      fetcher: fakeFetch(connection("pusher")),
      openSocket: fakeSockets().open,
      onUpdate: (u) => updates.push(u),
    });
    await flush();
    chat.close(); // clears the 5s timer, or the test would leave it running
    expect(updates).toEqual([{ kind: "retrying" }]);
  });

  test("close() closes the socket and stops retrying", async () => {
    const { chat, sockets, jobs, updates } = start(connection(), auth());
    await flush();
    chat.close();
    expect(sockets[0]?.closed).toBe(true);
    sockets[0]?.on.close();
    sockets[0]?.on.message("{}");
    expect(jobs).toEqual([]);
    expect(updates).toEqual([]);
    expect(sockets[0]?.sent).toEqual([]);
  });

  test("close() during negotiation never opens a socket", async () => {
    const { chat, sockets, jobs } = start(connection(), auth());
    chat.close();
    await flush();
    expect(sockets).toEqual([]);
    expect(jobs).toEqual([]);
  });

  test("close() before a scheduled retry cancels it", async () => {
    const { chat, sockets, jobs } = start(connection("pusher"));
    await flush();
    chat.close();
    expect(jobs[0]?.cancelled).toBe(true);
    jobs[0]?.fn();
    await flush();
    expect(sockets).toEqual([]);
  });
});

describe("fetchChatHistory", () => {
  test("fetches the channel's recent messages, oldest first", async () => {
    const fetcher = fakeFetch(
      Response.json(chatHistoryBody({ ...kickChatMessage, id: "b" }, { ...kickChatMessage, id: "a" })),
    );
    expect((await fetchChatHistory(668, fetcher)).map((m) => m.id)).toEqual(["a", "b"]);
    expect(fetcher.calls[0]?.url).toBe("https://kick.com/api/v2/channels/668/messages");
  });

  test("empty on errors", async () => {
    expect(await fetchChatHistory(1, fakeFetch(new Error("offline")))).toEqual([]);
    expect(await fetchChatHistory(1, fakeFetch(new Response("no", { status: 403 })))).toEqual([]);
    expect(await fetchChatHistory(1, fakeFetch(new Response("<html>")))).toEqual([]);
  });
});

test("chatRelayUrl swaps http(s) for ws(s)", () => {
  expect(chatRelayUrl("http://localhost:3000")).toBe("ws://localhost:3000/api/chat/socket");
  expect(chatRelayUrl("https://chute.dev")).toBe("wss://chute.dev/api/chat/socket");
});

describe("relayedSocket", () => {
  test("passes the upstream URL to the relay", () => {
    const { sockets, open } = fakeSockets();
    relayedSocket("ws://host:3000/api/chat/socket", open)(WS_URL, { open() {}, message() {}, close() {} });
    expect(sockets[0]?.url).toBe(`ws://host:3000/api/chat/socket?upstream=${encodeURIComponent(WS_URL)}`);
  });
});

describe("browserSocket", () => {
  const RealWebSocket = globalThis.WebSocket;
  afterEach(() => {
    globalThis.WebSocket = RealWebSocket;
  });

  test("adapts a WebSocket to the handlers", () => {
    class FakeWebSocket {
      static last: FakeWebSocket | null = null;
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(readonly url: string) {
        FakeWebSocket.last = this;
      }
    }
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    const seen: string[] = [];
    browserSocket("wss://x", { open: () => seen.push("open"), message: (d) => seen.push(d), close: () => seen.push("close") });
    const ws = FakeWebSocket.last as FakeWebSocket;
    ws.onopen?.();
    ws.onmessage?.({ data: "frame" });
    ws.onclose?.();
    expect([ws.url, ...seen]).toEqual(["wss://x", "open", "frame", "close"]);
  });
});
