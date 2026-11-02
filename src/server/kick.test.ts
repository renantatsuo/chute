import { describe, expect, test } from "bun:test";
import { fetchChannel, fetchMasterPlaylist, isValidHandle, toChannel, type KickChannel } from "./kick";

const live = {
  is_live: true,
  session_title: "hello",
  viewer_count: 1234,
  start_time: "2026-11-02 10:00:00",
  categories: [{ name: "Just Chatting" }],
};

const raw: KickChannel = {
  slug: "xqc",
  verified: true,
  playback_url: "https://example.com/live.m3u8?token=t",
  user: { username: "xQc", profile_pic: "https://example.com/pic.webp" },
  livestream: live,
};

/** Returns the given responses in order, one per call; an Error entry makes that call reject. */
const fakeFetch = (...responses: (Response | Error)[]): typeof fetch => {
  let i = 0;
  return Object.assign(
    async () => {
      const res = responses[i++];
      if (!res || res instanceof Error) throw res ?? new Error("unexpected fetch");
      return res;
    },
    { preconnect: () => undefined },
  );
};

describe("isValidHandle", () => {
  test.each(["xqc", "some_user-1"])("accepts %p", (h) => expect(isValidHandle(h)).toBe(true));
  test.each(["", "a/b", "../x", "x".repeat(65)])("rejects %p", (h) => expect(isValidHandle(h)).toBe(false));
});

describe("toChannel", () => {
  test("maps a live channel", () => {
    expect(toChannel(raw)).toEqual({
      slug: "xqc",
      username: "xQc",
      avatarUrl: "https://example.com/pic.webp",
      verified: true,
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

  test("handles missing category and verified", () => {
    const ch = toChannel({ ...raw, verified: null, livestream: { ...live, categories: [] } });
    expect(ch.verified).toBe(false);
    expect(ch.stream?.category).toBeNull();
  });
});

describe("fetchChannel", () => {
  test("ok on 200", async () => {
    const result = await fetchChannel("xqc", fakeFetch(Response.json(raw)));
    expect(result.ok && result.channel.slug).toBe("xqc");
  });

  test("not_found on invalid handle without fetching", async () => {
    expect(await fetchChannel("../etc", fakeFetch(new Error("should not fetch")))).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test.each([
    ["404", fakeFetch(new Response("", { status: 404 })), "not_found"],
    ["403", fakeFetch(new Response("", { status: 403 })), "upstream_error"],
    ["network error", fakeFetch(new Error("boom")), "upstream_error"],
    ["non-json body", fakeFetch(new Response("<html>")), "upstream_error"],
    ["unexpected json", fakeFetch(Response.json({})), "upstream_error"],
  ] as const)("%s → %s", async (_, fetcher, error) => {
    expect(await fetchChannel("xqc", fetcher)).toEqual({ ok: false, error });
  });
});

describe("fetchMasterPlaylist", () => {
  const m3u8 = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://example.com/variant.m3u8\n";

  test("returns upstream master playlist for a live channel", async () => {
    const result = await fetchMasterPlaylist("xqc", fakeFetch(Response.json(raw), new Response(m3u8)));
    expect(result).toEqual({ ok: true, playlist: m3u8 });
  });

  test("propagates channel errors", async () => {
    expect(await fetchMasterPlaylist("xqc", fakeFetch(new Response("", { status: 404 })))).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("not_found when channel is offline", async () => {
    const offline = { ...raw, livestream: { ...live, is_live: false } };
    expect(await fetchMasterPlaylist("xqc", fakeFetch(Response.json(offline)))).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test.each([
    ["network error", new Error("boom")],
    ["non-2xx", new Response("", { status: 403 })],
    ["not a playlist", new Response("<html>")],
    ["broken body", new Response(new ReadableStream({ start: (c) => c.error(new Error("reset")) }))],
  ] as const)("upstream_error on %s", async (_, playlistRes) => {
    expect(await fetchMasterPlaylist("xqc", fakeFetch(Response.json(raw), playlistRes))).toEqual({
      ok: false,
      error: "upstream_error",
    });
  });
});
