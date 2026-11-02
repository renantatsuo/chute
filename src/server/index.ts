import index from "../client/index.html";
import tv from "../tv/index.html";
import type { ChannelError } from "../shared/types";
import { fetchChannel, fetchLive, fetchMasterPlaylist } from "./kick";
import { logger } from "./logger";

const STATUS: Record<ChannelError, number> = { not_found: 404, upstream_error: 502 };

// The packaged TV app runs from file://, so API responses must be readable cross-origin.
const API_HEADERS = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    "/api/channels/:handle": {
      GET: async (req) => {
        const result = await fetchChannel(req.params.handle);
        if (!result.ok) logger.warn(`channel ${req.params.handle}: ${result.error}`);
        return Response.json(result, { status: result.ok ? 200 : STATUS[result.error], headers: API_HEADERS });
      },
    },
    "/api/channels/:handle/master.m3u8": {
      GET: async (req) => {
        const result = await fetchMasterPlaylist(req.params.handle);
        if (!result.ok) {
          logger.warn(`playlist ${req.params.handle}: ${result.error}`);
          return new Response(null, { status: STATUS[result.error], headers: API_HEADERS });
        }
        return new Response(result.playlist, {
          headers: { ...API_HEADERS, "Content-Type": "application/vnd.apple.mpegurl" },
        });
      },
    },
    "/api/live": {
      GET: async (req) => {
        const result = await fetchLive(new URL(req.url).searchParams.get("language"));
        if (!result.ok) logger.warn(`live: ${result.error}`);
        return Response.json(result, { status: result.ok ? 200 : STATUS[result.error], headers: API_HEADERS });
      },
    },
    // TV app in a desktop browser (arrow keys / Enter / Esc) for development; uses this server as its API.
    "/tv": tv,
    "/": index,
    "/:handle": index,
  },
  development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
});

logger.info(`chute listening on ${server.url}`);
