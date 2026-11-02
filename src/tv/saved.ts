import { isValidHandle } from "../shared/kick";

/** Channels the viewer has watched, most recent first. Persisted as a JSON array of slugs. */
export const MAX_SAVED = 12;

export const parseSaved = (json: string | null): string[] => {
  const value: unknown = (() => {
    try {
      return JSON.parse(json ?? "[]");
    } catch {
      return [];
    }
  })();
  return Array.isArray(value)
    ? value.filter((s): s is string => typeof s === "string" && isValidHandle(s)).slice(0, MAX_SAVED)
    : [];
};

export const addSaved = (list: readonly string[], slug: string): string[] =>
  [slug, ...list.filter((s) => s !== slug)].slice(0, MAX_SAVED);

export const removeSaved = (list: readonly string[], slug: string): string[] => list.filter((s) => s !== slug);
