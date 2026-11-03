import type { PlayerState } from "../shared/player";

/** On-screen controls in the watch overlay, operated with ◀ ▶ and OK. */
export type ControlId = "playPause" | "live" | "quality" | "lowLatency" | "chat";
export type ControlItem = { id: ControlId; label: string };

type HlsState = Extract<PlayerState, { engine: "hls" }>;

const seconds = (latency: number): string => `${latency.toFixed(1)}s`;

const liveLabel = ({ latency, behind }: HlsState): string => {
  if (latency === null) return "LIVE";
  return behind ? `Go live (${seconds(latency)} behind)` : `LIVE · ${seconds(latency)}`;
};

export const qualityLabel = ({ selected, current, qualities }: HlsState): string => {
  if (selected === -1) return current ? `Auto (${current})` : "Auto";
  return qualities.find((q) => q.index === selected)?.label ?? "Auto";
};

const playbackItems = (state: Exclude<PlayerState, { engine: "idle" }>): ControlItem[] => {
  const play: ControlItem = { id: "playPause", label: state.paused ? "Play" : "Pause" };
  if (state.engine === "native") return [play, { id: "live", label: "Go live" }]; // the TV picks quality itself
  return [
    play,
    { id: "live", label: liveLabel(state) },
    { id: "quality", label: `Quality: ${qualityLabel(state)}` },
    { id: "lowLatency", label: `Low latency: ${state.lowLatency ? "On" : "Off"}` },
  ];
};

/** `chat` is whether the chat panel is open, or null when the channel has no chat (no control). */
export const controlItems = (state: PlayerState, chat: boolean | null = null): ControlItem[] => {
  if (state.engine === "idle") return [];
  const items = playbackItems(state);
  return chat === null ? items : [...items, { id: "chat", label: `Chat: ${chat ? "On" : "Off"}` }];
};

/** The focused control, falling back to the first when it's not on screen (e.g. native playback). */
export const resolveFocus = (items: readonly ControlItem[], focused: ControlId): ControlId =>
  items.some((item) => item.id === focused) ? focused : (items[0]?.id ?? focused);

/** Moves focus one step left/right, stopping at the ends. */
export const moveControlFocus = (items: readonly ControlItem[], focused: ControlId, step: -1 | 1): ControlId => {
  const index = items.findIndex((item) => item.id === resolveFocus(items, focused));
  return items[Math.min(Math.max(index + step, 0), items.length - 1)]?.id ?? focused;
};

/** OK on the quality control cycles Auto → best → … → lowest → Auto. */
export const nextQuality = ({ selected, qualities }: HlsState): number => {
  const cycle = [-1, ...qualities.map((q) => q.index)];
  return cycle[(cycle.indexOf(selected) + 1) % cycle.length] ?? -1;
};
