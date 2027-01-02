// Preet desktop v1 — minimal Aeri-style lyrics panel (spacious typography, zero clutter).
import { Scroll, Text, View, computed, effect, signal } from "nsh";
import { activeWordIndex, safeSeekTargetMs } from "../../api/lyrics";
import type { LyricLine, LyricsResult } from "../../model/v1_contracts";
import type { ResolvedTheme } from "../../themes";
import type { LyricsPanelProps } from "../v1_props";
import { parseColorToRgba } from "../../kawarp_shader";
import { activeLyricIndex, lineText, lyricLineStyleSpec, resolveLyricScrollY, type LyricLineMeasure } from "./player_helpers";
import { formatLyricDisplayLine, lyricsContainDevanagari, transformLyricLineWords, type LyricScriptMode, type LyricsExportFormat } from "./lyrics_export";

export interface ExtendedLyricsPanelProps extends LyricsPanelProps {
  readonly reducedMotion?: boolean;
  readonly trackTitle?: string;
  readonly trackArtist?: string;
  readonly scriptMode?: LyricScriptMode;
  readonly offsetMs?: number;
  readonly onExportLyrics?: (format: LyricsExportFormat, content: string) => void;
}
interface ScrollHandle { scrollTo(options: { x?: number; y?: number; animated?: boolean }): void; }
const SKELETON_WIDTHS = ["82%", "64%", "76%", "52%", "70%"] as const;
const FOLLOW_HYSTERESIS_MS = 5000;
const MANUAL_SCROLL_GRACE_MS = 600;
const isFinitePos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const safePosMs = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const safeLines = (lyrics: LyricsResult | null | undefined): LyricLine[] => {
  if (!lyrics || !Array.isArray(lyrics.lines)) return [];
  const out: LyricLine[] = [];
  for (const line of lyrics.lines) {
    if (line && typeof line === "object") out.push(line);
  }
  return out;
};
const safeWords = (line: LyricLine | null | undefined): readonly string[] => (line && Array.isArray(line.words) ? line.words : []);
const seekTarget = (lyrics: LyricsResult | null | undefined, line: LyricLine | null | undefined): number | null => safeSeekTargetMs(line, lyrics?.synced === true, undefined);
function lyricsContentKey(lyrics: LyricsResult | null | undefined): string {
  if (!lyrics) return "none";
  const lines = safeLines(lyrics);
  const first = lines[0];
  const last = lines[lines.length - 1];
  return [lyrics.source ?? "", lyrics.synced === true, lines.length, isFinitePos(first?.startMs) ? first.startMs : -1, lineText(first), isFinitePos(last?.startMs) ? last.startMs : -1, lineText(last)].join("|");
}
const isMonotonicTimedLines = (lines: readonly LyricLine[]): boolean => {
  let prev = -Infinity;
  for (let i = 0; i < lines.length; i += 1) { const start = lines[i]?.startMs; if (!isFinitePos(start) || start < prev) return false; prev = start; }
  return true;
};
const binarySearchLyricLine = (lines: readonly LyricLine[], position: number): number => {
  let lo = 0, hi = lines.length - 1, ans = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if ((isFinitePos(lines[mid]?.startMs) ? lines[mid]!.startMs : 0) <= position) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
};
const focusRing = (t: ResolvedTheme) => ({ outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 });

function LoadingSkeleton(props: { readonly theme: ResolvedTheme; readonly compact: boolean }) {
  const t = props.theme;
  return (
    <View testID="lyrics-loading" accessibilityLabel="Loading lyrics" accessibilityLiveRegion="polite" style={{ flex: 1, justifyContent: "center", gap: 28, paddingLeft: 12, paddingRight: 16 }}>
      <Each of={SKELETON_WIDTHS} key="index">
        {(width) => <View style={{ height: props.compact ? 22 : 30, width: width(), borderRadius: 12, backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} />}
      </Each>
    </View>
  );
}

function ActionPill(props: { readonly theme: ResolvedTheme; readonly label: string; readonly onPress: () => void; readonly testID: string }) {
  const t = props.theme;
  return (
    <View testID={props.testID} role="button" accessibilityLabel={props.label} onPress={props.onPress} hitSlop={4} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.18) }} activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.26) }} focusVisibleStyle={focusRing(t)} style={{ borderRadius: 999, backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12), minHeight: 44, alignItems: "center", justifyContent: "center", paddingLeft: 20, paddingRight: 20, paddingTop: 10, paddingBottom: 10 }}>
      <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active }}>{props.label}</Text>
    </View>
  );
}

export function LyricsPanel(props: ExtendedLyricsPanelProps) {
  const t = props.theme;
  const follow = signal(true);
  const viewportH = signal(0);
  const activeIdx = signal(-1);
  const suspendedAtMs = signal(0);
  const layoutVersion = signal(0);
  const lineLayouts = new Map<number, LyricLineMeasure>();
  let scrollRef: ScrollHandle | null = null;
  let programmaticUntil = 0;
  let lastScrollKey = "";
  let lastLyricsKey = "";
  let cachedLyrics: LyricsResult | null | undefined;
  let cachedLines: LyricLine[] = [];
  let cachedMonotonic = false;
  let cachedCursor = -1;
  const focusRingStyle = focusRing(t);

  const linesForView = (): LyricLine[] => {
    if (props.lyrics === cachedLyrics) return cachedLines;
    cachedLyrics = props.lyrics;
    cachedLines = safeLines(props.lyrics);
    cachedMonotonic = isMonotonicTimedLines(cachedLines);
    cachedCursor = -1;
    return cachedLines;
  };
  const currentScriptMode = (): LyricScriptMode => props.scriptMode ?? "original";
  const effectivePositionMs = computed(() => safePosMs(props.positionMs) + (props.offsetMs ?? 0));
  const hasLines = computed(() => linesForView().length > 0);
  const hasDevanagari = computed(() => lyricsContainDevanagari(props.lyrics));

  const showIntroNote = computed(() => {
    if (!props.lyrics || props.lyrics.synced !== true) return false;
    const lines = linesForView();
    if (lines.length === 0) return false;
    const firstStart = lines[0]?.startMs;
    return isFinitePos(firstStart) && effectivePositionMs() < firstStart;
  });

  const resolveActiveIndex = (lyrics: LyricsResult | null | undefined, rawPos: number): number => {
    if (!lyrics || lyrics.synced !== true) return -1;
    const lines = linesForView();
    const len = lines.length;
    if (len === 0) return -1;
    const firstStart = lines[0]?.startMs;
    if (isFinitePos(firstStart) && safePosMs(rawPos) < firstStart) {
      cachedCursor = -1;
      return -1;
    }
    if (!cachedMonotonic) {
      cachedCursor = activeLyricIndex({ ...lyrics, lines }, rawPos);
      return cachedCursor;
    }
    const pos = safePosMs(rawPos);
    const cur = cachedCursor;
    if (cur >= 0 && cur < len && isFinitePos(lines[cur]?.startMs)) {
      const curStart = lines[cur]!.startMs;
      const nextStart = cur + 1 < len && isFinitePos(lines[cur + 1]?.startMs) ? lines[cur + 1]!.startMs : Infinity;
      if (pos >= curStart && pos < nextStart) return cur;
      if (pos >= nextStart) {
        const afterNext = cur + 2 < len && isFinitePos(lines[cur + 2]?.startMs) ? lines[cur + 2]!.startMs : Infinity;
        if (pos < afterNext) { cachedCursor = cur + 1; return cur + 1; }
      } else if (cur > 0 && isFinitePos(lines[cur - 1]?.startMs) && pos >= lines[cur - 1]!.startMs && pos < curStart) {
        cachedCursor = cur - 1;
        return cur - 1;
      }
    }
    cachedCursor = binarySearchLyricLine(lines, pos);
    return cachedCursor;
  };

  effect(() => {
    const next = resolveActiveIndex(props.lyrics, effectivePositionMs());
    if (next !== activeIdx()) activeIdx.set(next);
  });
  const currentActiveWord = computed(() => {
    const lyrics = props.lyrics;
    if (!lyrics || lyrics.synced !== true) return -1;
    const idx = activeIdx();
    const lines = linesForView();
    const line = idx >= 0 && idx < lines.length ? lines[idx] : null;
    return line ? activeWordIndex(line, effectivePositionMs()) : -1;
  });

  effect(() => {
    const key = lyricsContentKey(props.lyrics);
    if (key === lastLyricsKey) return;
    lastLyricsKey = key;
    lastScrollKey = "";
    cachedLyrics = undefined;
    cachedLines = [];
    cachedMonotonic = false;
    cachedCursor = -1;
    suspendedAtMs.set(0);
    follow.set(true);
    lineLayouts.clear();
  });

  effect(() => {
    const following = follow();
    const height = viewportH();
    const lyrics = props.lyrics;
    const compact = props.compact;
    const suspendedAt = suspendedAtMs();
    const revision = layoutVersion();
    if (!following) { lastScrollKey = ""; return; }
    if (!lyrics || lyrics.synced !== true) return;
    const index = activeIdx();
    if (index < 0) return;
    const now = Date.now();
    if (suspendedAt > 0 && now - suspendedAt < FOLLOW_HYSTERESIS_MS) return;
    const target = scrollRef;
    if (!target) return;
    const layout = lineLayouts.get(index);
    const layoutKey = layout ? `${Math.round(layout.y)}:${Math.round(layout.h)}` : "u";
    const key = `${index}|${Math.round(height)}|${compact ? "c" : "d"}|${layoutKey}|${revision}`;
    if (key === lastScrollKey) return;
    lastScrollKey = key;
    const y = resolveLyricScrollY(index, height, compact, lineLayouts);
    programmaticUntil = now + MANUAL_SCROLL_GRACE_MS;
    try { target.scrollTo({ y, animated: !props.reducedMotion }); } catch { /* detached scroll view */ }
  });

  effect(() => {
    if (follow()) return;
    const suspendedAt = suspendedAtMs();
    if (suspendedAt <= 0) return;
    const remaining = FOLLOW_HYSTERESIS_MS - (Date.now() - suspendedAt);
    const timer = setTimeout(() => { suspendedAtMs.set(0); follow.set(true); }, Math.max(0, remaining));
    return () => clearTimeout(timer);
  });

  const resumeFollow = () => { suspendedAtMs.set(0); follow.set(true); };

  return (
    <View testID="lyrics-panel" style={{ flex: 1, minHeight: 0, position: "relative", backgroundColor: "transparent" }}>
      <If when={props.error != null}>
        <View accessibilityLiveRegion="polite" style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}>
          <Text style={{ fontSize: 15, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.72), textAlign: "center" }}>Couldn't load lyrics</Text>
          <ActionPill theme={t} label="Retry" onPress={props.onRetry} testID="lyrics-retry-button" />
        </View>
      </If>

      <If when={props.error == null && hasLines()}>
        <Scroll ref={(node) => { scrollRef = node; }} style={{ flex: 1, minHeight: 0 }} scrollEventThrottle={32}
          onLayout={(e) => { const h = e.bounds.size.height; if (typeof h === "number" && Number.isFinite(h) && h > 0) viewportH.set(h); }}
          onScroll={() => { const now = Date.now(); if (now <= programmaticUntil) return; suspendedAtMs.set(now); follow.set(false); }}>
          <View style={{ paddingTop: props.compact ? 40 : 120, paddingBottom: props.compact ? 120 : 200, gap: props.compact ? 22 : 30 }}>
            <If when={showIntroNote()}>
              <View testID="lyrics-intro-note" style={{ paddingLeft: 12, paddingRight: 16, paddingTop: 4, paddingBottom: 8 }}>
                <Text style={{ fontSize: props.compact ? 32 : 42, lineHeight: props.compact ? 40 : 50, fontWeight: "600", color: parseColorToRgba(t.tokens.ink_active, 0.56) }}>♪</Text>
              </View>
            </If>
            <Each of={linesForView()} key={(line, index) => `${safeWords(line).length}-${isFinitePos(line?.startMs) ? line.startMs : "u"}-${index}`}>
              {(line, index) => {
                const spec = lyricLineStyleSpec(index(), activeIdx());
                const isActive = spec.tier === 0;
                const isNear = spec.tier === 1;
                const target = seekTarget(props.lyrics, line());
                const timed = target !== null;
                const isUnsynced = props.lyrics?.synced !== true;
                const ink = isUnsynced
                  ? parseColorToRgba(t.tokens.ink_active, 0.88)
                  : isActive
                    ? t.tokens.ink_active
                    : isNear
                      ? parseColorToRgba(t.tokens.ink_active, 0.42)
                      : parseColorToRgba(t.tokens.ink_active, 0.24);
                const lineFontSize = isUnsynced
                  ? (props.compact ? 24 : 30)
                  : isActive
                    ? (props.compact ? 30 : 38)
                    : isNear
                      ? (props.compact ? 26 : 32)
                      : (props.compact ? 24 : 29);
                const devanagariLine = hasDevanagari() && currentScriptMode() === "original";
                const lineHeight = Math.round(lineFontSize * (devanagariLine ? 1.54 : 1.32));
                const showWords = isActive && props.lyrics?.synced === true && safeWords(line()).length > 0;
                const weight = isActive || isUnsynced ? "700" : "600";
                return (
                  <View role={timed ? "button" : undefined} accessibilityLabel={timed ? `Seek to line: ${lineText(line())}` : undefined} accessibilityState={timed ? { selected: isActive } : undefined}
                    onLayout={(e) => {
                      const y = e.bounds.origin.y;
                      const h = e.bounds.size.height;
                      if (typeof y !== "number" || !Number.isFinite(y) || typeof h !== "number" || !Number.isFinite(h) || h < 0) return;
                      const at = index();
                      const prev = lineLayouts.get(at);
                      if (prev && prev.y === y && prev.h === h) return;
                      lineLayouts.set(at, { y, h });
                      if (at === activeIdx()) layoutVersion.set(layoutVersion() + 1);
                    }}
                    onPress={timed ? () => {
                      const seek = safeSeekTargetMs(line(), props.lyrics?.synced === true, undefined);
                      if (seek !== null) { props.onSeek(seek); suspendedAtMs.set(0); follow.set(true); }
                    } : undefined}
                    hoverStyle={timed ? { backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.05) } : undefined}
                    activeStyle={timed ? { backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.1) } : undefined}
                    focusVisibleStyle={timed ? focusRingStyle : undefined}
                    style={{ minHeight: 44, paddingLeft: 12, paddingRight: 20, paddingTop: props.compact ? 6 : 8, paddingBottom: props.compact ? 6 : 8, borderRadius: 12, backgroundColor: "transparent" }}>
                    <If when={showWords} else={<Text style={{ fontSize: lineFontSize, lineHeight, fontWeight: weight, letterSpacing: isActive ? -0.3 : -0.1, color: ink, transform: isActive || isUnsynced ? "scale(1)" : isNear ? "scale(0.985)" : "scale(0.97)", ...(props.reducedMotion ? {} : { transitionProperty: "color, transform", transitionDuration: 260, transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }) }}>{formatLyricDisplayLine(line(), currentScriptMode())}</Text>}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", columnGap: 10, rowGap: devanagariLine ? 6 : 4 }}>
                        <Each of={transformLyricLineWords(line().words, currentScriptMode())} key="index">
                          {(word, wordIndex) => {
                            const activeWord = currentActiveWord();
                            const idx = wordIndex();
                            const isCurrentWord = activeWord >= 0 && idx === activeWord;
                            const isSungWord = activeWord >= 0 && idx <= activeWord;
                            return (
                              <Text style={{ fontSize: lineFontSize, lineHeight, fontWeight: "700", letterSpacing: -0.3, color: isSungWord ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_active, 0.42), transform: isCurrentWord && !props.reducedMotion ? "translateY(-1.5px) scale(1.04)" : "translateY(0px) scale(1)", ...(props.reducedMotion ? {} : { transitionProperty: "color, transform", transitionDuration: 180, transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }) }}>{word()}</Text>
                            );
                          }}
                        </Each>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </If>

      <If when={props.error == null && !hasLines() && props.loading}>
        <LoadingSkeleton theme={t} compact={props.compact} />
      </If>
      <If when={props.error == null && !hasLines() && !props.loading}>
        <View accessibilityLiveRegion="polite" style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
          <Text style={{ fontSize: 44, lineHeight: 52, color: parseColorToRgba(t.tokens.ink_active, 0.42) }}>♪</Text>
          <Text style={{ fontSize: 15, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.54), textAlign: "center" }}>No lyrics available</Text>
        </View>
      </If>
      <If when={hasLines() && !follow()}>
        <View style={{ position: "absolute", right: 20, bottom: 20 }}>
          <View testID="lyrics-follow-button" role="button" accessibilityLabel="Follow lyrics" onPress={resumeFollow} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.18) }} activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.24) }} focusVisibleStyle={focusRingStyle} style={{ borderRadius: 999, backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.14), minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", paddingLeft: 18, paddingRight: 18, paddingTop: 8, paddingBottom: 8 }}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Follow lyrics</Text>
          </View>
        </View>
      </If>
    </View>
  );
}
