import type { ServerWebSocket } from "bun";
import { browserSocket, type OpenSocket, type Socket } from "../shared/chat-client";
import { logger } from "./logger";

/**
 * Websocket relay for Kick chat. Kick's Centrifugo server only accepts an `Origin` of kick.com (or none),
 * and browsers always send their own, so web clients connect here and we pipe frames to Kick without one.
 * The client still negotiates and fetches its guest token itself (those endpoints allow any origin).
 * Only Kick's realtime hosts are accepted as upstreams, so this is not an open proxy.
 */

const UPSTREAM_RE = /^wss:\/\/realtime(\.[a-z0-9-]+)*\.platform\.kick\.com\/connection\/websocket$/;
/** Frames a client may send before the upstream opens (connect + subscribe need two). */
const MAX_QUEUED = 8;
/** Clients only send connect/subscribe/refresh commands and pongs; anything bigger is not a chat client. */
export const MAX_CLIENT_FRAME = 16 * 1024;

export const isKickRealtimeUrl = (url: string | null): url is string => url !== null && UPSTREAM_RE.test(url);

export type RelayData = { upstreamUrl: string; upstream: Socket | null; ready: boolean; queue: string[] };
export type RelayClient = Pick<ServerWebSocket<RelayData>, "data" | "send" | "close">;

export const relayData = (upstreamUrl: string): RelayData => ({ upstreamUrl, upstream: null, ready: false, queue: [] });

export const createRelay = (openUpstream: OpenSocket = browserSocket, warn: (msg: string) => void = logger.warn) => ({
  data: {} as RelayData,
  maxPayloadLength: MAX_CLIENT_FRAME,
  open(ws: RelayClient): void {
    const upstream = openUpstream(ws.data.upstreamUrl, {
      open: () => {
        ws.data.ready = true;
        for (const frame of ws.data.queue.splice(0)) upstream.send(frame);
      },
      message: (frame) => void ws.send(frame),
      close: () => {
        if (ws.data.upstream !== upstream) return; // the client left first
        // Kick refusing the handshake (e.g. an Origin header) or an outage; normal closes happen after open.
        if (!ws.data.ready) warn(`chat relay: ${ws.data.upstreamUrl} closed before opening`);
        ws.close();
      },
    });
    ws.data.upstream = upstream;
  },
  message(ws: RelayClient, message: string | Buffer): void {
    const frame = typeof message === "string" ? message : message.toString();
    if (ws.data.ready) ws.data.upstream?.send(frame);
    else if (ws.data.queue.length < MAX_QUEUED) ws.data.queue.push(frame);
    else ws.close();
  },
  close(ws: RelayClient): void {
    const upstream = ws.data.upstream;
    ws.data.upstream = null;
    upstream?.close();
  },
});
