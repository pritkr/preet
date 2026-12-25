export type ShortcutAction =
  | "open_palette"
  | "toggle_play"
  | "seek_back"
  | "seek_forward"
  | "toggle_mute"
  | "toggle_queue"
  | "dismiss_overlay"
  | "theme_studio"
  | "theme_paper"
  | "theme_nocturne"
  | "theme_sleeve"
  | "theme_blood";

export interface ShortcutInput {
  readonly key: string;
  readonly meta?: boolean;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly isTextInputFocused?: boolean;
}

const SINGLE_KEY_ACTIONS: Readonly<Record<string, ShortcutAction>> = {
  " ": "toggle_play",
  space: "toggle_play",
  spacebar: "toggle_play",
  j: "seek_back",
  l: "seek_forward",
  m: "toggle_mute",
  q: "toggle_queue",
  "1": "theme_studio",
  "2": "theme_paper",
  "3": "theme_nocturne",
  "4": "theme_sleeve",
  "5": "theme_blood",
};

function normalizeKey(key: string): string {
  const lowered = key.toLowerCase();
  if (lowered === "space" || lowered === "spacebar") return " ";
  if (lowered === "esc") return "escape";
  return lowered;
}

export function resolveShortcut(input: ShortcutInput): ShortcutAction | null {
  if (typeof input.key !== "string" || input.key.length === 0) return null;
  const key = normalizeKey(input.key);
  const meta = input.meta === true;
  const ctrl = input.ctrl === true;

  if ((meta || ctrl) && key === "k") return "open_palette";
  if (key === "escape") return "dismiss_overlay";

  if (input.isTextInputFocused === true) return null;
  if (meta || ctrl || input.alt === true) return null;

  if (!Object.prototype.hasOwnProperty.call(SINGLE_KEY_ACTIONS, key)) return null;
  return SINGLE_KEY_ACTIONS[key] ?? null;
}
