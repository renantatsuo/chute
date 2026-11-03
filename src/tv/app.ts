import { type ChatSession, createChatView, joinChat } from "../client/chat";
import { type Fetcher, isValidHandle } from "../shared/kick";
import { prefsStore } from "../shared/playback";
import { createPlayer } from "../shared/player";
import type { Channel } from "../shared/types";
import { controlItems, moveControlFocus, nextQuality, resolveFocus, type ControlId } from "./controls";
import { TIZEN_KEYS, toAction, type Action } from "./keys";
import { nearest, type Direction } from "./nav";
import { addSaved, parseSaved, removeSaved } from "./saved";
import { chatSocketFor, createSource, resolveSourceConfig, type Playable } from "./source";
import { $, describe, renderControls, renderRow, setBackdrop, type CardData } from "./ui";

const POLL_MS = 30_000; // watch screen: metadata + live/offline transitions
const HOME_POLL_MS = 60_000;
const RETRY_MS = 5_000; // never retry immediately — that caused a tight request loop in the POC
const INFO_MS = 5_000;
const TICK_MS = 1_000; // latency readout
const STORAGE_KEY = "chute.saved";
const CHAT_KEY = "chute.chat"; // "1" while the chat panel is open
const CHAT_LINES = 40; // the panel shows ~25; fewer DOM nodes for 2018 TVs

type Tizen = {
  tvinputdevice: { registerKey: (key: string) => void };
  application: { getCurrentApplication: () => { exit: () => void } };
};
const tizen = (window as Window & { tizen?: Tizen }).tizen;

const server = document.querySelector<HTMLMetaElement>('meta[name="chute-server"]')?.content ?? null;
const sourceConfig = resolveSourceConfig(server, location);
const fetcher: Fetcher = (url, init) => fetch(url, init);
const source = createSource(sourceConfig, fetcher);
const chatDeps = { fetcher, openSocket: chatSocketFor(sourceConfig) };
const language = navigator.language.slice(0, 2).toLowerCase();

const home = {
  root: $("home"),
  input: $<HTMLInputElement>("handle"),
  savedTitle: $("saved-title"),
  saved: $("saved"),
  live: $("live"),
  status: $("home-status"),
};
const watch = {
  root: $("watch"),
  video: $<HTMLVideoElement>("player"),
  status: $("status"),
  info: $("info"),
  avatar: $<HTMLImageElement>("avatar"),
  username: $("username"),
  title: $("title"),
  meta: $("meta"),
  controls: $("controls"),
  chat: $("chat"),
};
const chatView = createChatView($("chat-list"), $("chat-status"), { max: CHAT_LINES });

// ── State ────────────────────────────────────────────────────────────────────

type Screen = { name: "home" } | { name: "watch"; slug: string; queue: readonly string[] };

let screen: Screen = { name: "home" };
let playing: string | null = null; // slug loaded in the player
let focusKey: string | null = null; // data-key of the last focused home element
let controlFocus: ControlId = "playPause"; // focused control in the watch overlay
let saved = ((): string[] => {
  try {
    return parseSaved(localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
})();
let chatOpen = ((): boolean => {
  try {
    return localStorage.getItem(CHAT_KEY) === "1";
  } catch {
    return false;
  }
})();
let chatChannel: Channel | null = null; // channel on the watch screen, once loaded
let chat: ChatSession | null = null;
const timers = { poll: 0, retry: 0, info: 0, tick: 0 };

const persist = (next: string[]): void => {
  saved = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable: keep the in-memory list
  }
};

const clearTimers = (): void => {
  clearInterval(timers.poll);
  clearTimeout(timers.retry);
  clearTimeout(timers.info);
  clearInterval(timers.tick);
};

const watching = (): string | null => (screen.name === "watch" ? screen.slug : null);

// ── Watch screen ─────────────────────────────────────────────────────────────

const showStatus = (message: string | null, backdrop: string | null = null): void => {
  watch.status.hidden = !message;
  watch.status.textContent = message ?? "";
  setBackdrop(watch.status, backdrop);
};

const overlayOpen = (): boolean => watch.info.classList.contains("visible");

// ── Chat ─────────────────────────────────────────────────────────────────────

const hasChat = (): boolean => chatChannel !== null && chatChannel.chatroomId !== null;

/** Opens/closes the panel and its connection to match `chatOpen` and the channel on screen. */
const syncChat = (): void => {
  const target = chatOpen && hasChat() ? chatChannel : null;
  watch.chat.hidden = target === null;
  watch.root.classList.toggle("chat-open", target !== null);
  if ((target ? target.chatroomId : null) === (chat ? chat.roomId : null)) return;
  chat?.close();
  chat = target ? joinChat(chatView, target, chatDeps) : null;
};

const leaveChat = (): void => {
  chatChannel = null;
  syncChat();
};

const toggleChat = (): void => {
  if (!hasChat()) return;
  chatOpen = !chatOpen;
  try {
    localStorage.setItem(CHAT_KEY, chatOpen ? "1" : "0");
  } catch {
    // storage unavailable: remember for this session only
  }
  syncChat();
  if (overlayOpen()) renderOverlayControls();
};

const overlayItems = () => controlItems(player.state(), hasChat() ? chatOpen : null);

const renderOverlayControls = (): void => {
  const items = overlayItems();
  controlFocus = resolveFocus(items, controlFocus);
  renderControls(watch.controls, items, controlFocus);
};

/** Shows the overlay for a few seconds; it stays up while paused. */
const showInfo = (): void => {
  watch.info.classList.add("visible");
  renderOverlayControls();
  clearTimeout(timers.info);
  timers.info = window.setTimeout(() => {
    if (!watch.video.paused) watch.info.classList.remove("visible");
  }, INFO_MS);
};

const activate = (id: ControlId): void => {
  const state = player.state();
  if (id === "playPause") player.togglePause();
  else if (id === "live") player.goLive();
  else if (id === "chat") toggleChat();
  else if (state.engine !== "hls") return;
  else if (id === "quality") player.setQuality(nextQuality(state));
  else player.setLowLatency(!state.lowLatency);
};

const renderInfo = (channel: Pick<Channel, "username" | "avatarUrl" | "stream">): void => {
  watch.avatar.src = channel.avatarUrl ?? "";
  watch.username.textContent = channel.username;
  watch.title.textContent = channel.stream?.title ?? "";
  watch.meta.textContent = describe(channel.stream);
};

const scheduleRetry = (): void => {
  clearTimeout(timers.retry);
  timers.retry = window.setTimeout(() => void refreshWatch(), RETRY_MS);
};

const stopPlayback = (): void => {
  player.stop();
  playing = null;
};

const apply = (slug: string, result: Playable): void => {
  if (!result.ok) {
    if (result.error === "upstream_error") scheduleRetry();
    if (result.error === "upstream_error" && playing === slug) return; // transient API error: keep playing
    stopPlayback();
    if (result.error === "not_found") leaveChat();
    return showStatus(result.error === "not_found" ? "Channel not found." : "Couldn't reach Kick. Retrying…");
  }
  const { channel, src } = result;
  if (saved[0] !== channel.slug) persist(addSaved(saved, channel.slug));
  renderInfo(channel);
  chatChannel = channel; // chat works while offline too
  syncChat();
  if (!src) {
    stopPlayback();
    return showStatus(`${channel.username} is offline.`, channel.avatarUrl);
  }
  if (playing === slug) return;
  if (!player.play(src)) return showStatus("This TV can't play HLS streams.");
  playing = slug;
  showStatus(null);
  showInfo();
};

const refreshWatch = async (): Promise<void> => {
  const slug = watching();
  if (!slug) return;
  const result = await source.channel(slug);
  if (watching() === slug) apply(slug, result); // ignore responses for a channel we've left
};

const prefs = prefsStore(() => localStorage);
const player = createPlayer(watch.video, {
  onFatal: () => {
    playing = null;
    showStatus("Stream interrupted. Reconnecting…");
    scheduleRetry();
  },
  onChange: renderOverlayControls,
  prefs: prefs.load(),
  onPrefs: prefs.save,
});

const openWatch = (slug: string, queue: readonly string[]): void => {
  clearTimers();
  stopPlayback();
  leaveChat();
  screen = { name: "watch", slug, queue };
  home.root.hidden = true;
  watch.root.hidden = false;
  renderInfo({ username: slug, avatarUrl: null, stream: null });
  showStatus("Loading…");
  timers.poll = window.setInterval(() => void refreshWatch(), POLL_MS);
  timers.tick = window.setInterval(() => overlayOpen() && renderOverlayControls(), TICK_MS);
  void refreshWatch();
};

const switchChannel = (step: number): void => {
  if (screen.name !== "watch" || screen.queue.length < 2) return showInfo();
  const { queue, slug } = screen;
  const next = queue[(queue.indexOf(slug) + step + queue.length) % queue.length];
  if (next) openWatch(next, queue);
};

const onWatchKey = (action: Action): void => {
  switch (action) {
    case "back":
      return openHome();
    case "playPause":
      player.togglePause();
      return showInfo();
    // The first press only reveals the overlay, so OK never acts on a control you can't see.
    case "left":
    case "right":
      if (overlayOpen()) controlFocus = moveControlFocus(overlayItems(), controlFocus, action === "left" ? -1 : 1);
      return showInfo();
    case "enter":
      if (overlayOpen()) activate(controlFocus);
      return showInfo();
    case "next":
      return switchChannel(1);
    case "prev":
      return switchChannel(-1);
    case "chat":
      return toggleChat();
    default:
      return showInfo();
  }
};

// ── Home screen ──────────────────────────────────────────────────────────────

const focusables = (): HTMLElement[] =>
  Array.from(home.root.querySelectorAll<HTMLElement>(".focusable")).filter((node) => node.offsetParent !== null);

const focus = (node: HTMLElement | null | undefined): void => {
  if (!node) return;
  node.focus();
  node.scrollIntoView({ block: "center" }); // Chromium < 61 treats the options as `true` (align top)
  focusKey = node.dataset.key ?? null;
};

const restoreFocus = (): void => {
  const remembered = focusKey ? home.root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`) : null;
  focus(remembered ?? home.root.querySelector<HTMLElement>(".card") ?? home.input);
};

const moveFocus = (dir: Direction): void => {
  const items = focusables();
  const current = items.find((node) => node === document.activeElement);
  if (!current) return restoreFocus();
  const others = items.filter((node) => node !== current);
  focus(others[nearest(current.getBoundingClientRect(), others.map((n) => n.getBoundingClientRect()), dir)]);
};

const savedCards = async (slugs: readonly string[]): Promise<CardData[]> => {
  const results = await Promise.all(slugs.map((slug) => source.channel(slug)));
  return results.map((r, i) => {
    const slug = slugs[i] ?? "";
    return r.ok ? r.channel : { slug, username: slug, avatarUrl: null, stream: null };
  });
};

const loadHome = async (): Promise<void> => {
  const [live, mine] = await Promise.all([source.live(language), savedCards(saved)]);
  if (screen.name !== "home") return;
  const thumbnails = new Map(live.ok ? live.channels.map((c) => [c.slug, c.thumbnailUrl] as const) : []);
  renderRow(home.saved, mine.map((c) => ({ ...c, thumbnailUrl: thumbnails.get(c.slug) ?? null })), "saved");
  home.savedTitle.hidden = mine.length === 0;
  renderRow(home.live, live.ok ? live.channels : [], "live");
  home.status.textContent = !live.ok ? "Couldn't reach Kick. Retrying shortly…" : live.channels.length ? "" : "Nobody is live.";
  // Re-rendering drops the focused card; put focus back on the same channel.
  if (!home.root.contains(document.activeElement)) restoreFocus();
};

const openHome = (): void => {
  clearTimers();
  stopPlayback();
  leaveChat();
  screen = { name: "home" };
  watch.root.hidden = true;
  home.root.hidden = false;
  restoreFocus();
  timers.poll = window.setInterval(() => void loadHome(), HOME_POLL_MS);
  void loadHome();
};

const openCard = (node: HTMLElement): void => {
  const slug = node.dataset.slug;
  const row = node.parentElement;
  if (!slug || !row) return;
  focusKey = node.dataset.key ?? null;
  const queue = Array.from(row.children, (c) => (c as HTMLElement).dataset.slug ?? "").filter(Boolean);
  openWatch(slug, queue);
};

const removeCard = (node: HTMLElement): void => {
  const slug = node.dataset.slug;
  if (!slug || node.parentElement !== home.saved) return;
  persist(removeSaved(saved, slug));
  const neighbor = (node.nextElementSibling ?? node.previousElementSibling) as HTMLElement | null;
  node.remove();
  home.savedTitle.hidden = saved.length === 0;
  focus(neighbor ?? home.root.querySelector<HTMLElement>(".card") ?? home.input);
};

// The search field stays read-only while navigating so the TV keyboard only opens on OK.
const setTyping = (typing: boolean): void => {
  home.input.readOnly = !typing;
  home.input.blur();
  home.input.focus();
};

const submitSearch = (): void => {
  const handle = home.input.value.trim().toLowerCase();
  if (!isValidHandle(handle)) return;
  home.input.value = "";
  setTyping(false);
  openWatch(handle, [handle]);
};

const onSearchKey = (action: Action): void => {
  if (action === "enter") return submitSearch();
  setTyping(false);
  if (action !== "back") moveFocus(action === "up" ? "up" : "down");
};

const onHomeKey = (action: Action): void => {
  const target = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (target === home.input && !home.input.readOnly) return onSearchKey(action);
  switch (action) {
    case "up":
    case "down":
    case "left":
    case "right":
      return moveFocus(action);
    case "enter":
      if (target === home.input) return setTyping(true);
      return target ? openCard(target) : restoreFocus();
    case "remove":
      return target ? removeCard(target) : undefined;
    case "back":
      return tizen?.application.getCurrentApplication().exit();
    default:
      return;
  }
};

// ── Wiring ───────────────────────────────────────────────────────────────────

document.addEventListener("keydown", (e) => {
  const typing = document.activeElement === home.input && !home.input.readOnly;
  const action = toAction(e.keyCode, typing);
  if (!action) return;
  e.preventDefault();
  if (screen.name === "home") onHomeKey(action);
  else onWatchKey(action);
});

// Pointer remotes (and desktop mice) click cards.
home.root.addEventListener("click", (e) => {
  const node = e.target instanceof Element ? e.target.closest<HTMLElement>(".card") : null;
  if (node) openCard(node);
  else if (e.target === home.input) setTyping(true);
});
watch.controls.addEventListener("click", (e) => {
  const id = e.target instanceof HTMLElement ? e.target.dataset.control : undefined;
  if (!id) return;
  controlFocus = id as ControlId; // only rendered from ControlId values
  activate(controlFocus);
  showInfo();
});
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  submitSearch();
});

// Release the decoder when the app is backgrounded; resume on return.
document.addEventListener("visibilitychange", () => {
  if (screen.name !== "watch") return;
  if (document.hidden) {
    stopPlayback();
    leaveChat();
  } else void refreshWatch();
});

for (const key of TIZEN_KEYS) {
  try {
    tizen?.tvinputdevice.registerKey(key);
  } catch {
    // key not available on this model
  }
}

openHome();
