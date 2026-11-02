import { expect, test } from "bun:test";
import { formatViewers, handleFromPath } from "./format";

test.each([
  ["/xqc", "xqc"],
  ["/XQC/", "xqc"],
  ["/", null],
  ["", null],
  ["/a/b", null],
])("handleFromPath(%p) → %p", (path, expected) => expect(handleFromPath(path)).toBe(expected));

test.each([
  [12, "12 watching"],
  [1234, "1.2K watching"],
  [181120, "181.1K watching"],
])("formatViewers(%p) → %p", (n, expected) => expect(formatViewers(n)).toBe(expected));
