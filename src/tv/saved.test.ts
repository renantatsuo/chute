import { describe, expect, test } from "bun:test";
import { addSaved, MAX_SAVED, parseSaved, removeSaved } from "./saved";

describe("parseSaved", () => {
  test("reads a JSON list of handles", () => expect(parseSaved('["xqc","n3on"]')).toEqual(["xqc", "n3on"]));

  test.each([null, "", "not json", "{}", '"xqc"'])("empty for %p", (raw) => expect(parseSaved(raw)).toEqual([]));

  test("drops invalid entries", () => expect(parseSaved('["ok", 1, "../x", null]')).toEqual(["ok"]));

  test("caps the list", () => {
    const many = JSON.stringify(Array.from({ length: MAX_SAVED + 5 }, (_, i) => `c${i}`));
    expect(parseSaved(many)).toHaveLength(MAX_SAVED);
  });
});

describe("addSaved", () => {
  test("puts the channel first without duplicates", () => {
    expect(addSaved(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(addSaved([], "a")).toEqual(["a"]);
  });

  test("keeps at most MAX_SAVED", () => {
    const full = Array.from({ length: MAX_SAVED }, (_, i) => `c${i}`);
    const next = addSaved(full, "new");
    expect(next).toHaveLength(MAX_SAVED);
    expect(next[0]).toBe("new");
    expect(next).not.toContain(`c${MAX_SAVED - 1}`);
  });
});

test("removeSaved", () => {
  expect(removeSaved(["a", "b"], "a")).toEqual(["b"]);
  expect(removeSaved(["a"], "x")).toEqual(["a"]);
});
