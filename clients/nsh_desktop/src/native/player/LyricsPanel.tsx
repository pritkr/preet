/**
 * Preet — Reusable NSH 0.10.0 LyricsPanel component.
 *
 * Follows Astra's anti-slop lyrics spec:
 * - Solid 100%-opacity InkRamp (zero opacity fading, zero blur inside lyrics)
 * - Whole-word Devanagari/Indic-safe rendering via `words` arrays (zero `lit_chars`)
 * - Line-height >= 1.45x across lyric lines to preserve conjuncts and matras
 * - Semantic tokens only (zero raw hex literals, zero N40 tokens)
 */

import { Scroll, Text, View } from "nsh";
import type { LyricLine } from "../../model/player_model";
import type { ProgressBus } from "../../runtime/progress_bus";
import type { ResolvedTheme } from "../../themes";
import type { LiveLyricsResult } from "../../ytmusic_live";

export type LyricsDensity = "immersive" | "sidecar";

export interface LyricsPanelProps {
  readonly theme: ResolvedTheme;
  readonly liveLyrics: LiveLyricsResult | null;
  readonly sampleLyrics?: readonly LyricLine[];
  readonly activeLine: number;
  readonly activeWord: number;
  readonly loading: boolean;
  readonly sourceBadge: string;
  readonly density?: LyricsDensity;
  readonly progressBus?: ProgressBus | null;
  readonly onSelectLine?: (index: number) => void;
}

interface RenderableLyricLine {
  readonly words: readonly string[];
}

function normalizeActiveLine(activeLine: number, lineCount: number): number {
  if (!Number.isInteger(activeLine) || activeLine < 0 || activeLine >= lineCount) {
    return -1;
  }
  return activeLine;
}

function normalizeActiveWord(activeWord: number, wordCount: number): number {
  if (!Number.isFinite(activeWord) || activeWord < 0 || wordCount <= 0) {
    return -1;
  }
  return Math.min(Math.floor(activeWord), wordCount);
}

function lineInkColor(t: ResolvedTheme, lineIndex: number, activeLine: number): string {
  if (activeLine < 0) return t.tokens.ink_near;
  const dist = Math.abs(lineIndex - activeLine);
  if (dist === 0) return t.tokens.ink_active;
  if (dist === 1) return t.tokens.ink_near;
  if (dist === 2) return t.tokens.ink_middle;
  return t.tokens.ink_distant;
}

function wordInkColor(
  t: ResolvedTheme,
  lineIndex: number,
  wordIndex: number,
  activeLine: number,
  activeWord: number,
  wordCount: number,
): { color: string; fontWeight: "500" | "600" | "700" } {
  const isActiveLine = activeLine >= 0 && lineIndex === activeLine;
  if (!isActiveLine) {
    const dist = activeLine >= 0 ? Math.abs(lineIndex - activeLine) : 1;
    return {
      color: lineInkColor(t, lineIndex, activeLine),
      fontWeight: dist >= 3 ? "500" : "600",
    };
  }

  const safeWord = normalizeActiveWord(activeWord, wordCount);
  if (safeWord < 0) {
    return { color: t.tokens.ink_active, fontWeight: "700" };
  }
  if (wordIndex === safeWord) {
    return { color: t.tokens.active_ink, fontWeight: "700" };
  }
  if (wordIndex < safeWord) {
    return { color: t.tokens.ink_active, fontWeight: "700" };
  }
  return { color: t.tokens.ink_near, fontWeight: "600" };
}

function toRenderableLines(
  liveLyrics: LiveLyricsResult | null,
  sampleLyrics: readonly LyricLine[],
): readonly RenderableLyricLine[] | null {
  if (liveLyrics !== null) {
    if (liveLyrics.lines.length === 0) return null;
    return liveLyrics.lines.map((line) => ({
      words: Array.isArray(line.words) ? line.words : [],
    }));
  }
  if (sampleLyrics.length === 0) return null;
  return sampleLyrics.map((line) => ({
    words: Array.isArray(line.words) ? line.words : [],
  }));
}

export function LyricsPanel(props: LyricsPanelProps) {
  const t = props.theme;
  const isImmersive = props.density === "immersive";
  const fontSize = isImmersive ? 26 : 18;
  const lineHeight = isImmersive ? 40 : 28;
  const lineGap = isImmersive ? 18 : 14;
  const sidePad = isImmersive ? 8 : 4;
  const sampleLyrics = props.sampleLyrics ?? [];
  const lines = toRenderableLines(props.liveLyrics, sampleLyrics);
  const safeActiveLine =
    lines !== null ? normalizeActiveLine(props.activeLine, lines.length) : -1;
  const badge = props.sourceBadge.trim();
  void props.progressBus;

  return (
    <Scroll style={{ flex: 1 }}>
      <View
        style={{
          gap: lineGap,
          paddingBottom: isImmersive ? 32 : 20,
          paddingLeft: sidePad,
          paddingRight: sidePad,
        }}
      >
        {props.loading ? (
          <Text
            style={{
              fontSize: 14,
              lineHeight: 22,
              fontWeight: "500",
              color: t.tokens.ink_distant,
            }}
          >
            Loading synced lyrics…
          </Text>
        ) : lines === null ? (
          <Text
            style={{
              fontSize: 14,
              lineHeight: 22,
              fontWeight: "500",
              color: t.tokens.ink_distant,
            }}
          >
            {props.liveLyrics !== null
              ? "No synced lyrics found for this track."
              : "No lyrics available."}
          </Text>
        ) : (
          <View style={{ gap: lineGap }}>
            {badge ? (
              <View style={{ flexDirection: "row" }}>
                <View
                  style={{
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    backgroundColor: t.tokens.elevated,
                    paddingLeft: 10,
                    paddingRight: 10,
                    paddingTop: 4,
                    paddingBottom: 4,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      lineHeight: 16,
                      fontWeight: "600",
                      color: t.tokens.ink_near,
                    }}
                  >
                    {badge}
                  </Text>
                </View>
              </View>
            ) : null}

            {lines.map((line, lineIdx) => {
              const lineText = line.words.join(" ").trim();
              if (line.words.length === 0 || lineText.length === 0) {
                return <View style={{ height: 6 }} />;
              }
              const isActive = safeActiveLine >= 0 && lineIdx === safeActiveLine;
              const isSelectable = Boolean(props.onSelectLine);
              return (
                <View
                  accessible={isSelectable ? true : undefined}
                  role={isSelectable ? "button" : undefined}
                  accessibilityLabel={isSelectable ? lineText : undefined}
                  accessibilityState={
                    isSelectable ? { selected: isActive } : undefined
                  }
                  focusVisibleStyle={
                    isSelectable ? { borderColor: t.tokens.focus } : undefined
                  }
                  onPress={
                    isSelectable
                      ? () => {
                          props.onSelectLine?.(lineIdx);
                        }
                      : undefined
                  }
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 6,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: "transparent",
                    paddingTop: 4,
                    paddingBottom: 4,
                    paddingLeft: 4,
                    paddingRight: 4,
                  }}
                >
                  {line.words.map((word, wIdx) => {
                    const ink = wordInkColor(
                      t,
                      lineIdx,
                      wIdx,
                      safeActiveLine,
                      props.activeWord,
                      line.words.length,
                    );
                    return (
                      <Text
                        style={{
                          fontSize,
                          lineHeight,
                          fontWeight: ink.fontWeight,
                          color: ink.color,
                        }}
                      >
                        {word}
                      </Text>
                    );
                  })}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </Scroll>
  );
}
