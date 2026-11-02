export type Rect = { left: number; top: number; width: number; height: number };
export type Direction = "up" | "down" | "left" | "right";

// How much perpendicular misalignment costs relative to distance along the direction.
const MISALIGNMENT_WEIGHT = 2;

const center = (r: Rect): { x: number; y: number } => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/**
 * Spatial navigation: index of the candidate closest to `from` in direction `dir`, or -1.
 * Prefers candidates aligned with `from` (same row/column) over merely nearby ones.
 */
export const nearest = (from: Rect, candidates: readonly Rect[], dir: Direction): number => {
  const a = center(from);
  let best = -1;
  let bestScore = Infinity;
  candidates.forEach((rect, i) => {
    const b = center(rect);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const [along, across] = dir === "left" || dir === "right" ? [dx, dy] : [dy, dx];
    const forward = dir === "right" || dir === "down" ? along : -along;
    if (forward <= 1) return;
    const score = forward + MISALIGNMENT_WEIGHT * Math.abs(across);
    if (score < bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
};
