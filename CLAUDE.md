# chute

Unofficial Kick.com live viewer (POC). Visit `/<handle>` to watch a channel's live stream.

## Commands

- `bun install` — install deps
- `bun run dev` — dev server with HMR (http://localhost:3000, `PORT` to override)
- `bun run start` — production mode
- `bun test` / `bun test --coverage` — unit tests
- `bun check` — typecheck

## Architecture

- `src/server/index.ts` — `Bun.serve` with HTML-import routes: `/` and `/:handle` serve the SPA; `GET /api/channels/:handle` proxies Kick.
- `src/server/kick.ts` — fetches `https://kick.com/api/v2/channels/:handle` (browser UA to pass Cloudflare) and normalizes to `Channel`. Returns a `ChannelResult` union (`not_found` → 404, `upstream_error` → 502).
- `src/shared/types.ts` — types shared by server and client.
- `src/client/app.ts` — plain TS + hls.js (native HLS on Safari). Polls the API every 30s to refresh metadata and detect live/offline transitions.

## Gotchas

- Kick's HLS master playlist (AWS IVS) is usually served **without CORS headers** (25 of 27 live channels tested on 2026-11-02 lacked `access-control-allow-origin`), so the server proxies it at `GET /api/channels/:handle/master.m3u8`. Variant playlists, segments and subtitles are absolute URLs that do send `access-control-allow-origin: *`, so the browser fetches those directly — only the master goes through us.
- Upstream `playback_url` carries a fresh signed token per call, so it's never sent to the client; the client plays the stable proxy URL.
- The master is fetched from the server's IP (IVS embeds `USER-IP`). Fine locally; worth checking if deployed remotely.
- On a fatal hls.js error the client tears down and retries after 5s (never immediately — that caused a tight request loop).
- Video starts muted (autoplay policy); user unmutes via controls.

## Conventions

- Bun only (no Node/npm/vite/express). No `console.*` on the server — use `src/server/logger.ts`.
- No `any`; prefer discriminated unions for results.
