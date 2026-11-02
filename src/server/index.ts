import index from "../client/index.html";
import type { ChannelError } from "../shared/types";
import { fetchChannel, fetchMasterPlaylist } from "./kick";
import { logger } from "./logger";

const STATUS: Record<ChannelError, number> = { not_found: 404, upstream_error: 502 };

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    "/api/channels/:handle": {
      GET: async (req) => {
        const result = await fetchChannel(req.params.handle);
        if (!result.ok) logger.warn(`channel ${req.params.handle}: ${result.error}`);
        return Response.json(result, {
          status: result.ok ? 200 : STATUS[result.error],
          headers: { "Cache-Control": "no-store" },
        });
      },
    },
    "/api/channels/:handle/master.m3u8": {
      GET: async (req) => {
        const result = await fetchMasterPlaylist(req.params.handle);
        if (!result.ok) {
          logger.warn(`playlist ${req.params.handle}: ${result.error}`);
          return new Response(null, { status: STATUS[result.error] });
        }
        return new Response(result.playlist, {
          headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" },
        });
      },
    },
    "/": index,
    "/:handle": index,
  },
  development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
});

logger.info(`chute listening on ${server.url}`);
