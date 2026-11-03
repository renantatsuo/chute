import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { ChatMessage, Emote } from "../shared/chat";
import type { OpenSocket, SocketHandlers } from "../shared/chat-client";
import { fakeFetch } from "../shared/fake-fetch";
import { chatHistoryBody, chatPush, kickChatMessage, sevenTvEmote } from "../shared/fixtures";
import { type ChatView, createChatView, joinChat, MAX_MESSAGES, renderMessage } from "./chat";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const msg = (id: string, content = "hello", extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  username: "RedGoat",
  color: "#e9113c",
  content,
  reply: null,
  ...extra,
});
const now = (render: () => void): void => render();
const nerd: Emote = { name: "Nerd", url: "https://cdn.7tv.app/emote/n/2x.webp", overlay: false };
const rain: Emote = { name: "RainTime", url: "https://cdn.7tv.app/emote/r/2x.webp", overlay: true };
const emotes = new Map([
  ["Nerd", nerd],
  ["RainTime", rain],
]);

describe("renderMessage", () => {
  test("name in the sender's color, then text and emotes", () => {
    const el = renderMessage(msg("1", "hi [emote:5:KEKW] Nerd"), emotes);
    expect(el.dataset.id).toBe("1");
    expect(el.querySelector("b")?.style.color).toBe("#e9113c");
    expect(el.textContent).toBe("RedGoat: hi  ");
    expect([...el.querySelectorAll("img")].map((i) => [i.alt, i.getAttribute("src")])).toEqual([
      ["KEKW", "https://files.kick.com/emotes/5/fullsize"],
      ["Nerd", nerd.url],
    ]);
  });

  test("never interprets chat as HTML", () => {
    const el = renderMessage(msg("1", "<img src=x onerror=alert(1)>", { username: "<b>x</b>" }), new Map());
    expect(el.querySelectorAll("img")).toHaveLength(0);
    expect(el.textContent).toBe("<b>x</b>: <img src=x onerror=alert(1)>");
  });

  test("no color keeps the default", () => {
    expect(renderMessage(msg("1", "x", { color: null }), emotes).querySelector("b")?.getAttribute("style")).toBeNull();
  });

  test("zero-width emotes stack over the previous emote", () => {
    const stack = renderMessage(msg("1", "Nerd RainTime"), emotes).querySelector(".emote-stack");
    expect([...(stack?.querySelectorAll("img") ?? [])].map((i) => i.alt)).toEqual(["Nerd", "RainTime"]);
  });

  test("a reply shows who and what it answers, with emotes", () => {
    const el = renderMessage(msg("1", "same", { reply: { username: "Wassan", content: "hi Nerd" } }), emotes);
    const reply = el.querySelector(".reply");
    expect(reply?.textContent).toBe("↪ Wassan: hi ");
    expect(reply?.querySelector("img")?.alt).toBe("Nerd");
    expect(el.textContent).toBe("↪ Wassan: hi RedGoat: same");
  });

  test("a deleted message keeps its author but hides its content and reply", () => {
    const el = renderMessage(msg("1", "spam Nerd", { reply: { username: "x", content: "y" } }), emotes, true);
    expect(el.className).toBe("msg deleted");
    expect(el.textContent).toBe("RedGoat: message deleted");
    expect(el.querySelector("img")).toBeNull();
  });

  test("a broken emote image falls back to its name", () => {
    const el = renderMessage(msg("1", "wow Nerd"), emotes);
    const img = el.querySelector("img");
    expect(img?.alt).toBe("Nerd");
    img?.dispatchEvent(new Event("error"));
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toBe("RedGoat: wow Nerd");
  });
});

describe("createChatView", () => {
  let list: HTMLElement;
  let status: HTMLElement;
  let view: ChatView;

  beforeEach(() => {
    document.body.innerHTML = '<p id="status"></p><div id="list"></div>';
    list = document.getElementById("list") as HTMLElement;
    status = document.getElementById("status") as HTMLElement;
    view = createChatView(list, status, { frame: now });
  });

  const ids = () => [...list.children].map((el) => (el as HTMLElement).dataset.id);

  test("status follows the connection", () => {
    view.reset("Connecting to chat…");
    expect([status.hidden, status.textContent]).toEqual([false, "Connecting to chat…"]);
    view.handle({ kind: "connected" });
    expect(status.hidden).toBe(true);
    view.handle({ kind: "retrying" });
    expect(status.textContent).toBe("Chat disconnected. Reconnecting…");
    view.handle({ kind: "error", message: "token expired" });
    expect(status.textContent).toBe("Chat error: token expired");
  });

  test("appends messages and keeps only the latest", () => {
    for (let i = 0; i < MAX_MESSAGES + 5; i++) view.handle({ kind: "message", message: msg(String(i)) });
    expect(list.childElementCount).toBe(MAX_MESSAGES);
    expect(ids()[0]).toBe("5");
  });

  test("uses emotes set after creation, and forgets them on reset", () => {
    view.setEmotes(emotes);
    view.handle({ kind: "message", message: msg("1", "Nerd") });
    expect(list.querySelector("img")?.alt).toBe("Nerd");
    view.reset("…");
    expect(list.childElementCount).toBe(0);
    view.handle({ kind: "message", message: msg("2", "Nerd") });
    expect(list.querySelector("img")).toBeNull();
  });

  test("history goes above live lines, without duplicates", () => {
    view.handle({ kind: "message", message: msg("live1") });
    view.handle({ kind: "message", message: msg("live2") });
    view.history([msg("old1"), msg("old2"), msg("live1")]);
    expect(ids()).toEqual(["old1", "old2", "live1", "live2"]);
  });

  test("history renders with the current emotes and keeps only the newest lines", () => {
    view.setEmotes(emotes);
    for (let i = 0; i < MAX_MESSAGES; i++) view.handle({ kind: "message", message: msg(`live${i}`) });
    view.history([msg("old", "Nerd")]);
    expect(list.childElementCount).toBe(MAX_MESSAGES);
    expect(ids()[0]).toBe("live0");
    view.reset("…");
    view.history([msg("old", "Nerd")]);
    expect(list.querySelector("img")).toBeNull();
  });

  test("hides deleted messages and clears the chat", () => {
    view.handle({ kind: "message", message: msg("a") });
    view.handle({ kind: "message", message: msg("b", "spam") });
    view.handle({ kind: "deleted", id: "b" });
    view.handle({ kind: "deleted", id: "b" });
    view.handle({ kind: "deleted", id: "missing" });
    expect([...list.children].map((el) => el.textContent)).toEqual(["RedGoat: hello", "RedGoat: message deleted"]);
    view.handle({ kind: "cleared" });
    expect(list.childElementCount).toBe(0);
  });

  test("emotes that load later re-render the lines already shown, except deleted ones", () => {
    view.handle({ kind: "message", message: msg("a", "Nerd") });
    view.handle({ kind: "message", message: msg("b", "Nerd") });
    view.handle({ kind: "deleted", id: "b" });
    view.setEmotes(emotes);
    expect(ids()).toEqual(["a", "b"]);
    expect(list.querySelectorAll("img")).toHaveLength(1);
    expect(list.lastElementChild?.textContent).toBe("RedGoat: message deleted");
  });

  test("a smaller line cap", () => {
    const small = createChatView(list, status, { max: 3, frame: now });
    for (let i = 0; i < 5; i++) small.handle({ kind: "message", message: msg(String(i)) });
    expect(ids()).toEqual(["2", "3", "4"]);
  });

  test("follows new messages only while scrolled to the bottom", () => {
    const metrics = (scrollHeight: number, clientHeight: number) => {
      Object.defineProperty(list, "scrollHeight", { configurable: true, value: scrollHeight });
      Object.defineProperty(list, "clientHeight", { configurable: true, value: clientHeight });
    };
    metrics(1000, 400);
    list.scrollTop = 600;
    view.handle({ kind: "message", message: msg("1") });
    expect(list.scrollTop).toBe(1000);
    list.scrollTop = 100;
    view.handle({ kind: "message", message: msg("2") });
    expect(list.scrollTop).toBe(100);
  });
});

describe("createChatView batching", () => {
  const setup = (max = MAX_MESSAGES) => {
    document.body.innerHTML = '<p id="status"></p><div id="list"></div>';
    const list = document.getElementById("list") as HTMLElement;
    const frames: (() => void)[] = [];
    const view = createChatView(list, document.getElementById("status") as HTMLElement, {
      max,
      frame: (render) => void frames.push(render),
    });
    const ids = () => [...list.children].map((el) => (el as HTMLElement).dataset.id);
    return { list, frames, view, ids };
  };

  test("renders live messages once per frame", () => {
    const { frames, view, ids } = setup();
    view.handle({ kind: "message", message: msg("1") });
    view.handle({ kind: "message", message: msg("2") });
    expect([frames.length, ids()]).toEqual([1, []]);
    frames.shift()?.();
    expect(ids()).toEqual(["1", "2"]);
    view.handle({ kind: "message", message: msg("3") });
    expect(frames).toHaveLength(1);
  });

  test("defaults to the next animation frame", async () => {
    const { list } = setup();
    const view = createChatView(list, document.getElementById("status") as HTMLElement);
    view.handle({ kind: "message", message: msg("1") });
    expect(list.childElementCount).toBe(0);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(list.childElementCount).toBe(1);
  });

  test("without frames (background tab) only the newest lines wait", () => {
    const { frames, view, ids } = setup(3);
    for (let i = 0; i < 10; i++) view.handle({ kind: "message", message: msg(String(i)) });
    frames.shift()?.();
    expect(ids()).toEqual(["7", "8", "9"]);
  });

  test("deletes, backlog and clears apply to lines still waiting for a frame", () => {
    const { frames, view, ids, list } = setup();
    view.handle({ kind: "message", message: msg("a") });
    view.handle({ kind: "deleted", id: "a" });
    expect(list.textContent).toBe("RedGoat: message deleted");
    view.handle({ kind: "message", message: msg("b") });
    view.history([msg("old"), msg("b")]);
    expect(ids()).toEqual(["old", "a", "b"]);
    view.handle({ kind: "message", message: msg("c") });
    view.handle({ kind: "cleared" });
    for (const render of frames.splice(0)) render();
    expect(ids()).toEqual([]);
  });
});

describe("createChatView jump to latest", () => {
  const setup = () => {
    document.body.innerHTML = '<p id="status"></p><div id="list"></div><button id="jump" hidden></button>';
    const list = document.getElementById("list") as HTMLElement;
    const jump = document.getElementById("jump") as HTMLElement;
    const view = createChatView(list, document.getElementById("status") as HTMLElement, { max: 2, jump, frame: now });
    Object.defineProperty(list, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 400 });
    const add = (n: number) => {
      for (let i = 0; i < n; i++) view.handle({ kind: "message", message: msg(String(Math.random())) });
    };
    return { list, jump, view, add };
  };

  test("appears while scrolled up, and holds extra lines so the reader keeps their place", () => {
    const { list, jump, add } = setup();
    list.scrollTop = 600;
    add(3);
    expect([jump.hidden, list.childElementCount]).toEqual([true, 2]);
    list.scrollTop = 0;
    add(20);
    expect([jump.hidden, list.childElementCount]).toEqual([false, 8]);
  });

  test("clicking it scrolls to the bottom; scrolling there hides it too", () => {
    const { list, jump, add } = setup();
    add(1);
    list.scrollTop = 0;
    add(1);
    jump.click();
    expect([jump.hidden, list.scrollTop]).toEqual([true, 1000]);
    list.scrollTop = 0;
    add(1);
    list.dispatchEvent(new Event("scroll"));
    expect(jump.hidden).toBe(false);
    list.scrollTop = 590;
    list.dispatchEvent(new Event("scroll"));
    expect(jump.hidden).toBe(true);
  });

  test("hidden again when the chat resets", () => {
    const { list, jump, view, add } = setup();
    list.scrollTop = 0;
    add(1);
    view.reset("…");
    expect(jump.hidden).toBe(true);
  });
});

describe("joinChat", () => {
  const WS = "wss://realtime.us-west-2.platform.kick.com/connection/websocket";
  const channel = { chatroomId: 669, channelId: 668, userId: 676 };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  const setup = () => {
    document.body.innerHTML = '<p id="status"></p><div id="list"></div>';
    const list = document.getElementById("list") as HTMLElement;
    const status = document.getElementById("status") as HTMLElement;
    const sockets: { on: SocketHandlers; closed: boolean }[] = [];
    const openSocket: OpenSocket = (_url, on) => {
      const s = { on, closed: false };
      sockets.push(s);
      return { send() {}, close: () => void (s.closed = true) };
    };
    // Promise.all starts 7TV (global, user) and history before the socket negotiation.
    const fetcher = fakeFetch(
      Response.json({ emotes: [sevenTvEmote("Nerd", "n1")] }),
      new Response(null, { status: 404 }),
      Response.json(chatHistoryBody({ ...kickChatMessage, id: "old", content: "Nerd" })),
      Response.json({ data: { connections: [{ provider: "centrifugo", credentials: { url: WS } }] } }),
      Response.json({ data: { token: "t" } }),
    );
    const view = createChatView(list, status, { frame: now });
    return { list, status, sockets, fetcher, view, deps: { fetcher, openSocket } };
  };

  test("no session without a chatroom", () => {
    const { view, deps, fetcher } = setup();
    expect(joinChat(view, { ...channel, chatroomId: null }, deps)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  test("backlog with 7TV emotes, then live messages", async () => {
    const { list, status, sockets, view, deps } = setup();
    const session = joinChat(view, channel, deps);
    expect(session?.roomId).toBe(669);
    expect(status.textContent).toBe("Connecting to chat…");
    await flush();
    sockets[0]?.on.message(chatPush("App\\Events\\ChatMessageEvent", { ...kickChatMessage, id: "live" }, 669));
    expect([...list.children].map((el) => (el as HTMLElement).dataset.id)).toEqual(["old", "live"]);
    expect(list.querySelector("img")?.alt).toBe("Nerd");
  });

  test("close() stops the socket and ignores a late backlog", async () => {
    const { list, sockets, view, deps } = setup();
    joinChat(view, channel, deps)?.close();
    await flush();
    expect(list.childElementCount).toBe(0);
    expect(sockets.every((s) => s.closed)).toBe(true);
  });
});
