import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { LiveStream } from "../shared/types";
import { $, card, describe as describeStream, renderControls, renderRow, setBackdrop, type CardData } from "./ui";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const stream: LiveStream = { title: "hello", viewers: 1234, startedAt: "2026-11-02T10:00:00Z", category: "IRL" };
const live: CardData = {
  slug: "n3on",
  username: "N3on",
  avatarUrl: "https://example.com/a.webp",
  stream,
  thumbnailUrl: "https://example.com/t.webp",
};
const offline: CardData = { ...live, stream: null };

const texts = (node: Element, selector: string): string[] =>
  Array.from(node.querySelectorAll(selector), (n) => n.textContent ?? "");

describe("$", () => {
  test("returns the element by id", () => {
    document.body.innerHTML = '<div id="x"></div>';
    expect($("x").id).toBe("x");
  });

  test("throws when missing", () => expect(() => $("nope")).toThrow("missing #nope"));
});

describe("describe", () => {
  test("viewers and category", () => expect(describeStream(stream)).toBe("1.2K watching · IRL"));
  test("viewers only without category", () => expect(describeStream({ ...stream, category: null })).toBe("1.2K watching"));
  test("offline", () => expect(describeStream(null)).toBe("Offline"));
});

describe("card", () => {
  test("live channel: thumbnail, LIVE badge, title and details", () => {
    const node = card(live, "live");
    expect(node.dataset.slug).toBe("n3on");
    expect(node.dataset.key).toBe("live:n3on");
    expect(node.className).toBe("card focusable");
    expect(node.querySelector<HTMLElement>(".thumb")?.style.backgroundImage).toContain("https://example.com/t.webp");
    expect(texts(node, ".badge")).toEqual(["LIVE"]);
    expect(texts(node, ".card-text > *")).toEqual(["N3on", "hello", "1.2K watching · IRL"]);
    expect(node.querySelector("img")?.getAttribute("src")).toBe("https://example.com/a.webp");
  });

  test("offline channel: avatar as thumbnail, no badge", () => {
    const node = card(offline, "saved");
    expect(node.className).toContain("offline");
    expect(node.querySelector<HTMLElement>(".thumb")?.style.backgroundImage).toContain("https://example.com/a.webp");
    expect(node.querySelector(".badge")).toBeNull();
    expect(texts(node, ".card-text > *")).toEqual(["N3on", "", "Offline"]);
  });

  test("live without thumbnail falls back to the avatar; no images at all leaves it blank", () => {
    const noThumb = card({ ...live, thumbnailUrl: null }, "live");
    expect(noThumb.querySelector<HTMLElement>(".thumb")?.style.backgroundImage).toContain("a.webp");
    const bare = card({ ...offline, avatarUrl: null }, "saved");
    expect(bare.querySelector<HTMLElement>(".thumb")?.style.backgroundImage).toBe("");
    expect(bare.querySelector("img")?.getAttribute("src")).toBe("");
  });

  test("escapes quotes in image urls", () => {
    const node = card({ ...live, thumbnailUrl: 'https://x/a"b.webp' }, "live");
    expect(node.querySelector<HTMLElement>(".thumb")?.style.backgroundImage).toBe('url("https://x/a%22b.webp")');
  });
});

describe("renderRow", () => {
  test("replaces the row's cards", () => {
    const row = document.createElement("div");
    renderRow(row, [live, offline], "saved");
    renderRow(row, [{ ...live, slug: "other" }], "saved");
    expect(Array.from(row.children, (c) => (c as HTMLElement).dataset.slug)).toEqual(["other"]);
  });
});

describe("setBackdrop", () => {
  test("sets a dimmed image and clears it", () => {
    const node = document.createElement("div");
    setBackdrop(node, "https://example.com/a.webp");
    expect(node.style.backgroundImage).toContain("https://example.com/a.webp");
    setBackdrop(node, null);
    expect(node.style.backgroundImage).toBe("");
  });
});

describe("renderControls", () => {
  test("renders items in order with the focused one marked", () => {
    const container = document.createElement("div");
    container.textContent = "stale";
    renderControls(
      container,
      [
        { id: "playPause", label: "Pause" },
        { id: "quality", label: "Quality: Auto" },
      ],
      "quality",
    );
    expect(texts(container, ".control")).toEqual(["Pause", "Quality: Auto"]);
    expect(Array.from(container.children, (n) => (n as HTMLElement).dataset.control)).toEqual(["playPause", "quality"]);
    expect(texts(container, ".focused")).toEqual(["Quality: Auto"]);
  });
});
