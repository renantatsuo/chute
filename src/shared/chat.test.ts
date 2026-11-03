import { describe, expect, test } from "bun:test";
import { type Emote, connectFrames, kickEmoteUrl, parseFrame, parseHistory, tokenize } from "./chat";
import { chatHistoryBody, chatPush, kickChatMessage } from "./fixtures";

const MESSAGE = "App\\Events\\ChatMessageEvent";

describe("connectFrames", () => {
  test("connects with the token, then subscribes to the chatroom", () => {
    expect(connectFrames("tok", 42).split("\n").map((l) => JSON.parse(l))).toEqual([
      { id: 1, connect: { token: "tok", name: "chute" } },
      { id: 2, subscribe: { channel: "chatrooms.42.v2" } },
    ]);
  });
});

describe("parseFrame", () => {
  test("server ping", () => expect(parseFrame("{}")).toEqual([{ kind: "ping" }]));

  test("connect reply", () => {
    expect(parseFrame(JSON.stringify({ id: 1, connect: { client: "c", ttl: 2699, ping: 25 } }))).toEqual([
      { kind: "connected" },
    ]);
  });

  test("ignores the subscribe reply and unknown events", () => {
    expect(parseFrame(JSON.stringify({ id: 2, subscribe: {} }))).toEqual([]);
    expect(parseFrame(chatPush("App\\Events\\UserBannedEvent", {}))).toEqual([]);
  });

  test("chat message", () => {
    expect(parseFrame(chatPush(MESSAGE, kickChatMessage))).toEqual([
      {
        kind: "message",
        message: {
          id: kickChatMessage.id,
          username: "RedGoat999",
          color: "#E9113C",
          content: "hi [emote:37226:KEKW] Nerd",
        },
      },
    ]);
  });

  test("drops colors that aren't hex", () => {
    const sender = { username: "x", identity: { color: "red;background:url(x)" } };
    const [event] = parseFrame(chatPush(MESSAGE, { ...kickChatMessage, sender }));
    expect(event?.kind === "message" && event.message.color).toBeNull();
  });

  test("skips messages missing an id, sender or content", () => {
    expect(parseFrame(chatPush(MESSAGE, { ...kickChatMessage, id: undefined }))).toEqual([]);
    expect(parseFrame(chatPush(MESSAGE, { ...kickChatMessage, sender: {} }))).toEqual([]);
    expect(parseFrame(chatPush(MESSAGE, { ...kickChatMessage, content: 5 }))).toEqual([]);
  });

  test("deleted message and cleared chat", () => {
    expect(parseFrame(chatPush("App\\Events\\MessageDeletedEvent", { id: "d", message: { id: "m1" } }))).toEqual([
      { kind: "deleted", id: "m1" },
    ]);
    expect(parseFrame(chatPush("App\\Events\\MessageDeletedEvent", { id: "d" }))).toEqual([]);
    expect(parseFrame(chatPush("App\\Events\\ChatroomClearEvent", { id: "c" }))).toEqual([{ kind: "cleared" }]);
  });

  test("errors and disconnects", () => {
    expect(parseFrame(JSON.stringify({ id: 2, error: { code: 103, message: "permission denied" } }))).toEqual([
      { kind: "error", message: "permission denied" },
    ]);
    expect(parseFrame(JSON.stringify({ id: 2, error: {} }))).toEqual([{ kind: "error", message: "error" }]);
    expect(parseFrame(JSON.stringify({ push: { disconnect: { code: 3005, reason: "token expired" } } }))).toEqual([
      { kind: "error", message: "token expired" },
    ]);
    expect(parseFrame(JSON.stringify({ push: { disconnect: {} } }))).toEqual([{ kind: "error", message: "disconnected" }]);
  });

  test("several newline-separated replies in one frame", () => {
    const frame = [JSON.stringify({ id: 1, connect: {} }), "{}", chatPush(MESSAGE, kickChatMessage)].join("\n");
    expect(parseFrame(frame).map((e) => e.kind)).toEqual(["connected", "ping", "message"]);
  });

  test("ignores garbage", () => {
    expect(parseFrame("not json\nnull\n42")).toEqual([]);
    expect(parseFrame(JSON.stringify({ push: { pub: { data: { event: MESSAGE, data: "{oops" } } } }))).toEqual([]);
  });
});

describe("parseHistory", () => {
  test("oldest first (replies included), skipping malformed entries", () => {
    const body = chatHistoryBody(
      { ...kickChatMessage, id: "newest" },
      { ...kickChatMessage, id: "reply", type: "reply" },
      null,
      { ...kickChatMessage, id: "broken", sender: null },
      { ...kickChatMessage, id: "oldest" },
    );
    expect(parseHistory(body).map((m) => m.id)).toEqual(["oldest", "reply", "newest"]);
    expect(parseHistory(body)[0]).toEqual({
      id: "oldest",
      username: "RedGoat999",
      color: "#E9113C",
      content: kickChatMessage.content,
    });
  });

  test.each([null, {}, { data: {} }, { data: { messages: "x" } }])("empty for %p", (body) =>
    expect(parseHistory(body)).toEqual([]),
  );
});

describe("tokenize", () => {
  const nerd: Emote = { name: "Nerd", url: "https://cdn/nerd", overlay: false };
  const rain: Emote = { name: "RainTime", url: "https://cdn/rain", overlay: true };
  const emotes = new Map([
    ["Nerd", nerd],
    ["RainTime", rain],
  ]);
  const kekw: Emote = { name: "KEKW", url: kickEmoteUrl("37226"), overlay: false };

  test("plain text stays one run", () => {
    expect(tokenize("hello  there", emotes)).toEqual([{ kind: "text", text: "hello  there" }]);
  });

  test("Kick inline emotes and 7TV words", () => {
    expect(tokenize("hi [emote:37226:KEKW] Nerd", emotes)).toEqual([
      { kind: "text", text: "hi " },
      { kind: "emote", emote: kekw, overlays: [] },
      { kind: "text", text: " " },
      { kind: "emote", emote: nerd, overlays: [] },
    ]);
  });

  test("7TV names with punctuation attached stay text", () => {
    expect(tokenize("Nerd!", emotes)).toEqual([{ kind: "text", text: "Nerd!" }]);
  });

  test("Kick emotes without spaces around them", () => {
    expect(tokenize("a[emote:1:x]b", new Map()).map((t) => t.kind)).toEqual(["text", "emote", "text"]);
  });

  test("zero-width emotes stack onto the previous emote", () => {
    expect(tokenize("Nerd RainTime yo", emotes)).toEqual([
      { kind: "emote", emote: nerd, overlays: [rain] },
      { kind: "text", text: " yo" },
    ]);
  });

  test("a zero-width emote after text is drawn on its own", () => {
    expect(tokenize("so RainTime", emotes)).toEqual([
      { kind: "text", text: "so " },
      { kind: "emote", emote: rain, overlays: [] },
    ]);
  });

  test("words are matched exactly", () => {
    expect(tokenize("nerd Nerds", emotes)).toEqual([{ kind: "text", text: "nerd Nerds" }]);
  });
});
