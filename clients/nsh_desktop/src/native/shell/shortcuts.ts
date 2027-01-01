/**
 * Preet desktop v1 global shortcut map.
 * Pure, prototype-safe keyboard resolution shared by the shell and tests.
 */

export type ShortcutAction =
  | "focus_search"
  | "settings"
  | "toggle_play"
  | "seek_back"
  | "seek_forward"
  | "toggle_mute"
  | "toggle_queue"
  | "dismiss_overlay"
  | "open_palette"
  | "next_track"
  | "prev_track"
  | "toggle_lyrics"
  | "toggle_stage"
  | "toggle_like"
  | "toggle_captions"
  | "speed_down"
  | "speed_up"
  | "prev_chapter"
  | "next_chapter"
  | "media_play_pause"
  | "media_next"
  | "media_prev"
  | "media_stop"
  | "volume_up"
  | "volume_down"
  | "volume_mute"
  | "reorder_up"
  | "reorder_down";

export interface ShortcutInput {
  readonly key: string;
  readonly meta?: boolean;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly isTextInputFocused?: boolean;
}

export interface ShortcutReferenceEntry {
  readonly keys: string;
  readonly action: ShortcutAction;
  readonly description: string;
}

const SINGLE_KEY_ACTIONS: Readonly<Record<string, ShortcutAction>> = {
  " ": "toggle_play",
  j: "seek_back",
  k: "toggle_play",
  l: "seek_forward",
  m: "toggle_mute",
  q: "toggle_queue",
  n: "next_track",
  p: "prev_track",
  y: "toggle_lyrics",
  f: "toggle_stage",
  h: "toggle_like",
  c: "toggle_captions",
  "<": "speed_down",
  ">": "speed_up",
  "[": "prev_chapter",
  "]": "next_chapter",
};

const HARDWARE_MEDIA_KEY_ACTIONS: ReadonlyMap<string, ShortcutAction> = new Map<string, ShortcutAction>([
  ["mediaplaypause", "media_play_pause"],
  ["mediatracknext", "media_next"],
  ["mediatrackprevious", "media_prev"],
  ["mediastop", "media_stop"],
  ["audiovolumeup", "volume_up"],
  ["audiovolumedown", "volume_down"],
  ["audiovolumemute", "volume_mute"],
]);

const REORDER_ACTIONS: ReadonlyMap<string, ShortcutAction> = new Map<string, ShortcutAction>([
  ["arrowup", "reorder_up"],
  ["arrowdown", "reorder_down"],
]);

/** UI help menu reference: one entry per ShortcutAction. */
export const SHORTCUT_REFERENCE: readonly ShortcutReferenceEntry[] = [
  { keys: "/ or ⌘F / Ctrl+F", action: "focus_search", description: "Focus search" },
  { keys: "⌘, / Ctrl+,", action: "settings", description: "Open settings" },
  { keys: "Space or K", action: "toggle_play", description: "Play or pause" },
  { keys: "J", action: "seek_back", description: "Seek backward" },
  { keys: "L", action: "seek_forward", description: "Seek forward" },
  { keys: "M", action: "toggle_mute", description: "Mute or unmute" },
  { keys: "Q", action: "toggle_queue", description: "Toggle queue" },
  { keys: "Escape", action: "dismiss_overlay", description: "Close overlay" },
  { keys: "⌘K / Ctrl+K", action: "open_palette", description: "Open command palette" },
  { keys: "N", action: "next_track", description: "Next track" },
  { keys: "P", action: "prev_track", description: "Previous track" },
  { keys: "Y", action: "toggle_lyrics", description: "Toggle lyrics" },
  { keys: "F", action: "toggle_stage", description: "Toggle stage" },
  { keys: "H", action: "toggle_like", description: "Like current track" },
  { keys: "C", action: "toggle_captions", description: "Toggle captions" },
  { keys: "< or Shift+,", action: "speed_down", description: "Decrease playback speed" },
  { keys: "> or Shift+.", action: "speed_up", description: "Increase playback speed" },
  { keys: "[", action: "prev_chapter", description: "Previous chapter" },
  { keys: "]", action: "next_chapter", description: "Next chapter" },
  { keys: "Media Play/Pause", action: "media_play_pause", description: "Hardware play or pause" },
  { keys: "Media Next", action: "media_next", description: "Hardware next track" },
  { keys: "Media Previous", action: "media_prev", description: "Hardware previous track" },
  { keys: "Media Stop", action: "media_stop", description: "Hardware stop" },
  { keys: "Volume Up", action: "volume_up", description: "Hardware volume up" },
  { keys: "Volume Down", action: "volume_down", description: "Hardware volume down" },
  { keys: "Volume Mute", action: "volume_mute", description: "Hardware volume mute" },
  { keys: "Alt+↑", action: "reorder_up", description: "Move queue item up" },
  { keys: "Alt+↓", action: "reorder_down", description: "Move queue item down" },
];

function normalizeKey(key: string): string {
  const lowered = key.toLowerCase();
  if (lowered === "space" || lowered === "spacebar") return " ";
  if (lowered === "esc") return "escape";
  return lowered;
}

export function isHardwareMediaKey(key: string): boolean {
  if (typeof key !== "string" || key.length === 0) return false;
  return HARDWARE_MEDIA_KEY_ACTIONS.has(key.toLowerCase());
}

export function resolveShortcut(input: ShortcutInput): ShortcutAction | null {
  if (typeof input.key !== "string" || input.key.length === 0) return null;
  const key = normalizeKey(input.key);
  const meta = input.meta === true;
  const ctrl = input.ctrl === true;
  const alt = input.alt === true;
  const shift = input.shift === true;

  const mediaAction = HARDWARE_MEDIA_KEY_ACTIONS.get(key);
  if (mediaAction !== undefined) return mediaAction;

  if (key === "f" && (meta || ctrl)) return "focus_search";
  if (key === "k" && (meta || ctrl)) return "open_palette";
  if (key === "," && (meta || ctrl)) return "settings";
  if (key === "escape") return "dismiss_overlay";

  if (input.isTextInputFocused !== true && alt && !meta && !ctrl) {
    const reorderAction = REORDER_ACTIONS.get(key);
    if (reorderAction !== undefined) return reorderAction;
  }

  if (input.isTextInputFocused === true) return null;
  if (meta || ctrl || alt) return null;

  if (key === "/") return "focus_search";
  // Shift+, and Shift+. arrive as "," / "." with shift on some keyboards; others report "<" / ">".
  if (shift && key === ",") return "speed_down";
  if (shift && key === ".") return "speed_up";
  if (!Object.prototype.hasOwnProperty.call(SINGLE_KEY_ACTIONS, key)) {
    return null;
  }
  return SINGLE_KEY_ACTIONS[key] ?? null;
}
