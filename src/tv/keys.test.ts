import { describe, expect, test } from "bun:test";
import { toAction } from "./keys";

describe("toAction", () => {
  test.each([
    [37, "left"],
    [38, "up"],
    [39, "right"],
    [40, "down"],
    [13, "enter"],
    [10009, "back"],
    [27, "back"],
    [10252, "playPause"],
    [415, "playPause"],
    [19, "playPause"],
    [32, "playPause"],
    [427, "next"],
    [428, "prev"],
    [403, "remove"],
    [46, "remove"],
    [404, "chat"], // Green
    [67, "chat"], // C
  ] as const)("keyCode %p → %p", (code, action) => expect(toAction(code, false)).toBe(action));

  test("unknown keys are ignored", () => {
    expect(toAction(65, false)).toBeNull();
    expect(toAction(65, true)).toBeNull();
  });

  describe("while typing", () => {
    test.each([
      [38, "up"],
      [40, "down"],
      [13, "enter"],
      [65376, "enter"], // IME Done
      [10009, "back"],
      [65385, "back"], // IME Cancel
    ] as const)("keyCode %p → %p", (code, action) => expect(toAction(code, true)).toBe(action));

    test.each([37, 39, 32, 46, 8, 403, 427, 404, 67])("keyCode %p is left to the text field", (code) =>
      expect(toAction(code, true)).toBeNull(),
    );
  });
});
