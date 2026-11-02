import Hls from "hls.js";
import type { Channel, ChannelError, ChannelResult } from "../shared/types";
import { formatViewers, handleFromPath } from "./format";

const POLL_MS = 30_000;
const RETRY_MS = 5_000;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const video = $<HTMLVideoElement>("player");
const overlay = $<HTMLDivElement>("overlay");
const search = $<HTMLFormElement>("search");
const ui = {
  info: $<HTMLElement>("info"),
  avatar: $<HTMLImageElement>("avatar"),
  title: $<HTMLHeadingElement>("title"),
  username: $<HTMLElement>("username"),
  category: $<HTMLElement>("category"),
  live: $<HTMLElement>("live"),
};

let hls: Hls | null = null;
let currentSource: string | null = null;

const showOverlay = (message: string, background?: string | null): void => {
  overlay.textContent = message;
  overlay.style.backgroundImage = background ? `linear-gradient(#000a, #000a), url("${background}")` : "";
  overlay.hidden = false;
};

const stop = (): void => {
  hls?.destroy();
  hls = null;
  currentSource = null;
  video.removeAttribute("src");
  video.load();
};

const play = (src: string): void => {
  if (src === currentSource) return;
  stop();
  currentSource = src;
  overlay.hidden = true;

  if (Hls.isSupported()) {
    hls = new Hls({ lowLatencyMode: true, liveSyncDurationCount: 2 });
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return;
      // Token expired or stream ended: tear down and retry after a pause (never in a tight loop).
      stop();
      showOverlay("Stream interrupted. Reconnecting…");
      setTimeout(() => void refresh(), RETRY_MS);
    });
    hls.loadSource(src);
    hls.attachMedia(video);
  } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = src; // Safari: native HLS
  } else {
    showOverlay("Your browser can't play HLS streams.");
    return;
  }
  void video.play().catch(() => undefined); // muted autoplay; user can unmute via controls
};

const render = (channel: Channel): void => {
  const { stream } = channel;
  document.title = `${channel.username} · chute`;
  ui.info.hidden = false;
  ui.avatar.src = channel.avatarUrl ?? "";
  ui.username.textContent = channel.username;
  ui.title.textContent = stream?.title ?? "Offline";
  ui.category.hidden = !stream?.category;
  ui.category.textContent = stream?.category ?? "";
  ui.live.hidden = !stream;
  ui.live.textContent = stream ? `LIVE · ${formatViewers(stream.viewers)}` : "";

  if (stream) play(`/api/channels/${encodeURIComponent(channel.slug)}/master.m3u8`);
  else {
    stop();
    showOverlay(`${channel.username} is offline.`, channel.avatarUrl);
  }
};

const ERRORS: Record<ChannelError, string> = {
  not_found: "Channel not found.",
  upstream_error: "Couldn't reach Kick. Retrying…",
};

const handle = handleFromPath(location.pathname);

const refresh = async (): Promise<void> => {
  if (!handle) return;
  const result = await fetch(`/api/channels/${encodeURIComponent(handle)}`)
    .then((r) => r.json() as Promise<ChannelResult>)
    .catch((): ChannelResult => ({ ok: false, error: "upstream_error" }));

  if (result.ok) return render(result.channel);
  stop();
  ui.info.hidden = true;
  showOverlay(ERRORS[result.error]);
};

search.addEventListener("submit", (e) => {
  e.preventDefault();
  const value = new FormData(search).get("handle")?.toString().trim();
  if (value) location.assign(`/${encodeURIComponent(value)}`);
});

if (handle) {
  $<HTMLInputElement>("handle").value = handle;
  showOverlay("Loading…");
  void refresh();
  setInterval(() => void refresh(), POLL_MS);
} else {
  showOverlay("Enter a Kick channel handle above, or open /<handle>.");
}
