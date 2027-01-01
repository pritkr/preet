// Preet desktop v1 — extracted Library playlist import sheet with memoized preview parsing.
// Semantic tokens only; zero raw hex colors, zero blur.

import { Text, View, computed } from "nsh";
import { Input } from "nsh/base";
import type { Track } from "../../model/v1_contracts";
import type { ResolvedTheme } from "../../themes";
import type { createBrowseStyles } from "../browse/BrowsePrimitives";
import { clean, singleLine } from "./library_shared";
import { parsePlaylistImport, type PlaylistFormat, type PlaylistImportPreview } from "./playlist_io";

export interface LibraryImportSheetProps {
  readonly theme: ResolvedTheme;
  readonly styles: ReturnType<typeof createBrowseStyles>;
  readonly touchMin?: number;
  readonly draft: () => string;
  readonly onDraftChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onConfirm: (name: string, tracks: readonly Track[], format: PlaylistFormat) => void;
}

const EMPTY_PREVIEW: PlaylistImportPreview = {
  name: "Imported Playlist",
  format: "m3u8",
  tracks: [],
  duplicateCount: 0,
  skippedLines: 0,
  warnings: [],
};

export function LibraryImportSheet(props: LibraryImportSheetProps) {
  const t = props.theme;
  const s = props.styles;
  const touchMin = props.touchMin;

  const preview = computed<PlaylistImportPreview>(() => {
    const raw = props.draft();
    if (raw.trim().length === 0) return EMPTY_PREVIEW;
    return parsePlaylistImport(raw, undefined);
  });

  const summaryText = computed<string>(() => {
    const p = preview();
    return [
      p.format === "json" ? "JSON" : "M3U8",
      clean(p.name) || "Untitled playlist",
      `${p.tracks.length} new`,
      `${p.duplicateCount} duplicate${p.duplicateCount === 1 ? "" : "s"}`,
      `${p.skippedLines} skipped`,
    ].join(" · ");
  });

  const warningText = computed<string>(() => {
    const warnings = preview().warnings;
    if (warnings.length === 0) return "";
    const shown = warnings.slice(0, 2).join(" · ");
    return warnings.length > 2 ? `${shown} · +${warnings.length - 2} more` : shown;
  });

  const hasTracks = computed(() => preview().tracks.length > 0);

  const pillSurface = {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.tokens.border,
    backgroundColor: s.elevatedBg,
    paddingLeft: 14,
    paddingRight: 14,
    paddingTop: 7,
    paddingBottom: 7,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    minHeight: touchMin,
    gap: 6,
  };

  const fieldStyle = {
    flex: 1,
    height: touchMin ?? 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.tokens.border,
    backgroundColor: s.elevatedBg,
    color: t.tokens.ink_active,
    placeholderColor: t.tokens.ink_distant,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: 13,
  };

  const confirmImport = () => {
    const p = preview();
    if (p.tracks.length === 0) return;
    props.onConfirm(p.name, p.tracks, p.format);
  };

  return (
    <View
      testID="library-import-sheet"
      style={{
        gap: 8,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: s.elevatedBg,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 12,
        paddingBottom: 12,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Input
          testID="playlist-import-input"
          value={props.draft()}
          placeholder="Paste M3U8 or JSON playlist..."
          accessibilityLabel="Paste playlist M3U8 or JSON"
          onChange={(e) => props.onDraftChange(e.value)}
          style={fieldStyle}
        />
        <View
          role="button"
          testID="playlist-import-confirm"
          accessibilityLabel="Import playlist"
          accessibilityState={{ disabled: !hasTracks() }}
          onPress={confirmImport}
          {...(hasTracks() ? s.accentButtonStates : s.interactiveStates)}
          style={{
            height: touchMin ?? 38,
            borderRadius: 999,
            backgroundColor: hasTracks() ? t.tokens.accent_vivid : s.elevatedBg,
            borderWidth: 1,
            borderColor: hasTracks() ? t.tokens.accent_vivid : t.tokens.border,
            paddingLeft: 16,
            paddingRight: 16,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              fontSize: 12,
              fontWeight: "700",
              color: hasTracks() ? t.tokens.on_accent : t.tokens.ink_distant,
            }}
          >
            Import
          </Text>
        </View>
        <View
          role="button"
          testID="playlist-import-cancel"
          accessibilityLabel="Cancel import"
          onPress={props.onCancel}
          {...s.interactiveStates}
          style={pillSurface}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Cancel</Text>
        </View>
      </View>
      <If when={props.draft().trim().length > 0}>
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 12, color: t.tokens.ink_middle, ...singleLine }}>
            {summaryText()}
          </Text>
          <If when={preview().warnings.length > 0}>
            <Text style={{ fontSize: 11, color: t.tokens.ink_distant, ...singleLine }}>
              {warningText()}
            </Text>
          </If>
        </View>
      </If>
    </View>
  );
}
