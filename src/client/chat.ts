import { type ChatMessage, type Emote, type EmoteMap, type Token, tokenize } from "../shared/chat";
import { type ChatUpdate, connectChat, fetchChatHistory, type OpenSocket } from "../shared/chat-client";
import { fetchSevenTvEmotes } from "../shared/emotes";
import type { Fetcher } from "../shared/kick";
import type { Channel } from "../shared/types";

/**
 * Read-only chat panel, shared by the web viewer and the TV app.
 * Renders with textContent/attributes only (no HTML from chat). Live lines are batched into one
 * DOM update per animation frame, so a busy chat costs one layout per frame rather than per message.
 */

export const MAX_MESSAGES = 150;
/** Within this many px of the bottom counts as "following" the chat. */
const STICK_PX = 48;
/** While the reader is scrolled up (web), keep this many times `max` lines so their place isn't trimmed away. */
const HOLD_FACTOR = 4;

export type ChatView = {
  handle(update: ChatUpdate): void;
  /** Recent messages from before we joined, oldest first; goes above any live lines already shown. */
  history(messages: ChatMessage[]): void;
  /** Also re-renders the lines already shown, so messages that arrived before 7TV loaded get their emotes. */
  setEmotes(emotes: EmoteMap): void;
  reset(status: string): void;
};

export type ChatViewOptions = {
  /** Lines kept while following the chat. */
  max?: number;
  /** "Jump to latest" button, shown while scrolled up. Without one (TV), the list never holds extra lines. */
  jump?: HTMLElement;
  /** Schedules a batched render; defaults to the next animation frame. */
  frame?: (render: () => void) => void;
};

const emoteImg = (emote: Emote): HTMLImageElement => {
  const img = document.createElement("img");
  img.className = "emote";
  img.src = emote.url;
  img.alt = emote.name;
  img.title = emote.name;
  // A removed emote or a CDN hiccup shows the emote's name instead of a broken image.
  img.onerror = () => img.replaceWith(document.createTextNode(emote.name));
  return img;
};

const renderToken = (token: Token): Node => {
  if (token.kind === "text") return document.createTextNode(token.text);
  if (!token.overlays.length) return emoteImg(token.emote);
  const stack = document.createElement("span");
  stack.className = "emote-stack";
  stack.append(emoteImg(token.emote), ...token.overlays.map(emoteImg));
  return stack;
};

const span = (className: string, ...children: (Node | string)[]): HTMLSpanElement => {
  const el = document.createElement("span");
  el.className = className;
  el.append(...children);
  return el;
};

/** A chat line. A deleted message keeps its author but not its content (moderators removed it for a reason). */
export const renderMessage = (message: ChatMessage, emotes: EmoteMap, deleted = false): HTMLElement => {
  const line = document.createElement("p");
  line.className = deleted ? "msg deleted" : "msg";
  line.dataset.id = message.id;
  const { reply } = message;
  if (reply && !deleted) {
    line.append(span("reply", `↪ ${reply.username}: `, ...tokenize(reply.content, emotes).map(renderToken)));
  }
  const name = document.createElement("b");
  name.textContent = message.username;
  if (message.color) name.style.color = message.color;
  const body = deleted ? [span("deleted-text", "message deleted")] : tokenize(message.content, emotes).map(renderToken);
  line.append(name, document.createTextNode(": "), ...body);
  return line;
};

type Lines = {
  /** Runs a DOM change, trims to the line cap and keeps following the bottom if the reader was there. */
  insert(change: () => void): void;
  find(id: string): HTMLElement | undefined;
  hideJump(): void;
};

const createLines = (list: HTMLElement, max: number, jump: HTMLElement | undefined): Lines => {
  const following = (): boolean => list.scrollHeight - list.scrollTop - list.clientHeight < STICK_PX;
  const hideJump = (): void => {
    if (jump) jump.hidden = true;
  };
  if (jump) {
    jump.addEventListener("click", () => {
      list.scrollTop = list.scrollHeight;
      hideJump();
    });
    list.addEventListener("scroll", () => (following() ? hideJump() : undefined));
  }
  return {
    insert: (change) => {
      const follow = following();
      change();
      const limit = follow || !jump ? max : max * HOLD_FACTOR;
      while (list.childElementCount > limit) list.firstElementChild?.remove();
      if (follow) list.scrollTop = list.scrollHeight;
      if (jump) jump.hidden = follow;
    },
    find: (id) => Array.from(list.children).find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.id === id),
    hideJump,
  };
};

const nextFrame = (render: () => void): void => void requestAnimationFrame(render);

export const createChatView = (
  list: HTMLElement,
  status: HTMLElement,
  { max = MAX_MESSAGES, jump, frame = nextFrame }: ChatViewOptions = {},
): ChatView => {
  const lines = createLines(list, max, jump);
  const messages = new WeakMap<Element, ChatMessage>();
  let emotes: EmoteMap = new Map();
  let pending: ChatMessage[] = [];
  let scheduled = false;

  const setStatus = (text: string | null): void => {
    status.hidden = text === null;
    status.textContent = text ?? "";
  };

  const line = (message: ChatMessage): HTMLElement => {
    const el = renderMessage(message, emotes);
    messages.set(el, message);
    return el;
  };

  const flush = (): void => {
    scheduled = false;
    const batch = pending;
    pending = [];
    if (batch.length) lines.insert(() => list.append(...batch.map(line)));
  };

  const add = (message: ChatMessage): void => {
    pending.push(message);
    if (pending.length > max) pending.shift(); // a background tab gets no frames: keep only what would be shown
    if (scheduled) return;
    scheduled = true;
    frame(flush);
  };

  const remove = (id: string): void => {
    flush();
    const el = lines.find(id);
    const message = el && messages.get(el);
    if (el && message) el.replaceWith(renderMessage(message, emotes, true));
  };

  const clear = (): void => {
    pending = [];
    list.textContent = "";
    lines.hideJump();
  };

  const handle = (update: ChatUpdate): void => {
    switch (update.kind) {
      case "connected":
        return setStatus(null);
      case "retrying":
        return setStatus("Chat disconnected. Reconnecting…");
      case "error":
        return setStatus(`Chat error: ${update.message}`);
      case "message":
        return add(update.message);
      case "deleted":
        return remove(update.id);
      case "cleared":
        return clear();
    }
  };

  const history = (backlog: ChatMessage[]): void => {
    flush();
    const shown = new Set(Array.from(list.children, (el) => (el as HTMLElement).dataset.id));
    const older = backlog.filter((m) => !shown.has(m.id)).map(line);
    lines.insert(() => list.prepend(...older));
  };

  const setEmotes = (next: EmoteMap): void => {
    emotes = next;
    lines.insert(() => {
      for (const el of Array.from(list.children)) {
        const message = messages.get(el);
        if (message) el.replaceWith(line(message));
      }
    });
  };

  return {
    handle,
    history,
    setEmotes,
    reset: (text) => {
      clear();
      emotes = new Map();
      setStatus(text);
    },
  };
};

export type ChatSession = { roomId: number; close(): void };
export type ChatDeps = { fetcher: Fetcher; openSocket: OpenSocket };

/**
 * Joins a channel's chat in `view`: live messages right away, then the backlog once 7TV emotes
 * have loaded (so it renders with them). Null when the channel has no chatroom.
 */
export const joinChat = (
  view: ChatView,
  { chatroomId: roomId, channelId, userId }: Pick<Channel, "chatroomId" | "channelId" | "userId">,
  { fetcher, openSocket }: ChatDeps,
): ChatSession | null => {
  if (roomId === null) return null;
  let active = true;
  view.reset("Connecting to chat…");
  void Promise.all([fetchSevenTvEmotes(userId, fetcher), fetchChatHistory(channelId, fetcher)]).then(([emotes, backlog]) => {
    if (!active) return;
    view.setEmotes(emotes);
    view.history(backlog);
  });
  const connection = connectChat(roomId, { fetcher, openSocket, onUpdate: view.handle });
  return {
    roomId,
    close: () => {
      active = false;
      connection.close();
    },
  };
};
