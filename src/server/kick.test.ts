import { describe, expect, test } from "bun:test";
import { fakeFetch } from "../shared/fake-fetch";
import { kickChannel as raw, kickLive as live, kickLivestream, livestreamsBody } from "../shared/fixtures";
import { fetchChannel, fetchLive, fetchMasterPlaylist } from "./kick";

const userAgent = (init?: RequestInit): string | undefined =>
  (init?.headers as Record<string, string> | undefined)?.["User-Agent"];

describe("fetchChannel", () => {
  test("normalizes the channel and sends a browser UA", async () => {
    const fetcher = fakeFetch(Response.json(raw));
    const result = await fetchChannel("xqc", fetcher);
    expect(result.ok && result.channel.slug).toBe("xqc");
    expect(userAgent(fetcher.calls[0]?.init)).toContain("Mozilla/5.0");
  });

  test("propagates errors", async () => {
    expect(await fetchChannel("xqc", fakeFetch(new Response("", { status: 404 })))).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});

describe("fetchLive", () => {
  test("lists live channels with a browser UA", async () => {
    const fetcher = fakeFetch(Response.json(livestreamsBody(kickLivestream)));
    const result = await fetchLive("en", fetcher);
    expect(result.ok && result.channels.map((c) => c.slug)).toEqual(["n3on"]);
    expect(userAgent(fetcher.calls[0]?.init)).toContain("Mozilla/5.0");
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
