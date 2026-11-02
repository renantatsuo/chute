import { describe, expect, test } from "bun:test";
import { nearest, type Rect } from "./nav";

const box = (left: number, top: number, width = 100, height = 100): Rect => ({ left, top, width, height });

// A 3×2 grid of cards with a wide search bar above it:
//   [   search   ]
//   [0] [1] [2]
//   [3] [4]
const search = box(0, -200, 500, 80);
const grid = [box(0, 0), box(200, 0), box(400, 0), box(0, 200), box(200, 200)];
const at = (i: number): Rect => grid[i] as Rect;
const others = (i: number): Rect[] => grid.filter((_, j) => j !== i);

describe("nearest", () => {
  test("moves along a row", () => {
    expect(nearest(at(0), [at(1), at(2)], "right")).toBe(0);
    expect(nearest(at(2), [at(0), at(1)], "left")).toBe(1);
  });

  test("moves down keeping the column", () => {
    expect(nearest(at(1), [at(0), at(2), at(3), at(4)], "down")).toBe(3);
  });

  test("prefers an aligned candidate over a closer misaligned one", () => {
    const aligned = box(0, 300);
    const offset = box(150, 150);
    expect(nearest(at(0), [offset, aligned], "down")).toBe(1);
  });

  test("goes up from the grid to the search bar", () => {
    expect(nearest(at(2), [search], "up")).toBe(0);
  });

  test("-1 at the edges", () => {
    expect(nearest(at(2), others(2).slice(0, 2), "right")).toBe(-1);
    expect(nearest(at(3), others(3), "down")).toBe(-1);
    expect(nearest(at(0), [], "left")).toBe(-1);
  });

  test("ignores candidates that are level with the current one in that direction", () => {
    expect(nearest(at(0), [box(0, 0)], "down")).toBe(-1);
  });
});
