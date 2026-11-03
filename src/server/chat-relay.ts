import type { ServerWebSocket } from "bun";
import { browserSocket, type OpenSocket, type Socket } from "../shared/chat-client";

/**
 * Websocket relay for Kick chat. Kick's Centrifugo server only accepts an `Origin` of kick.com (or none),
 * and browsers always send their own, so web clients connect here and we pipe frames to Kick without one.
 * The client still negotiates and fetches its guest token itself (those endpoints allow any origin).
 * Only Kick's realtime hosts are accepted as upstreams, so this is not an open proxy.
 */

const UPSTREAM_RE = /^wss:\/\/realtime(\.[a-z0-9-]+)*\.platform\.kick\.com\/connection\/websocket$/;
/** Frames a client may send before the upstream opens (connect + subscribe need two). */
const MAX_QUEUED = 8;

export const isKickRealtimeUrl = (url: string | null): url is string => url !== null && UPSTREAM_RE.test(url);

export type RelayData = { upstreamUrl: string; upstream: Socket | null; ready: boolean; queue: string[] };
export type RelayClient = Pick<ServerWebSocket<RelayData>, "data" | "send" | "close">;

export const relayData = (upstreamUrl: string): RelayData => ({ upstreamUrl, upstream: null, ready: false, queue: [] });

export const createRelay = (openUpstream: OpenSocket = browserSocket) => ({
  data: {} as RelayData,
  open(ws: RelayClient): void {
    const upstream = openUpstream(ws.data.upstreamUrl, {
      open: () => {
        ws.data.ready = true;
        for (const frame of ws.data.queue.splice(0)) upstream.send(frame);
      },
      message: (frame) => void ws.send(frame),
      close: () => ws.close(),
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
    ws.data.upstream?.close();
    ws.data.upstream = null;
  },
});
