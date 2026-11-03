# chute

Watch [Kick](https://kick.com) live streams on a **Samsung TV** or in your **browser**: just the stream, with a low-latency mode and quality control.

> [!NOTE]
> chute is unofficial and not affiliated with Kick. It uses Kick's public, undocumented web endpoints, which can change without notice.

- **Samsung TV app:** browse **Live now** (top channels in your TV's language) and **Your channels** (recently watched) with the remote, then watch full screen. Runs on Tizen 4.0+ (2018 and newer Samsung TVs).
- **Web viewer:** open `http://localhost:3000/<channel>` to watch any channel.

## Quick start

### Web viewer

Download the binary for your platform from [Releases](https://github.com/renantatsuo/chute/releases), run it, and open `http://localhost:3000/<channel>`:

```sh
chmod +x chute-darwin-arm64 && ./chute-darwin-arm64   # or chute-linux-x64, chute-windows-x64.exe, …
```

On macOS, if Gatekeeper blocks the binary, run `xattr -d com.apple.quarantine chute-darwin-arm64` first.

Or run it from source with [Bun](https://bun.sh) 1.4.4+:

```sh
git clone https://github.com/renantatsuo/chute && cd chute
bun install
bun run start
```

### Samsung TV

Installing an app on a Samsung TV outside the store needs Samsung's (free) Tizen Studio and Developer Mode on the TV. One-time setup:

1. Install [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html) with the **TV extension** and **Samsung Certificate Extension**. Add `tizen-studio/tools` and `tizen-studio/tools/ide/bin` to your `PATH` (they provide `sdb` and `tizen`).
2. On the TV, open **Apps**, press `1` `2` `3` `4` `5` on the remote, turn **Developer mode** on, enter your computer's IP address and restart the TV.
3. In Tizen Studio's **Certificate Manager**, create a **Samsung** certificate profile named `chute`. When asked for the TV's DUID, connect to the TV (Device Manager, or `sdb connect <tv-ip>`) and let it read the DUID. This is what allows the TV to run an app you signed.

Then, from a clone of this repo (with Bun installed):

```sh
bun install
bun run tv:install <tv-ip>     # build, sign and install, e.g. bun run tv:install 192.168.1.20
```

**chute** shows up in the TV's Apps list. Run the same command again to update it.

<details>
<summary>Without Bun: install the prebuilt app</summary>

Download `chute-tizen.zip` from [Releases](https://github.com/renantatsuo/chute/releases), unzip it into a folder (e.g. `chute-tizen/`), then sign and install it with your certificate profile:

```sh
tizen package -t wgt -s chute -- chute-tizen
sdb connect <tv-ip>
tizen install -n chute.wgt -s <tv-ip>:26101 -- chute-tizen
```

</details>

## Using the TV app

| Remote key | Home | Watching |
| --- | --- | --- |
| Arrows | Move between channels / search | Show the overlay; then ◀ ▶ pick a control |
| OK | Watch / start typing in search | Show the overlay; then use the focused control |
| Back | Exit the app | Back to home |
| CH ▲ / CH ▼ | — | Next / previous channel in the row you came from |
| Play / Pause | — | Pause / resume |
| Red | Remove from Your channels | — |

The watch overlay has **Pause/Play**, **LIVE** (shows the delay; jumps back to live when you've fallen behind), **Quality** (OK cycles Auto → 1080p60 → … → Auto) and **Low latency** (on/off). Quality and low-latency choices are remembered.

**Chat** (read-only, Kick + 7TV emotes) opens in a side panel with the **Green** button or the **Chat** control in the watch overlay, and stays open across channels until you turn it off. Kick's chat server turns away most apps, so without a chute server chat may stay on "Reconnecting…"; building with `CHUTE_SERVER` (below) routes it through the server, which works.

By default the app talks to Kick directly from the TV (tested on a 2024 Samsung S92D, Tizen 9.0). If your TV shows **"Couldn't reach Kick"**, run the chute server on a machine on your network and build the app to go through it:

```sh
bun run start                                                   # on that machine
CHUTE_SERVER=http://192.168.1.50:3000 bun run tv:install <tv-ip>
```

## Using the web viewer

Open `http://localhost:3000/<channel>`, or type a channel in the search box. The player bar has play/pause, volume, a **LIVE** button with the current delay (click to catch up), a **Low latency** switch, a **quality** menu and full screen. Shortcuts: `Space`/`K` play/pause, `M` mute, `F` full screen. Video starts muted (browser autoplay rules).

**Low latency** is on by default: it aims for about **3s** behind live (vs **12s** with it off) and plays at up to 1.5× to catch up after a stall or pause. It's a little more likely to rebuffer on a slow connection; turn it off if that happens.

**Chat** (read-only) sits beside the video, or below it on narrow screens, with Kick and [7TV](https://7tv.app) emotes, reply context, and moderator-deleted messages hidden. Scroll up to read back; **Jump to latest** brings you back. **Hide chat** / **Show chat** (under the video) is remembered. Chat connects through the chute server, so it needs `bun run dev`/`start` running, not just the static page.

The server is meant for personal use on your machine or home network: it has no accounts or rate limiting, and Kick ties stream playlists to the IP that requested them, so hosting it far from your viewers may not work.

## Configuration

| Variable | Used by | Default | Description |
| --- | --- | --- | --- |
| `PORT` | server | `3000` | Port the server listens on (all interfaces). |
| `CHUTE_SERVER` | `tv:build`, `tv:package`, `tv:install` | unset | Build the TV app to use this chute server instead of calling Kick directly. |
| `TIZEN_PROFILE` | `tv:package`, `tv:install` | `chute` | Tizen Studio certificate profile used to sign the app. |

## Troubleshooting

- **"Channel not found." for a channel that's live:** some channels are restricted by Kick and can't be loaded outside kick.com.
- **`sdb connect` keeps failing while the TV is in Developer Mode:** restart the TV and quit Tizen Studio so only one `sdb` server is running.
- **The app won't install or launch ("certificate" errors):** the certificate profile must include your TV's DUID; recreate it in Certificate Manager with the TV connected.
- **The TV app shows "Couldn't reach Kick":** build it with `CHUTE_SERVER` (see [Using the TV app](#using-the-tv-app)).

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the dev setup.

## License

[MIT](LICENSE)
