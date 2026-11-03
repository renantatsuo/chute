import { afterEach, expect, spyOn, test } from "bun:test";
import { logger } from "./logger";

const out = spyOn(process.stdout, "write").mockImplementation(() => true);
const err = spyOn(process.stderr, "write").mockImplementation(() => true);
afterEach(() => {
  out.mockClear();
  err.mockClear();
});

test("info goes to stdout; warn and error to stderr, timestamped", () => {
  logger.info("up");
  logger.warn("slow");
  logger.error("down");
  expect(out.mock.calls.map(([line]) => String(line))).toEqual([expect.stringMatching(/^\[\d{4}-.+Z\] INFO up\n$/)]);
  expect(err.mock.calls.map(([line]) => String(line).replace(/^\[.+?\] /, ""))).toEqual(["WARN slow\n", "ERROR down\n"]);
});
