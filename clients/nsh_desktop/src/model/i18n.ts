// Lightweight Preet desktop internationalization (i18n) dictionary & helpers.
// Zero "nsh" imports, zero raw color literals, zero runtime traps on bad inputs.

export type LocaleId = "en" | "hi" | "hi-Latn" | "es";
export type TextDirection = "ltr" | "rtl";
export type PluralCategory = "one" | "other";

export interface LocaleMetadata {
  readonly id: LocaleId;
  readonly label: string;
  readonly nativeLabel: string;
  readonly direction: TextDirection;
}

export type TranslationParams = Readonly<
  Record<string, string | number | boolean | null | undefined>
>;

export interface PluralForms {
  readonly one: string;
  readonly other: string;
}

export const DEFAULT_LOCALE: LocaleId = "en";

export const SUPPORTED_LOCALES: readonly LocaleId[] = [
  "en",
  "hi",
  "hi-Latn",
  "es",
];

export const LOCALE_METADATA: Readonly<Record<LocaleId, LocaleMetadata>> = {
  en: { id: "en", label: "English", nativeLabel: "English", direction: "ltr" },
  hi: { id: "hi", label: "Hindi", nativeLabel: "हिन्दी", direction: "ltr" },
  "hi-Latn": {
    id: "hi-Latn",
    label: "Hinglish",
    nativeLabel: "Hinglish",
    direction: "ltr",
  },
  es: { id: "es", label: "Spanish", nativeLabel: "Español", direction: "ltr" },
};

const RTL_LANGUAGE_SUBTAGS = new Set<string>([
  "ar",
  "ckb",
  "dv",
  "fa",
  "he",
  "iw",
  "ps",
  "ur",
  "yi",
]);

const EN_MESSAGES = {
  // Navigation
  "nav.home": "Home",
  "nav.search": "Search",
  "nav.library": "Library",
  "nav.collection": "Collection",
  "nav.songs": "Songs",
  "nav.albums": "Albums",
  "nav.playlists": "Playlists",
  "nav.back": "Back",
  "nav.queue": "Queue",
  "nav.nowPlaying": "Now Playing",
  "nav.settings": "Settings",

  // Player
  "player.play": "Play",
  "player.pause": "Pause",
  "player.previous": "Previous",
  "player.next": "Next",
  "player.shuffle": "Shuffle",
  "player.repeat": "Repeat",
  "player.repeatOff": "Repeat off",
  "player.repeatAll": "Repeat all",
  "player.repeatOne": "Repeat one",
  "player.mute": "Mute",
  "player.unmute": "Unmute",
  "player.volume": "Volume",
  "player.volumePercent": "Volume {percent}%",
  "player.seek": "Seek",
  "player.lyrics": "Lyrics",
  "player.addToQueue": "Add to queue",
  "player.clearQueue": "Clear queue",
  "player.undo": "Undo",
  "player.nowPlayingTrack": "Playing {title} by {artist}",
  "player.boostWarning": "Volume above 150% may cause distortion or hearing fatigue.",
  "player.statusIdle": "Idle",
  "player.statusLoading": "Loading",
  "player.statusBuffering": "Buffering",
  "player.statusPlaying": "Playing",
  "player.statusPaused": "Paused",
  "player.statusEnded": "Ended",
  "player.statusError": "Playback error",

  // Settings
  "settings.title": "Settings",
  "settings.appearance": "Appearance",
  "settings.themeSystem": "System",
  "settings.themeStudioDark": "Studio Dark",
  "settings.themePaperLight": "Paper Light",
  "settings.language": "Language",
  "settings.audio": "Audio",
  "settings.volumeBoost": "Volume boost",
  "settings.sleepTimer": "Sleep timer",
  "settings.equalizer": "Equalizer",
  "settings.offline": "Offline downloads",
  "settings.about": "About Preet",
  "settings.resetDefaults": "Reset defaults",

  // Plurals
  "plural.track.one": "{count} track",
  "plural.track.other": "{count} tracks",
  "plural.album.one": "{count} album",
  "plural.album.other": "{count} albums",
  "plural.playlist.one": "{count} playlist",
  "plural.playlist.other": "{count} playlists",
  "plural.minute.one": "{count} minute",
  "plural.minute.other": "{count} minutes",
  "plural.removedTrack.one": "Removed {count} track",
  "plural.removedTrack.other": "Removed {count} tracks",
} as const;

export type MessageKey = keyof typeof EN_MESSAGES;
export type MessageDictionary = Readonly<Record<MessageKey, string>>;

const HI_MESSAGES: MessageDictionary = {
  // Navigation
  "nav.home": "होम",
  "nav.search": "खोजें",
  "nav.library": "लाइब्रेरी",
  "nav.collection": "संग्रह",
  "nav.songs": "गीत",
  "nav.albums": "एल्बम",
  "nav.playlists": "प्लेलिस्ट",
  "nav.back": "वापस",
  "nav.queue": "कतार",
  "nav.nowPlaying": "अभी बज रहा है",
  "nav.settings": "सेटिंग्स",

  // Player
  "player.play": "चलाएँ",
  "player.pause": "रोकें",
  "player.previous": "पिछला",
  "player.next": "अगला",
  "player.shuffle": "शफल",
  "player.repeat": "दोहराएँ",
  "player.repeatOff": "दोहराना बंद",
  "player.repeatAll": "सभी दोहराएँ",
  "player.repeatOne": "एक दोहराएँ",
  "player.mute": "म्यूट",
  "player.unmute": "अनम्यूट",
  "player.volume": "आवाज़",
  "player.volumePercent": "आवाज़ {percent}%",
  "player.seek": "आगे-पीछे करें",
  "player.lyrics": "बोल",
  "player.addToQueue": "कतार में जोड़ें",
  "player.clearQueue": "कतार साफ़ करें",
  "player.undo": "पूर्ववत करें",
  "player.nowPlayingTrack": "{artist} का {title} बज रहा है",
  "player.boostWarning": "150% से अधिक आवाज़ से विकृति या कानों को थकान हो सकती है।",
  "player.statusIdle": "निष्क्रिय",
  "player.statusLoading": "लोड हो रहा है",
  "player.statusBuffering": "बफ़र हो रहा है",
  "player.statusPlaying": "बज रहा है",
  "player.statusPaused": "रुका हुआ",
  "player.statusEnded": "समाप्त",
  "player.statusError": "प्लेबैक त्रुटि",

  // Settings
  "settings.title": "सेटिंग्स",
  "settings.appearance": "रूप",
  "settings.themeSystem": "सिस्टम",
  "settings.themeStudioDark": "स्टूडियो डार्क",
  "settings.themePaperLight": "पेपर लाइट",
  "settings.language": "भाषा",
  "settings.audio": "ऑडियो",
  "settings.volumeBoost": "आवाज़ बूस्ट",
  "settings.sleepTimer": "स्लीप टाइमर",
  "settings.equalizer": "इक्वलाइज़र",
  "settings.offline": "ऑफ़लाइन डाउनलोड",
  "settings.about": "प्रीत के बारे में",
  "settings.resetDefaults": "डिफ़ॉल्ट रीसेट करें",

  // Plurals
  "plural.track.one": "{count} गीत",
  "plural.track.other": "{count} गीत",
  "plural.album.one": "{count} एल्बम",
  "plural.album.other": "{count} एल्बम",
  "plural.playlist.one": "{count} प्लेलिस्ट",
  "plural.playlist.other": "{count} प्लेलिस्ट",
  "plural.minute.one": "{count} मिनट",
  "plural.minute.other": "{count} मिनट",
  "plural.removedTrack.one": "{count} गीत हटाया गया",
  "plural.removedTrack.other": "{count} गीत हटाए गए",
};

const HI_LATN_MESSAGES: MessageDictionary = {
  // Navigation
  "nav.home": "Home",
  "nav.search": "Khojein",
  "nav.library": "Library",
  "nav.collection": "Collection",
  "nav.songs": "Gaane",
  "nav.albums": "Albums",
  "nav.playlists": "Playlists",
  "nav.back": "Wapas",
  "nav.queue": "Queue",
  "nav.nowPlaying": "Abhi baj raha hai",
  "nav.settings": "Settings",

  // Player
  "player.play": "Play karo",
  "player.pause": "Roko",
  "player.previous": "Pichhla",
  "player.next": "Agla",
  "player.shuffle": "Shuffle",
  "player.repeat": "Repeat",
  "player.repeatOff": "Repeat band",
  "player.repeatAll": "Sab repeat",
  "player.repeatOne": "Ek repeat",
  "player.mute": "Mute",
  "player.unmute": "Unmute",
  "player.volume": "Volume",
  "player.volumePercent": "Volume {percent}%",
  "player.seek": "Seek",
  "player.lyrics": "Lyrics",
  "player.addToQueue": "Queue mein jodo",
  "player.clearQueue": "Queue saaf karo",
  "player.undo": "Undo",
  "player.nowPlayingTrack": "{artist} ka {title} baj raha hai",
  "player.boostWarning": "150% se zyada volume se awaz phat sakti hai.",
  "player.statusIdle": "Idle",
  "player.statusLoading": "Load ho raha hai",
  "player.statusBuffering": "Buffer ho raha hai",
  "player.statusPlaying": "Baj raha hai",
  "player.statusPaused": "Ruka hua",
  "player.statusEnded": "Khatam",
  "player.statusError": "Playback error",

  // Settings
  "settings.title": "Settings",
  "settings.appearance": "Look",
  "settings.themeSystem": "System",
  "settings.themeStudioDark": "Studio Dark",
  "settings.themePaperLight": "Paper Light",
  "settings.language": "Bhasha",
  "settings.audio": "Audio",
  "settings.volumeBoost": "Volume boost",
  "settings.sleepTimer": "Sleep timer",
  "settings.equalizer": "Equalizer",
  "settings.offline": "Offline downloads",
  "settings.about": "Preet ke baare mein",
  "settings.resetDefaults": "Default reset karo",

  // Plurals
  "plural.track.one": "{count} gaana",
  "plural.track.other": "{count} gaane",
  "plural.album.one": "{count} album",
  "plural.album.other": "{count} albums",
  "plural.playlist.one": "{count} playlist",
  "plural.playlist.other": "{count} playlists",
  "plural.minute.one": "{count} minute",
  "plural.minute.other": "{count} minutes",
  "plural.removedTrack.one": "{count} gaana hataya gaya",
  "plural.removedTrack.other": "{count} gaane hataye gaye",
};

const ES_MESSAGES: MessageDictionary = {
  // Navigation
  "nav.home": "Inicio",
  "nav.search": "Buscar",
  "nav.library": "Biblioteca",
  "nav.collection": "Colección",
  "nav.songs": "Canciones",
  "nav.albums": "Álbumes",
  "nav.playlists": "Listas",
  "nav.back": "Atrás",
  "nav.queue": "Cola",
  "nav.nowPlaying": "Reproduciendo",
  "nav.settings": "Ajustes",

  // Player
  "player.play": "Reproducir",
  "player.pause": "Pausar",
  "player.previous": "Anterior",
  "player.next": "Siguiente",
  "player.shuffle": "Aleatorio",
  "player.repeat": "Repetir",
  "player.repeatOff": "Repetir desactivado",
  "player.repeatAll": "Repetir todo",
  "player.repeatOne": "Repetir una",
  "player.mute": "Silenciar",
  "player.unmute": "Activar sonido",
  "player.volume": "Volumen",
  "player.volumePercent": "Volumen {percent}%",
  "player.seek": "Buscar posición",
  "player.lyrics": "Letra",
  "player.addToQueue": "Añadir a la cola",
  "player.clearQueue": "Limpiar cola",
  "player.undo": "Deshacer",
  "player.nowPlayingTrack": "Reproduciendo {title} de {artist}",
  "player.boostWarning": "Un volumen superior al 150% puede causar distorsión o fatiga auditiva.",
  "player.statusIdle": "En espera",
  "player.statusLoading": "Cargando",
  "player.statusBuffering": "Almacenando en búfer",
  "player.statusPlaying": "Reproduciendo",
  "player.statusPaused": "En pausa",
  "player.statusEnded": "Finalizado",
  "player.statusError": "Error de reproducción",

  // Settings
  "settings.title": "Ajustes",
  "settings.appearance": "Apariencia",
  "settings.themeSystem": "Sistema",
  "settings.themeStudioDark": "Studio Dark",
  "settings.themePaperLight": "Paper Light",
  "settings.language": "Idioma",
  "settings.audio": "Audio",
  "settings.volumeBoost": "Amplificación de volumen",
  "settings.sleepTimer": "Temporizador",
  "settings.equalizer": "Ecualizador",
  "settings.offline": "Descargas sin conexión",
  "settings.about": "Acerca de Preet",
  "settings.resetDefaults": "Restablecer valores",

  // Plurals
  "plural.track.one": "{count} pista",
  "plural.track.other": "{count} pistas",
  "plural.album.one": "{count} álbum",
  "plural.album.other": "{count} álbumes",
  "plural.playlist.one": "{count} lista",
  "plural.playlist.other": "{count} listas",
  "plural.minute.one": "{count} minuto",
  "plural.minute.other": "{count} minutos",
  "plural.removedTrack.one": "Se eliminó {count} pista",
  "plural.removedTrack.other": "Se eliminaron {count} pistas",
};

export const MESSAGES: Readonly<Record<LocaleId, MessageDictionary>> = {
  en: EN_MESSAGES,
  hi: HI_MESSAGES,
  "hi-Latn": HI_LATN_MESSAGES,
  es: ES_MESSAGES,
};

export const MESSAGE_KEYS: readonly MessageKey[] = Object.keys(
  EN_MESSAGES,
) as MessageKey[];

export function isSupportedLocale(value: string): value is LocaleId {
  return Object.prototype.hasOwnProperty.call(MESSAGES, value);
}

export function normalizeLocale(input: string | null | undefined): LocaleId {
  if (typeof input !== "string") return DEFAULT_LOCALE;
  const trimmed = input.trim().replace(/_/g, "-");
  if (!trimmed) return DEFAULT_LOCALE;

  if (isSupportedLocale(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  if (lower === "hi-latn" || lower.startsWith("hi-latn-")) return "hi-Latn";
  if (lower === "hi" || lower.startsWith("hi-")) return "hi";
  if (lower === "es" || lower.startsWith("es-")) return "es";
  if (lower === "en" || lower.startsWith("en-")) return "en";

  return DEFAULT_LOCALE;
}

export function getLocaleMetadata(
  locale: LocaleId | string | null | undefined,
): LocaleMetadata {
  return LOCALE_METADATA[normalizeLocale(locale)];
}

export function getTextDirection(
  locale: LocaleId | string | null | undefined,
): TextDirection {
  if (typeof locale === "string") {
    const trimmed = locale.trim().replace(/_/g, "-");
    if (isSupportedLocale(trimmed)) {
      return LOCALE_METADATA[trimmed].direction;
    }
    const baseSubtag = trimmed.toLowerCase().split("-")[0] ?? "";
    if (RTL_LANGUAGE_SUBTAGS.has(baseSubtag)) return "rtl";
  }
  return LOCALE_METADATA[normalizeLocale(locale)].direction;
}

export function interpolate(
  template: string,
  params?: TranslationParams,
): string {
  if (typeof template !== "string") return "";
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return match;
    const value = params[name];
    if (value === null || value === undefined) return match;
    return String(value);
  });
}

export function selectPluralForm(count: number, forms: PluralForms): string {
  if (!forms || typeof forms !== "object") return "";
  const category: PluralCategory =
    Number.isFinite(count) && count === 1 ? "one" : "other";
  const value = forms[category];
  return typeof value === "string" ? value : "";
}

function safeMessageKey(key: unknown): string {
  if (typeof key === "string") return key;
  if (key === null || key === undefined) return "";
  try {
    return typeof key === "symbol" ? key.toString() : String(key);
  } catch {
    return "";
  }
}

function lookupRawMessage(
  dictionary: Readonly<Record<string, string>> | undefined,
  key: string,
): string | undefined {
  if (!dictionary) return undefined;
  if (!Object.prototype.hasOwnProperty.call(dictionary, key)) return undefined;
  const value = dictionary[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function t(
  locale: LocaleId | string | null | undefined,
  key: MessageKey | (string & {}),
  params?: TranslationParams,
): string {
  const resolvedLocale = normalizeLocale(locale);
  const safeKey = safeMessageKey(key);
  const localized = lookupRawMessage(
    MESSAGES[resolvedLocale] as Readonly<Record<string, string>>,
    safeKey,
  );
  const fallback = lookupRawMessage(
    MESSAGES[DEFAULT_LOCALE] as Readonly<Record<string, string>>,
    safeKey,
  );
  const template = localized ?? fallback ?? safeKey;
  return interpolate(template, params);
}

export function tPlural(
  locale: LocaleId | string | null | undefined,
  baseKey: string,
  count: number,
  params?: TranslationParams,
): string {
  const safeCount = Number.isFinite(count) ? count : 0;
  const category: PluralCategory = safeCount === 1 ? "one" : "other";
  const base = typeof baseKey === "string" ? baseKey : safeMessageKey(baseKey);
  const key = `${base}.${category}`;
  const safeParams: TranslationParams =
    params && typeof params === "object" ? params : {};
  const mergedParams: TranslationParams = { ...safeParams, count: safeCount };
  return t(locale, key, mergedParams);
}

export function getDictionary(
  locale: LocaleId | string | null | undefined,
): MessageDictionary {
  return MESSAGES[normalizeLocale(locale)];
}
