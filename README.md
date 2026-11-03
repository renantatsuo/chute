# chute

Unofficial [Kick](https://kick.com) live viewer for the browser and Samsung TVs. Not affiliated with Kick.

## Samsung TV app

A small Tizen web app: browse **Live now** (top channels in your TV's language) and **Your channels** (recently watched), then watch full screen.

| Remote key | Home | Watching |
| --- | --- | --- |
| Arrows | Move between channels / search | Show the overlay; then ◀ ▶ pick a control |
| OK | Watch / start typing in search | Show the overlay; then use the focused control |
| Back | Exit app | Back to home |
| CH ▲ / CH ▼ | — | Next / previous channel in the row you came from |
| Play / Pause | — | Pause / resume |
| Red | Remove from Your channels | — |

The watch overlay has **Pause/Play**, **LIVE** (shows the delay; jumps back to live when you've fallen behind), **Quality** (OK cycles Auto → 1080p60 → … → Auto) and **Low latency** (on/off). Quality and low-latency choices are remembered.

Works on Tizen 4.0+ (2018 and newer Samsung TVs). Tested on a Samsung S92D (2024, Tizen 9.0).

### Build

```sh
bun install
bun run tv:build        # → dist/tizen
```

By default the app talks to Kick directly from the TV (verified working on a 2024 Samsung). If your TV refuses those requests (the screen says "Couldn't reach Kick"), run the chute server somewhere on your network and point the app at it:

```sh
bun run start                                         # on a machine on your LAN
CHUTE_SERVER=http://192.168.1.50:3000 bun run tv:build
```

### Install on the TV (developer mode)

One-time setup:

1. Install [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html) with the **TV extension** and **Samsung Certificate Extension**, and add `tizen-studio/tools/ide/bin` and `tizen-studio/tools` to your `PATH`.
2. In Tizen Studio's Certificate Manager, create a **Samsung** certificate profile named `chute` (or set `TIZEN_PROFILE`). Add the TV's DUID when asked; this lets the TV run your signed app.
3. On the TV: open **Apps**, press `1 2 3 4 5` on the remote, turn **Developer mode** on, enter your computer's IP and restart the TV.

Then, each time:

```sh
bun run tv:package                       # build + sign → dist/tizen/chute.wgt
sdb connect <tv-ip>
tizen install -n chute.wgt -t "$(sdb devices | awk 'NR==2 {print $3}')" -- dist/tizen
```

The app appears as **chute** in the TV's Apps list.

### Develop

```sh
bun run dev        # open http://localhost:3000/tv
```

Use the arrow keys, Enter, Esc (Back), Page Up/Down (CH ▲/▼), Space (Play/Pause) and Delete (Red). In the browser the app uses the dev server as its API.

## Web viewer

`bun run dev`, then open `http://localhost:3000/<channel>`.

The player bar has play/pause, mute/volume, a **LIVE** button with the current delay (click to catch up), a **Low latency** switch, a **quality** menu and full screen. Shortcuts: `Space`/`K` play/pause, `M` mute, `F` full screen. Quality and low-latency choices are remembered per browser.

### Low-latency mode

On by default. It aims for **3s** behind the live edge (vs **12s** with it off) and plays at up to 1.5× to catch up after a stall or a pause. It's a little more likely to rebuffer on a slow connection; turn it off if that happens. Resuming after a long pause always rejoins live.
