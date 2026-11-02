import { describe, expect, test } from "bun:test";
import { fakeFetch } from "../shared/fake-fetch";
import { kickChannel, kickLivestream, livestreamsBody } from "../shared/fixtures";
import { toChannel, toLiveChannel } from "../shared/kick";
import type { LiveResult } from "../shared/types";
import { createSource, resolveSourceConfig } from "./source";

describe("resolveSourceConfig", () => {
  const file = { protocol: "file:", origin: "null" };
  const http = { protocol: "http:", origin: "http://localhost:3000" };

  test("packaged app talks to Kick directly", () => {
    expect(resolveSourceConfig(null, file)).toEqual({ kind: "direct" });
  });

  test("a baked-in server wins, without trailing slashes", () => {
    expect(resolveSourceConfig("http://tv-proxy:3000//", file)).toEqual({ kind: "proxy", base: "http://tv-proxy:3000" });
  });

  test("served over http(s) proxies through the serving origin", () => {
    expect(resolveSourceConfig(null, http)).toEqual({ kind: "proxy", base: "http://localhost:3000" });
    expect(resolveSourceConfig(null, { protocol: "https:", origin: "https://x.dev" })).toEqual({
      kind: "proxy",
      base: "https://x.dev",
    });
  });
});

describe("direct source", () => {
  test("channel carries the signed playback url", async () => {
    const source = createSource({ kind: "direct" }, fakeFetch(Response.json(kickChannel)));
    expect(await source.channel("xqc")).toEqual({
      ok: true,
      channel: toChannel(kickChannel),
      src: kickChannel.playback_url,
    });
  });

  test("offline channel has no src", async () => {
    const offline = { ...kickChannel, livestream: null };
    const result = await createSource({ kind: "direct" }, fakeFetch(Response.json(offline))).channel("xqc");
    expect(result.ok && result.src).toBeNull();
  });

  test("propagates errors", async () => {
    const source = createSource({ kind: "direct" }, fakeFetch(new Response("", { status: 404 })));
    expect(await source.channel("xqc")).toEqual({ ok: false, error: "not_found" });
  });

  test("live listing comes straight from Kick", async () => {
    const fetcher = fakeFetch(Response.json(livestreamsBody(kickLivestream)));
    const result = await createSource({ kind: "direct" }, fetcher).live("en");
    expect(result).toEqual({ ok: true, channels: [toLiveChannel(kickLivestream)] });
    expect(fetcher.calls[0]?.url).toStartWith("https://web.kick.com/");
  });
});

describe("proxy source", () => {
  const base = "http://proxy:3000";
  const channel = toChannel(kickChannel);

  test("channel plays the server's master playlist proxy", async () => {
    const fetcher = fakeFetch(Response.json({ ok: true, channel }));
    expect(await createSource({ kind: "proxy", base }, fetcher).channel("XQC")).toEqual({
      ok: true,
      channel,
      src: "http://proxy:3000/api/channels/xqc/master.m3u8",
    });
    expect(fetcher.calls[0]?.url).toBe("http://proxy:3000/api/channels/XQC");
  });

  test("offline channel has no src", async () => {
    const fetcher = fakeFetch(Response.json({ ok: true, channel: { ...channel, stream: null } }));
    const result = await createSource({ kind: "proxy", base }, fetcher).channel("xqc");
    expect(result.ok && result.src).toBeNull();
  });

  test("passes server errors through", async () => {
    const fetcher = fakeFetch(Response.json({ ok: false, error: "not_found" }, { status: 404 }));
    expect(await createSource({ kind: "proxy", base }, fetcher).channel("nope")).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test.each([
    ["network error", new Error("down")],
    ["non-json body", new Response("<html>")],
  ] as const)("upstream_error on %s", async (_, res) => {
    const source = createSource({ kind: "proxy", base }, fakeFetch(res, res instanceof Error ? res : new Response("x")));
    expect(await source.channel("xqc")).toEqual({ ok: false, error: "upstream_error" });
    expect(await source.live(null)).toEqual({ ok: false, error: "upstream_error" });
  });

  test("live listing goes through /api/live", async () => {
    const body: LiveResult = { ok: true, channels: [toLiveChannel(kickLivestream)] };
    const fetcher = fakeFetch(Response.json(body), Response.json(body));
    const source = createSource({ kind: "proxy", base }, fetcher);
    expect(await source.live("pt")).toEqual(body);
    await source.live(null);
    expect(fetcher.calls.map((c) => c.url)).toEqual(["http://proxy:3000/api/live?language=pt", "http://proxy:3000/api/live"]);
  });
});
