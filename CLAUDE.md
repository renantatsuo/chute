# chute

Unofficial Kick.com live viewer. Two front-ends share one Kick client:

- **Web** (POC): visit `/<handle>` to watch a channel's live stream.
- **Samsung TV** (Tizen web app, `src/tv`): browse "Live now" + your channels with the remote, watch full screen.

## Commands

- `bun install` — install deps
- `bun run dev` — dev server with HMR (http://localhost:3000, `PORT` to override). TV app in a desktop browser at `/tv`.
- `bun run start` — production mode
- `bun test` / `bun test --coverage` — unit tests
- `bun check` — typecheck
- `bun run tv:build` — build the TV app into `dist/tizen` (`CHUTE_SERVER=http://host:3000` to proxy through a chute server)
- `bun run tv:package` — build + sign a `.wgt` (needs Tizen Studio's `tizen` CLI; signing profile from `TIZEN_PROFILE`, default `chute`)

## Architecture

- `src/shared/kick.ts` — Kick API access + normalization (`toChannel`, `toLiveChannel`), used by both server and TV. Takes a `Fetcher` so tests inject fakes.
- `src/shared/types.ts` — types shared by server and clients.
- `src/server/index.ts` — `Bun.serve` with HTML-import routes: `/`, `/:handle` (web), `/tv` (TV app, dev). API: `GET /api/channels/:handle`, `/api/channels/:handle/master.m3u8`, `/api/live?language=xx`. API responses send `Access-Control-Allow-Origin: *` (the packaged TV app runs from `file://`).
- `src/server/kick.ts` — server-side wrappers (browser UA to pass Cloudflare). `ChannelResult` union (`not_found` → 404, `upstream_error` → 502).
- `src/shared/player.ts` — the player both clients use: hls.js (native HLS fallback), low-latency switch, quality selection, go-live. Exposes a `PlayerState` union (`idle` / `native` / `hls`; only `hls` has renditions and latency).
- `src/shared/playback.ts` — pure rules: latency targets, rendition labels/picking, saved prefs (`chute.player` in localStorage: `{ lowLatency, quality: "auto" | height }`).
- `src/client/app.ts` — web client: polls every 30s. `controls.ts` is the custom player bar (the `<video>` has no native controls).
- `src/tv/` — TV app. `app.ts` wires screens (home / watch) and remote keys; pure logic lives in `keys.ts` (key codes → actions), `nav.ts` (spatial focus), `saved.ts` (recent channels in localStorage), `source.ts` (direct vs proxy data source), `controls.ts` (watch-overlay controls: labels, ◀ ▶ focus, quality cycling), `ui.ts` (DOM rendering). `config.xml` is the Tizen manifest.
- `scripts/build-tv.ts` — bundles `src/tv/app.ts` as an IIFE, downlevels to ES2017 with `tsc`, writes `index.html`/`styles.css`/`config.xml`/generated `icon.png` (`scripts/icon.ts`).

## Gotchas

- Kick's HLS master playlist (AWS IVS) is usually served **without CORS headers** (25 of 27 live channels tested on 2026-11-02 lacked `access-control-allow-origin`), so the server proxies it at `GET /api/channels/:handle/master.m3u8`. Variant playlists, segments and subtitles are absolute URLs that do send `access-control-allow-origin: *`, so the browser fetches those directly — only the master goes through us.
- Upstream `playback_url` carries a fresh signed token per call, so the server never sends it to the web client; the client plays the stable proxy URL. The TV app in direct mode plays it as-is, and tracks the *slug* being played (not the URL) so 30s polls don't restart playback.
- The master is fetched from the server's IP (IVS embeds `USER-IP`). Fine locally; worth checking if deployed remotely. TV direct mode fetches it from the TV itself.
- **Kick latency/HLS shape** (checked 2026-11-02): IVS media playlists have 2s segments but `#EXT-X-TARGETDURATION:6`, no LL-HLS `EXT-X-PART`s (only IVS's own `#EXT-X-PREFETCH`, which hls.js ignores). So hls.js `lowLatencyMode` does nothing for loading, and `liveSyncDurationCount` steps are 6s (the old `liveSyncDurationCount: 2` meant ~12s behind). Set latency in seconds (`liveSyncDuration` / `hls.targetLatency`). hls.js clamps `liveSyncPosition` to `edge - targetduration` (6s), so go-live/start land ~6s behind and the 1.5× catch-up rate (gated by `config.lowLatencyMode`) closes the rest. Measured in Chrome: ~2.3s low latency, ~12s standard.
- `hls.latency` only updates on `timeupdate`, so it's stale while paused — resume decisions use `hls.liveSyncPosition` (age-adjusted) instead, and `PlayerState.latency` is null while paused.
- On a fatal player error the client tears down and retries after 5s (never immediately — that caused a tight request loop).
- Web video starts muted (autoplay policy); TVs have no such policy, so the TV app plays with sound.
- **TV data source** (`resolveSourceConfig`): baked-in `<meta name="chute-server">` → proxy via that server; page served over http(s) (`/tv`) → proxy via same origin; `file://` (packaged) → call kick.com directly. Direct mode relies on the Tizen runtime not enforcing CORS for packaged apps (`<access origin="*">` in `config.xml`) — Kick sends no CORS headers. **Verified on a real TV** (Samsung S92D, Tizen 9.0 / Chromium 120, 2026-11-02): Kick API, live listing and playback all work directly. If some other TV blocks it, rebuild with `CHUTE_SERVER`.
- TV watch overlay: the first arrow/OK press only reveals it (so OK never fires an unseen control); Back always goes home. It stays up while paused.
- **TV player prefers hls.js** whenever MSE exists. Headless Chrome 156 claims native HLS (`canPlayType` → "maybe") but fails Kick streams with `MEDIA_ERR_SRC_NOT_SUPPORTED`; hls.js is the verified path.
- **Old TVs**: Tizen 4.0 (2018) = Chromium 56. Bun doesn't lower syntax (its own runtime helpers use `??=`), so the build downlevels with `tsc --target es2017`. Runtime APIs are *not* polyfilled — in `src/tv` avoid e.g. `replaceChildren` (Chrome 86), `Array.prototype.at` (92), CSS grid (57), flex `gap` (84), `inset` (87), `aspect-ratio` (88).
- On Tizen, `video.videoWidth/videoHeight` report 852×480 even while hls.js is loading and playing the 1080p60 level (confirmed via `hls.loadLevel` and `streamController.fragPlaying`). Don't use them to judge quality on the TV; check hls.js state instead.
- **Debugging on the TV:** `sdb -s <tv> shell 0 debug ChuteKick0.chute` prints a DevTools port; `sdb forward tcp:9444 tcp:<port>` then exposes it at `http://127.0.0.1:9444/json/list` for CDP. Video is drawn on a hardware plane, so DevTools screenshots of the watch screen are black.
- If `sdb connect <tv-ip>` keeps failing while the TV is in Developer Mode (seen after the local sdb server crashed), the TV is usually fine: restart the TV and quit Tizen Studio so only one sdb server runs.
- Kick's v2 channel `livestream.thumbnail.url` returns 403/missing; only `web.kick.com/api/v1/livestreams` thumbnails work, so saved-channel cards borrow them from the live listing.
- Some channels in the live listing 404 on `api/v2/channels/:slug` (restricted channels) — the TV shows "Channel not found." for those.
- The `/tv` route shadows a Kick channel literally named `tv` on the web viewer.

## Conventions

- Bun only (no Node/npm/vite/express). No `console.*` — use `src/server/logger.ts` on the server.
- No `any`; prefer discriminated unions for results.
- DOM tests use happy-dom, registered per test file (`GlobalRegistrator.register()` in `beforeAll`) so server tests keep Bun's own `fetch`/`Response`.
