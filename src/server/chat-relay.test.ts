import { describe, expect, test } from "bun:test";
import type { OpenSocket, SocketHandlers } from "../shared/chat-client";
import { createRelay, isKickRealtimeUrl, type RelayClient, relayData } from "./chat-relay";

const UPSTREAM = "wss://realtime.us-west-2.platform.kick.com/connection/websocket";

describe("isKickRealtimeUrl", () => {
  test.each([UPSTREAM, "wss://realtime.platform.kick.com/connection/websocket"])("accepts %p", (u) =>
    expect(isKickRealtimeUrl(u)).toBe(true),
  );
  test.each([
    null,
    "",
    "ws://realtime.us-west-2.platform.kick.com/connection/websocket",
    "wss://evil.com/connection/websocket",
    "wss://realtime.platform.kick.com.evil.com/connection/websocket",
    "wss://realtime.platform.kick.com/connection/websocket?x=1",
    "wss://user@realtime.platform.kick.com/connection/websocket",
  ])("rejects %p", (u) => expect(isKickRealtimeUrl(u)).toBe(false));
});

describe("createRelay", () => {
  const setup = () => {
    const up = { url: "", on: null as SocketHandlers | null, sent: [] as string[], closed: false };
    const open: OpenSocket = (url, on) => {
      Object.assign(up, { url, on });
      // Like a real socket, closing it fires its close handler.
      return { send: (d) => void up.sent.push(d), close: () => ((up.closed = true), on.close()) };
    };
    const client = { data: relayData(UPSTREAM), sent: [] as string[], closed: false };
    const ws: RelayClient = {
      data: client.data,
      send: (d) => (client.sent.push(String(d)), 1),
      close: () => void (client.closed = true),
    };
    const warnings: string[] = [];
    const relay = createRelay(open, (msg) => void warnings.push(msg));
    relay.open(ws);
    return { relay, ws, up, client, warnings };
  };

  test("opens the upstream and queues client frames until it is open", () => {
    const { relay, ws, up } = setup();
    expect(up.url).toBe(UPSTREAM);
    relay.message(ws, "connect");
    relay.message(ws, Buffer.from("subscribe"));
    expect(up.sent).toEqual([]);
    up.on?.open();
    relay.message(ws, "{}");
    expect(up.sent).toEqual(["connect", "subscribe", "{}"]);
  });

  test("pipes upstream frames to the client", () => {
    const { up, client } = setup();
    up.on?.message("frame");
    expect(client.sent).toEqual(["frame"]);
  });

  test("closing either side closes the other", () => {
    const a = setup();
    a.up.on?.open();
    a.up.on?.close();
    expect(a.client.closed).toBe(true);
    expect(a.warnings).toEqual([]);
    const b = setup();
    b.relay.close(b.ws);
    expect([b.up.closed, b.client.closed, b.warnings]).toEqual([true, false, []]);
    expect(b.ws.data.upstream).toBeNull();
  });

  test("warns when Kick closes before the upstream opens", () => {
    const { up, client, warnings } = setup();
    up.on?.close();
    expect(client.closed).toBe(true);
    expect(warnings).toEqual([`chat relay: ${UPSTREAM} closed before opening`]);
  });

  test("caps client frame size", () => expect(createRelay().maxPayloadLength).toBe(16 * 1024));

  test("drops a client that floods before the upstream opens", () => {
    const { relay, ws, client, up } = setup();
    for (let i = 0; i < 9; i++) relay.message(ws, `f${i}`);
    expect(client.closed).toBe(true);
    up.on?.open();
    expect(up.sent).toHaveLength(8);
  });
});
