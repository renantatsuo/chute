import { describe, expect, test } from "bun:test";
import { fakeFetch } from "./fake-fetch";
import { kickChannel as raw, kickLive as live, kickLivestream, livestreamsBody } from "./fixtures";
import { fetchKickChannel, fetchLiveChannels, isValidHandle, liveUrl, toChannel, toLiveChannel } from "./kick";

describe("isValidHandle", () => {
  test.each(["xqc", "some_user-1"])("accepts %p", (h) => expect(isValidHandle(h)).toBe(true));
  test.each(["", "a/b", "../x", "x".repeat(65)])("rejects %p", (h) => expect(isValidHandle(h)).toBe(false));
});

describe("liveUrl", () => {
  test("is the playback url while live", () => expect(liveUrl(raw)).toBe(raw.playback_url));
  test("null when not live", () => expect(liveUrl({ ...raw, livestream: { ...live, is_live: false } })).toBeNull());
  test("null without livestream", () => expect(liveUrl({ ...raw, livestream: null })).toBeNull());
});

describe("toChannel", () => {
  test("maps a live channel", () => {
    expect(toChannel(raw)).toEqual({
      slug: "xqc",
      username: "xQc",
      avatarUrl: "https://example.com/pic.webp",
      verified: true,
      channelId: 668,
      userId: 676,
      chatroomId: 669,
      stream: {
        title: "hello",
        viewers: 1234,
        startedAt: "2026-11-02 10:00:00",
        category: "Just Chatting",
      },
    });
  });

  test("offline when livestream is null", () => {
    expect(toChannel({ ...raw, livestream: null }).stream).toBeNull();
  });

  test("offline when playback url is missing", () => {
    expect(toChannel({ ...raw, playback_url: null }).stream).toBeNull();
  });

  test("chatroomId is null without a chatroom", () => {
    expect(toChannel({ ...raw, chatroom: null }).chatroomId).toBeNull();
  });

  test("handles missing category and verified", () => {
    const ch = toChannel({ ...raw, verified: null, livestream: { ...live, categories: [] } });
    expect(ch.verified).toBe(false);
    expect(ch.stream?.category).toBeNull();
  });
});

describe("toLiveChannel", () => {
  test("maps a livestream listing item", () => {
    expect(toLiveChannel(kickLivestream)).toEqual({
      slug: "n3on",
      username: "N3on",
      avatarUrl: "https://example.com/n3on.webp",
      stream: {
        title: "stream title",
        viewers: 500,
        startedAt: "2026-11-02T10:00:00Z",
        category: "IRL",
      },
      thumbnailUrl: "https://example.com/720.webp",
    });
  });

  test("handles missing category and thumbnail", () => {
    const { stream, thumbnailUrl } = toLiveChannel({ ...kickLivestream, category: null, thumbnail: null });
    expect(stream.category).toBeNull();
    expect(thumbnailUrl).toBeNull();
  });
});

describe("fetchKickChannel", () => {
  test("ok on 200, passing the request init through", async () => {
    const fetcher = fakeFetch(Response.json(raw));
    const init = { headers: { "User-Agent": "test" } };
    expect(await fetchKickChannel("xqc", fetcher, init)).toEqual({ ok: true, raw });
    expect(fetcher.calls).toEqual([{ url: "https://kick.com/api/v2/channels/xqc", init }]);
  });

  test("not_found on invalid handle without fetching", async () => {
    const fetcher = fakeFetch();
    expect(await fetchKickChannel("../etc", fetcher)).toEqual({ ok: false, error: "not_found" });
    expect(fetcher.calls).toHaveLength(0);
  });

  test.each([
    ["404", new Response("", { status: 404 }), "not_found"],
    ["403", new Response("", { status: 403 }), "upstream_error"],
    ["network error", new Error("boom"), "upstream_error"],
    ["non-json body", new Response("<html>"), "upstream_error"],
    ["unexpected json", Response.json({}), "upstream_error"],
  ] as const)("%s → %s", async (_, res, error) => {
    expect(await fetchKickChannel("xqc", fakeFetch(res))).toEqual({ ok: false, error });
  });
});

describe("fetchLiveChannels", () => {
  test("lists channels sorted by viewers, filtered by language", async () => {
    const fetcher = fakeFetch(Response.json(livestreamsBody(kickLivestream)));
    expect(await fetchLiveChannels("en", fetcher)).toEqual({ ok: true, channels: [toLiveChannel(kickLivestream)] });
    expect(fetcher.calls[0]?.url).toBe(
      "https://web.kick.com/api/v1/livestreams?limit=24&sort=viewer_count_desc&language=en",
    );
  });

  test.each([null, "", "english", "E1", "en&x=1"])("ignores language %p", async (language) => {
    const fetcher = fakeFetch(Response.json(livestreamsBody()));
    expect(await fetchLiveChannels(language, fetcher)).toEqual({ ok: true, channels: [] });
    expect(fetcher.calls[0]?.url).toBe("https://web.kick.com/api/v1/livestreams?limit=24&sort=viewer_count_desc");
  });

  test.each([
    ["network error", new Error("boom")],
    ["non-2xx", new Response("", { status: 500 })],
    ["non-json body", new Response("<html>")],
    ["unexpected json", Response.json({ data: {} })],
  ] as const)("upstream_error on %s", async (_, res) => {
    expect(await fetchLiveChannels("en", fakeFetch(res))).toEqual({ ok: false, error: "upstream_error" });
  });
});
