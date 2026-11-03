import { describe, expect, test } from "bun:test";
import { fetchSevenTvEmotes } from "./emotes";
import { fakeFetch } from "./fake-fetch";
import { sevenTvEmote } from "./fixtures";

const globalSet = { emotes: [sevenTvEmote("EZ", "g1"), sevenTvEmote("RainTime", "g2", 256)] };
const userBody = { emote_set: { emotes: [sevenTvEmote("Nerd", "c1"), sevenTvEmote("EZ", "c2")] } };

describe("fetchSevenTvEmotes", () => {
  test("merges globals with the channel set; the channel wins", async () => {
    const fetcher = fakeFetch(Response.json(globalSet), Response.json(userBody));
    const emotes = await fetchSevenTvEmotes(676, fetcher);
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      "https://7tv.io/v3/emote-sets/global",
      "https://7tv.io/v3/users/kick/676",
    ]);
    expect([...emotes.keys()].sort()).toEqual(["EZ", "Nerd", "RainTime"]);
    expect(emotes.get("EZ")).toEqual({ name: "EZ", url: "https://cdn.7tv.app/emote/c2/2x.webp", overlay: false });
    expect(emotes.get("RainTime")?.overlay).toBe(true);
  });

  test("globals only when the channel has no 7TV account or set", async () => {
    const notFound = new Response('{"error":"user not found"}', { status: 404 });
    expect([...(await fetchSevenTvEmotes(1, fakeFetch(Response.json(globalSet), notFound))).keys()]).toEqual([
      "EZ",
      "RainTime",
    ]);
    const noSet = Response.json({ emote_set: null });
    expect((await fetchSevenTvEmotes(1, fakeFetch(Response.json(globalSet), noSet))).size).toBe(2);
  });

  test("empty when 7TV is down or sends junk", async () => {
    expect((await fetchSevenTvEmotes(1, fakeFetch(new Error("offline"), new Response("<html>")))).size).toBe(0);
    expect((await fetchSevenTvEmotes(1, fakeFetch(Response.json({ emotes: null }), Response.json({})))).size).toBe(0);
  });
});
