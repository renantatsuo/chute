This is chute, an unofficial Kick.com live viewer written in TypeScript on Bun. One Kick client (`src/shared`) feeds two front-ends: a web viewer at `/<handle>` served by a small Bun server, and a Samsung TV (Tizen) web app in `src/tv` that browses "Live now" + recently watched channels with the remote and plays full screen. User docs are in `README.md`; contributor docs in `CONTRIBUTING.md`.

## Building and Running

- `bun install` — install deps
- `bun run dev` — dev server with HMR at http://localhost:3000 (`PORT` to override). Web viewer at `/<handle>`, TV app in a desktop browser at `/tv` (Esc = Back, Page Up/Down = CH ▲/▼, Delete = Red).
- `bun run start` — server in production mode
- `bun run build` — standalone server binary at `dist/chute` (`bun build --compile`; the release workflow cross-compiles it per platform)
- `bun run tv:build` — TV app into `dist/tizen`. `CHUTE_SERVER=http://host:3000` bakes in a chute server to proxy through.
- `bun run tv:package` / `bun run tv:install <tv-ip>` — also sign a `.wgt` (and install it over `sdb`). Need Tizen Studio's `tizen`/`sdb` on `PATH`; signing profile from `TIZEN_PROFILE` (default `chute`). Can't be exercised without a TV.

## Testing

- `bun run typecheck` (`bun check`) and `bun test` must pass; run `bun run tv:build` too when touching `src/tv`, `src/shared` or `scripts`. CI runs all of these plus `bun run build`.
- Single file / filter: `bun test src/shared/player.test.ts -t "low latency"`.
- Tests sit next to the code as `*.test.ts`. Add to the existing file for the module you change.
- Never hit the network: inject a `Fetcher` built with `fakeFetch(...)` (`src/shared/fake-fetch.ts`) and reuse the Kick payloads in `src/shared/fixtures.ts`. `player.test.ts` swaps hls.js for a `FakeHls`.
- DOM tests use happy-dom registered per file (`GlobalRegistrator.register()` in `beforeAll`), so server tests keep Bun's own `fetch`/`Response`.

## Code Architecture

- `src/shared/kick.ts` — Kick API access + normalization (`toChannel`, `toLiveChannel`), used by server and TV. Takes a `Fetcher`.
- `src/shared/types.ts` — types shared by server and clients (`Channel`, `LiveChannel`, `ChannelResult`, `LiveResult`).
- `src/shared/player.ts` — the player both clients use: hls.js (native HLS fallback), low-latency switch, quality selection, go-live. Exposes a `PlayerState` union (`idle` / `native` / `hls`; only `hls` has renditions and latency).
- `src/shared/playback.ts` — pure rules: latency targets, rendition labels/picking, saved prefs (`chute.player` in localStorage: `{ lowLatency, quality: "auto" | height }`).
- `src/shared/chat.ts` (frame parsing, tokenizing), `chat-client.ts` (negotiate + guest token + socket, token refresh, backoff from 5s), `emotes.ts` (7TV) — live chat, read-only.
- `src/server/index.ts` — `Bun.serve` with HTML-import routes `/`, `/:handle` (web), `/tv` (TV app, dev) and the API: `GET /api/channels/:handle`, `/api/channels/:handle/master.m3u8`, `/api/live?language=xx`, and the chat websocket relay `/api/chat/socket?upstream=<wss>` (`src/server/chat-relay.ts`). API responses send `Access-Control-Allow-Origin: *` (the packaged TV app runs from `file://`).
- `src/server/kick.ts` — server-side wrappers (browser UA to pass Cloudflare). `ChannelResult` errors map `not_found` → 404, `upstream_error` → 502. `src/server/logger.ts` is the logger.
- `src/client/` — web viewer. `app.ts` polls every 30s; `controls.ts` is the custom player bar (the `<video>` has no native controls). `chat.ts` (chat panel + `joinChat`) is also used by the TV app. Web chat can be hidden (`chute.chat` = `"0"`), which also disconnects it.
- `src/tv/` — TV app. `app.ts` wires screens (home / watch) and remote keys. Pure logic: `keys.ts` (key codes → actions), `nav.ts` (spatial focus), `saved.ts` (recent channels, `chute.saved` in localStorage), `source.ts` (direct vs proxy data source), `controls.ts` (overlay controls: labels, ◀ ▶ focus, quality cycling, chat toggle). `ui.ts` renders DOM. `config.xml` is the Tizen manifest (its version is replaced with `package.json`'s at build).
- `scripts/build-tv.ts` — bundles `src/tv/app.ts` as an IIFE, downlevels to ES2017 with `tsc` (run through Bun, so no Node needed), writes `index.html`/`styles.css`/`config.xml`/generated `icon.png` (`scripts/icon.ts`).

## Important Development Notes

1. **Bun only** — no Node/npm/Vite/Express. No `console.*`: use `src/server/logger.ts` on the server.
2. **No `any`**; model results and states as discriminated unions.
3. **Keep logic pure and tested**; `app.ts` files only wire DOM, timers and the player.
4. **`src/tv` must run on Chromium 56** (Tizen 4.0, 2018 TVs). The build lowers syntax but does not polyfill APIs: avoid e.g. `replaceChildren` (Chrome 86), `Array.prototype.at` (92), CSS grid (57), flex `gap` (84), `inset` (87), `aspect-ratio` (88).
5. **Never retry immediately** after a fatal player or API error; both clients wait 5s (an immediate retry caused a tight request loop).
6. **Be honest about verification** — TV-only behaviour can't be confirmed in a desktop browser; say what you checked and where.

## Kick and HLS Behaviour

- Kick's HLS master playlist (AWS IVS) is usually served **without CORS headers** (25 of 27 live channels on 2026-11-02), so the server proxies it at `/api/channels/:handle/master.m3u8`. Variant playlists, segments and subtitles are absolute URLs that do send `access-control-allow-origin: *`, so the browser fetches those directly.
- Upstream `playback_url` carries a fresh signed token per call, so the server never sends it to the web client; the client plays the stable proxy URL. The TV in direct mode plays it as-is and tracks the *slug* being played (not the URL) so 30s polls don't restart playback.
- The master is fetched from the server's IP (IVS embeds `USER-IP`), so a remotely hosted server may not work for viewers elsewhere. TV direct mode fetches it from the TV itself.
- **Latency** (checked 2026-11-02): IVS media playlists have 2s segments but `#EXT-X-TARGETDURATION:6` and no LL-HLS `EXT-X-PART`s (only IVS's `#EXT-X-PREFETCH`, which hls.js ignores). So hls.js `lowLatencyMode` does nothing for loading and `liveSyncDurationCount` steps are 6s; set latency in seconds (`liveSyncDuration` / `hls.targetLatency`). hls.js clamps `liveSyncPosition` to `edge - targetduration` (6s), so go-live lands ~6s behind and the 1.5× catch-up rate (gated by `config.lowLatencyMode`) closes the rest. Measured in Chrome: ~2.3s low latency, ~12s standard.
- `hls.latency` only updates on `timeupdate`, so it's stale while paused: resume decisions use `hls.liveSyncPosition` (age-adjusted), and `PlayerState.latency` is null while paused.
- Kick's v2 channel `livestream.thumbnail.url` is 403/missing; only `web.kick.com/api/v1/livestreams` thumbnails work, so saved-channel cards borrow them from the live listing.
- Some channels in the live listing 404 on `api/v2/channels/:slug` (restricted); they show "Channel not found."
- The `/tv` route shadows a Kick channel literally named `tv` on the web viewer.

## Kick Chat Behaviour (checked 2026-11-03)

- Kick revoked its public Pusher key (~2026-10-17); every old key now fails with `4001 App key not in this cluster`. kick.com negotiates instead: `POST web.kick.com/api/v1/realtime/connection` (we accept only `centrifugo`) returns a `wss://realtime.<region>.platform.kick.com/connection/websocket` URL; `POST …/realtime/auth/connection {client_id}` returns a guest JWT (45 min, no login). Both endpoints allow any `Origin` (CORS reflected).
- Centrifugo JSON protocol: `connect {token}`, `subscribe {channel: "chatrooms.<chatroom.id>.v2"}` (public, no channel token). `{}` is a ping (answer `{}`); one frame can hold several newline-separated replies. Publications carry Kick's Pusher-era `{event, data}` with `data` a JSON string.
- The connect reply has `expires: true, ttl: 2699`. `connectChat` sends `refresh {token}` (new guest token for the **same** `client_id`) a minute before expiry, so the socket never drops; verified live through the relay. Reconnects back off 5s → 10s → 20s → 40s → 60s, reset on connect.
- Replies are `type: "reply"` with `metadata.original_sender` / `original_message` — an object on the socket, a JSON **string** in history. `MessageDeletedEvent` is mostly AI moderation (`aiModerated`, `violatedRules`); the view hides deleted content. Role badges (mod/vip/sub) are v1 `badges` with no image URL (`badges_v2` are level/cosmetic), so chute shows none.
- `createChatView` batches live lines into one DOM update per animation frame (busy rooms run ~5–30 msg/s); a background tab keeps only the newest `max` pending. With a `jump` button (web) it holds up to 4× `max` lines while the reader is scrolled up.
- The websocket **rejects any `Origin` except kick.com** (or none), so browsers can't connect directly; the web client goes through the server relay, which only accepts Kick realtime hosts as upstreams.
- 7TV keys Kick channels by `user_id` (not channel `id`); many big Kick channels have no 7TV set. **No BTTV:** it has no Kick channel sets, its globals were used 0 times in ~8.8k sampled messages, and 7TV's own extension loads only 7TV on Kick (`setPlatform("KICK", ["7TV"])`; Twitch gets 7TV+FFZ+BTTV).
- TV chat (`chatSocketFor` in `src/tv/source.ts`): proxy mode uses the server relay; direct mode connects straight to Kick, which only works if the Tizen runtime sends **no** `Origin` for packaged apps — `null`, `file://` and `app://…` are all rejected (tested from Bun, 2026-11-03). Not verified on a TV. Desktop `/tv` (proxy) verified in Chrome.
- The TV panel never scrolls: `.chat-list` is a `flex-end` column with `overflow: hidden`, so older lines clip off the top, and it keeps 40 lines (web: 150). Green / `C` toggles it; `chute.chat` = `"1"` remembers it.

## TV App Behaviour

- **Data source** (`resolveSourceConfig`): baked-in `<meta name="chute-server">` → proxy via that server; page served over http(s) (`/tv`) → proxy via same origin; `file://` (packaged) → call kick.com directly. Direct mode relies on the Tizen runtime not enforcing CORS for packaged apps (`<access origin="*">` in `config.xml`); Kick sends no CORS headers. Verified on a Samsung S92D (Tizen 9.0 / Chromium 120, 2026-11-02).
- **Prefers hls.js** whenever MSE exists. Headless Chrome 156 claims native HLS (`canPlayType` → "maybe") but fails Kick streams with `MEDIA_ERR_SRC_NOT_SUPPORTED`.
- Web video starts muted (autoplay policy); the TV plays with sound.
- Watch overlay: the first arrow/OK press only reveals it (so OK never fires an unseen control); Back always goes home; it stays up while paused.
- On Tizen, `video.videoWidth/videoHeight` report 852×480 even while hls.js plays 1080p60. Judge quality from hls.js state (`hls.loadLevel`, `streamController.fragPlaying`), not the element.

## Working With a Real TV

- DevTools: `sdb -s <tv> shell 0 debug ChuteKick0.chute` prints a port; `sdb forward tcp:9444 tcp:<port>` exposes CDP at `http://127.0.0.1:9444/json/list`. Video is on a hardware plane, so screenshots of the watch screen are black.
- If `sdb connect <tv-ip>` keeps failing while the TV is in Developer Mode (seen after the local sdb server crashed), restart the TV and quit Tizen Studio so only one sdb server runs.
