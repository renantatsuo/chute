import { chatRelayUrl, relayedSocket } from "../shared/chat-client";
import type { Fetcher } from "../shared/kick";
import { prefsStore } from "../shared/playback";
import { createPlayer } from "../shared/player";
import type { Channel, ChannelError, ChannelResult } from "../shared/types";
import { type ChatSession, createChatView, joinChat } from "./chat";
import { $, bindControls, findControls, renderControls } from "./controls";
import { formatViewers, handleFromPath } from "./format";

const POLL_MS = 30_000;
const RETRY_MS = 5_000;

const controls = findControls();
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

let currentSource: string | null = null;

const chatPanel = $<HTMLElement>("chat");
const chatView = createChatView($<HTMLElement>("chat-list"), $<HTMLElement>("chat-status"));
const browserFetch: Fetcher = (url, init) => fetch(url, init);
// Kick's chat server rejects browser Origins, so the socket goes through this server's relay.
const chatSocket = relayedSocket(chatRelayUrl(location.origin));
let chat: ChatSession | null = null;

/** Joins the channel's chat once; the 30s channel polls keep the same connection. */
const startChat = (channel: Channel): void => {
  chatPanel.hidden = channel.chatroomId === null;
  if (channel.chatroomId === chat?.roomId) return;
  chat?.close();
  chat = joinChat(chatView, channel, { fetcher: browserFetch, openSocket: chatSocket });
};

const showOverlay = (message: string, background?: string | null): void => {
  overlay.textContent = message;
  overlay.style.backgroundImage = background ? `linear-gradient(#000a, #000a), url("${background.replace(/"/g, "%22")}")` : "";
  overlay.hidden = false;
};

const prefs = prefsStore(() => localStorage);
const player = createPlayer(controls.video, {
  // Token expired or stream ended: retry after a pause (never in a tight loop).
  onFatal: () => {
    currentSource = null;
    showOverlay("Stream interrupted. Reconnecting…");
    setTimeout(() => void refresh(), RETRY_MS);
  },
  onChange: (state) => renderControls(controls, state),
  prefs: prefs.load(),
  onPrefs: prefs.save,
});
bindControls(controls, player);

const stop = (): void => {
  player.stop();
  currentSource = null;
};

const play = (src: string): void => {
  if (src === currentSource) return;
  currentSource = src;
  overlay.hidden = true;
  if (!player.play(src)) {
    currentSource = null;
    showOverlay("Your browser can't play HLS streams.");
  }
  // Starts muted (autoplay policy); the viewer unmutes from the controls.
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
  startChat(channel);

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
