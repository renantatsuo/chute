/** Remote-control actions the app understands. */
export type Action =
  | "up"
  | "down"
  | "left"
  | "right"
  | "enter"
  | "back"
  | "playPause"
  | "next"
  | "prev"
  | "remove"
  | "chat";

/** Samsung remote keys that must be registered via `tizen.tvinputdevice.registerKey` to be delivered. */
export const TIZEN_KEYS = ["MediaPlayPause", "MediaPlay", "MediaPause", "ChannelUp", "ChannelDown", "ColorF0Red", "ColorF1Green"];

// Tizen key codes, plus desktop-keyboard equivalents for development in a browser.
const KEYMAP: Record<number, Action> = {
  37: "left",
  38: "up",
  39: "right",
  40: "down",
  13: "enter",
  65376: "enter", // IME "Done"
  10009: "back", // Return
  65385: "back", // IME "Cancel"
  27: "back", // Escape
  10252: "playPause",
  415: "playPause", // Play
  19: "playPause", // Pause
  32: "playPause", // Space
  427: "next", // Channel up
  33: "next", // Page up
  428: "prev", // Channel down
  34: "prev", // Page down
  403: "remove", // Red
  46: "remove", // Delete
  404: "chat", // Green
  67: "chat", // C
};

// While typing, only keys that can't be part of text editing are actions.
const TEXT_SAFE = new Set<Action>(["up", "down", "enter", "back"]);
const TEXT_EDITING_CODES = new Set([32, 46]);

export const toAction = (keyCode: number, typing: boolean): Action | null => {
  const action = KEYMAP[keyCode] ?? null;
  if (!typing || !action) return action;
  return TEXT_SAFE.has(action) && !TEXT_EDITING_CODES.has(keyCode) ? action : null;
};
