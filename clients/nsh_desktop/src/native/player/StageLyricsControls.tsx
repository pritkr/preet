// Preet desktop — Now Playing lyrics script-mode toggle, secondary strip, and export menu.
// Semantic tokens only: zero raw hex colors, zero glass/blur, zero lit_chars, zero opacity fades.
import { Text, View, signal } from "nsh";
import type { LyricsResult } from "../../model/v1_contracts";
import type { SaveLyricBookmarkInput } from "../../model/lyric_bookmarks";
import type { ResolvedTheme } from "../../themes";
import { parseColorToRgba } from "../../kawarp_shader";
import {
  enrichLyricLines,
  getSecondaryLineText,
  type EnrichedLyricLine,
  type LyricsSecondaryMode,
} from "../../api/lyrics_translit";
import {
  formatLyricQuoteCard,
  formatLyricsLrc,
  formatLyricsPlain,
  type LyricsExportFormat,
} from "../../api/lyrics_export";
import { activeLyricIndex, lineText } from "./player_helpers";

export interface StageLyricsControlsProps {
  readonly theme: ResolvedTheme;
  readonly lyrics: LyricsResult | null;
  readonly positionMs: number;
  readonly trackTitle: string;
  readonly trackArtist: string;
  readonly videoId?: string;
  readonly bookmarked?: boolean;
  readonly onToggleBookmark?: (bookmark: SaveLyricBookmarkInput) => void;
  readonly secondaryMode?: LyricsSecondaryMode;
  readonly onSecondaryModeChange?: (mode: LyricsSecondaryMode) => void;
  readonly onExportLyrics?: (format: LyricsExportFormat, payload: string, svg?: string) => void;
}

const LYRICS_SECONDARY_MODES: readonly { readonly id: LyricsSecondaryMode; readonly label: string }[] = [
  { id: "off", label: "Original" },
  { id: "transliterate", label: "Romanize" },
  { id: "translate", label: "Translate" },
];
const LYRICS_EXPORT_FORMATS: readonly { readonly id: LyricsExportFormat; readonly label: string }[] = [
  { id: "lrc", label: ".lrc" },
  { id: "txt", label: ".txt" },
  { id: "quote", label: "Quote Card" },
];

export function focusStyle(t: ResolvedTheme) {
  return { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
}

export function StageActionButton(props: {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
  readonly kind?: "primary" | "secondary";
}) {
  const t = props.theme;
  const primary = props.kind !== "secondary";
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: t.tokens.elevated }}
      activeStyle={{ backgroundColor: t.tokens.foundation }}
      focusVisibleStyle={focusStyle(t)}
      style={{ borderRadius: 10, borderWidth: 1, borderColor: primary ? t.tokens.accent_vivid : t.tokens.border, backgroundColor: primary ? t.tokens.accent_vivid : t.tokens.surface, paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }}
    >
      <Text style={{ fontSize: 12, fontWeight: "700", color: primary ? t.tokens.on_accent : t.tokens.ink_active }}>{props.label}</Text>
    </View>
  );
}

export function StageLyricsControls(props: StageLyricsControlsProps) {
  const t = props.theme;
  const localSecondaryMode = signal<LyricsSecondaryMode>("off");
  const exportMenuOpen = signal(false);
  const exportNotice = signal("");
  const currentSecondaryMode = (): LyricsSecondaryMode => props.secondaryMode ?? localSecondaryMode();
  const setSecondaryMode = (mode: LyricsSecondaryMode) => {
    localSecondaryMode.set(mode);
    const change = props.onSecondaryModeChange;
    if (change) change(mode);
  };
  const enrichedLines = (): readonly EnrichedLyricLine[] => {
    const lines = props.lyrics?.lines;
    if (!Array.isArray(lines) || lines.length === 0) return [];
    return enrichLyricLines(lines);
  };
  const activeSecondaryText = (): string | null => {
    const mode = currentSecondaryMode();
    if (mode === "off") return null;
    const lines = enrichedLines();
    if (lines.length === 0) return null;
    const idx = activeLyricIndex(props.lyrics, props.positionMs);
    const line = lines[idx >= 0 ? idx : 0];
    return getSecondaryLineText(line, mode);
  };
  const activeOriginalText = (): string => {
    const lines = props.lyrics?.lines;
    if (!Array.isArray(lines) || lines.length === 0) return "";
    const idx = activeLyricIndex(props.lyrics, props.positionMs);
    return lineText(lines[idx >= 0 ? idx : 0]);
  };
  const toggleBookmark = () => {
    const onToggle = props.onToggleBookmark;
    if (!onToggle) return;
    const quote = activeOriginalText();
    if (quote.length === 0) return;
    const lines = props.lyrics?.lines;
    const idx = activeLyricIndex(props.lyrics, props.positionMs);
    const activeLine = Array.isArray(lines) && lines.length > 0 ? lines[idx >= 0 ? idx : 0] : undefined;
    const startMs = activeLine?.startMs;
    const timestampMs =
      typeof startMs === "number" && Number.isFinite(startMs) && startMs >= 0
        ? startMs
        : Number.isFinite(props.positionMs) && props.positionMs >= 0
          ? props.positionMs
          : 0;
    onToggle({
      quote,
      timestampMs,
      trackTitle: props.trackTitle,
      trackArtist: props.trackArtist,
      ...(props.videoId !== undefined ? { videoId: props.videoId } : {}),
    });
  };
  const runExport = (format: LyricsExportFormat) => {
    const lines = enrichedLines();
    const meta = { title: props.trackTitle, artist: props.trackArtist };
    const mode = currentSecondaryMode();
    let payload = "";
    let svg: string | undefined;
    if (format === "lrc") {
      payload = formatLyricsLrc(meta, lines);
    } else if (format === "quote") {
      const idx = activeLyricIndex(props.lyrics, props.positionMs);
      const start = Math.max(0, idx >= 0 ? idx : 0);
      const card = formatLyricQuoteCard(meta, lines.slice(start, start + 4), { secondaryMode: mode });
      payload = card.text;
      svg = card.svg;
    } else {
      payload = formatLyricsPlain(meta, lines, mode);
    }
    const onExport = props.onExportLyrics;
    if (onExport) onExport(format, payload, svg);
    const nav = (globalThis as { navigator?: { clipboard?: { writeText?: (text: string) => Promise<unknown> } } }).navigator;
    const writeText = nav?.clipboard?.writeText;
    if (typeof writeText === "function" && payload.length > 0) {
      Promise.resolve(writeText.call(nav?.clipboard, payload))
        .then(() => exportNotice.set(format === "quote" ? "Copied quote" : `Copied .${format}`))
        .catch(() => exportNotice.set(format === "quote" ? "Quote ready" : `Exported .${format}`));
    } else {
      exportNotice.set(format === "quote" ? "Quote ready" : `Exported .${format}`);
    }
    exportMenuOpen.set(false);
  };

  return (
    <View style={{ gap: 8 }}>
      <View testID="now-playing-lyrics-header" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View role="tablist" accessibilityLabel="Lyrics script mode" style={{ flexDirection: "row", alignItems: "center", gap: 2, borderRadius: 999, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, 0.12), backgroundColor: parseColorToRgba(t.tokens.surface, 0.78), padding: 3 }}>
          <Each of={LYRICS_SECONDARY_MODES} key={(item) => item.id}>
            {(item) => {
              const opt = item();
              const selected = currentSecondaryMode() === opt.id;
              return (
                <View
                  testID={`lyrics-secondary-mode-${opt.id}`}
                  role="tab"
                  accessibilityLabel={opt.label}
                  accessibilityState={{ selected }}
                  onPress={() => setSecondaryMode(opt.id)}
                  hoverStyle={{ backgroundColor: t.tokens.elevated }}
                  activeStyle={{ backgroundColor: t.tokens.foundation }}
                  focusVisibleStyle={focusStyle(t)}
                  style={{ borderRadius: 999, borderWidth: 1, borderColor: selected ? parseColorToRgba(t.tokens.ink_active, 0.1) : "transparent", backgroundColor: selected ? t.tokens.elevated : "transparent", paddingLeft: 13, paddingRight: 13, paddingTop: 6, paddingBottom: 6 }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: selected ? t.tokens.ink_active : t.tokens.ink_middle }}>{opt.label}</Text>
                </View>
              );
            }}
          </Each>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <If when={exportNotice().length > 0}>
            <Text testID="lyrics-export-notice" accessibilityLiveRegion="polite" style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_middle }}>{exportNotice()}</Text>
          </If>
          <If when={props.onToggleBookmark !== undefined}>
            <View
              testID="now-playing-lyrics-bookmark"
              role="button"
              accessibilityLabel={props.bookmarked ? "Remove lyric bookmark" : "Bookmark lyric line"}
              accessibilityState={{ pressed: props.bookmarked === true }}
              onPress={toggleBookmark}
              hoverStyle={{ backgroundColor: props.bookmarked ? t.tokens.accent_vivid : t.tokens.elevated }}
              activeStyle={{ backgroundColor: t.tokens.foundation }}
              focusVisibleStyle={focusStyle(t)}
              style={{ borderRadius: 999, borderWidth: 1, borderColor: props.bookmarked ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.ink_active, 0.12), backgroundColor: props.bookmarked ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.surface, 0.78), paddingLeft: 13, paddingRight: 13, paddingTop: 6, paddingBottom: 6 }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: props.bookmarked ? t.tokens.on_accent : t.tokens.ink_active }}>{props.bookmarked ? "Saved" : "Bookmark"}</Text>
            </View>
          </If>
          <View
            testID="now-playing-lyrics-export"
            role="button"
            accessibilityLabel="Export or share lyrics"
            accessibilityState={{ expanded: exportMenuOpen() }}
            onPress={() => exportMenuOpen.set(!exportMenuOpen())}
            hoverStyle={{ backgroundColor: t.tokens.elevated }}
            activeStyle={{ backgroundColor: t.tokens.foundation }}
            focusVisibleStyle={focusStyle(t)}
            style={{ borderRadius: 999, borderWidth: 1, borderColor: exportMenuOpen() ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.ink_active, 0.12), backgroundColor: parseColorToRgba(t.tokens.surface, 0.78), paddingLeft: 13, paddingRight: 13, paddingTop: 6, paddingBottom: 6 }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Export / Share</Text>
          </View>
        </View>
      </View>
      <If when={exportMenuOpen()}>
        <View testID="now-playing-lyrics-export-menu" style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 6, flexWrap: "wrap" }}>
          <Each of={LYRICS_EXPORT_FORMATS} key={(item) => item.id}>
            {(item) => {
              const fmt = item();
              return (
                <View
                  testID={`lyrics-export-${fmt.id}`}
                  role="button"
                  accessibilityLabel={`Export lyrics as ${fmt.label}`}
                  onPress={() => runExport(fmt.id)}
                  hoverStyle={{ backgroundColor: t.tokens.elevated }}
                  activeStyle={{ backgroundColor: t.tokens.foundation }}
                  focusVisibleStyle={focusStyle(t)}
                  style={{ borderRadius: 10, borderWidth: 1, borderColor: t.tokens.border, backgroundColor: t.tokens.surface, paddingLeft: 12, paddingRight: 12, paddingTop: 6, paddingBottom: 6 }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>{fmt.label}</Text>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
      <If when={currentSecondaryMode() !== "off"}>
        <View
          testID="lyrics-secondary-strip"
          style={{ borderRadius: 14, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, 0.12), backgroundColor: parseColorToRgba(t.tokens.surface, 0.8), paddingLeft: 16, paddingRight: 16, paddingTop: 10, paddingBottom: 10, gap: 3 }}
        >
          <If when={activeOriginalText().length > 0}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>{activeOriginalText()}</Text>
          </If>
          <Text style={{ fontSize: 13, fontWeight: "500", color: t.tokens.ink_middle, numberOfLines: 2, textOverflow: "ellipsis" }}>
            {activeSecondaryText() ?? (currentSecondaryMode() === "translate" ? "No translation available" : "Original script already Latin")}
          </Text>
        </View>
      </If>
    </View>
  );
}
