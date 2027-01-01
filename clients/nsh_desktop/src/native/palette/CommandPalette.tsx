// Aeri-style Command Palette (Cmd+K) overlay for Preet desktop.
// Frosted glass Popover shell (matte fallback on paper/opaque themes);
// strictly ZERO blur inside scrollable result rows. Zero raw color literals.

import { computed, effect, Image, keymap, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { glassProps } from "../materials/glass_policy";
import {
  buildRecentCommandItems,
  canonicalPaletteCommandId,
  filterPaletteItems,
  formatPaletteSectionHeader,
  formatShortcutHint,
  groupPaletteItems,
  handlePaletteKey,
  PALETTE_KEY_HINTS,
  recordRecentCommandId,
  type PaletteAction,
  type PaletteItem,
} from "./palette_model";

export interface CommandPaletteProps {
  readonly theme: ResolvedTheme;
  readonly open: boolean;
  readonly query: string;
  readonly items: readonly PaletteItem[];
  readonly maxResults?: number;
  readonly recentCommandIds?: readonly string[];
  readonly onRecentCommandsChange?: (ids: string[]) => void;
  readonly onQueryChange: (query: string) => void;
  readonly onExecute: (action: PaletteAction, item: PaletteItem) => void;
  readonly onSearchFallback?: (query: string) => void;
  readonly onClose: () => void;
}

/** Minimum press target for every interactive control in the palette. */
const HIT_TARGET = 44;
const ROW_MIN_HEIGHT = 48;

interface PaletteQuickAction {
  readonly id: string;
  readonly label: string;
  readonly query: string;
  readonly icon: PreetIconName;
  readonly directMatch?: (item: PaletteItem) => boolean;
}

const PALETTE_QUICK_ACTIONS: readonly PaletteQuickAction[] = [
  {
    id: "subscriptions",
    label: "Subscriptions",
    query: "Subscriptions",
    icon: "users",
    directMatch: (item) =>
      item.title.toLowerCase().includes("subscription") ||
      (item.action.type === "navigate_library" &&
        String(item.action.tab).toLowerCase().includes("subscription")),
  },
  {
    id: "shorts",
    label: "Shorts",
    query: "Shorts",
    icon: "video",
    directMatch: (item) => item.title.toLowerCase().includes("shorts"),
  },
  {
    id: "downloads",
    label: "Downloads",
    query: "Downloads",
    icon: "library",
    directMatch: (item) =>
      item.action.type === "navigate_library" && item.action.tab === "downloads",
  },
  {
    id: "sleep-timer",
    label: "Sleep Timer",
    query: "Sleep Timer",
    icon: "clock",
  },
  {
    id: "sync-account",
    label: "Sync Account",
    query: "Sync Account",
    icon: "refresh",
    directMatch: (item) => item.action.type === "account_refresh",
  },
  {
    id: "switch-theme",
    label: "Switch Theme",
    query: "Switch Theme",
    icon: "themes",
    directMatch: (item) =>
      item.title.toLowerCase() === "switch theme" && item.action.type === "open_settings",
  },
] as const;

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}
function hoverTint(t: ResolvedTheme) {
  return {
    backgroundColor: parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.14 : 0.1),
  };
}
function pressedTint(t: ResolvedTheme) {
  return {
    backgroundColor: parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.24 : 0.16),
  };
}

interface KeycapProps {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly accent?: boolean;
}

/** Compact tactile keycap for ⌘K / Esc / Enter / item shortcut hints. */
function Keycap(props: KeycapProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const accent = props.accent === true;
  return (
    <View
      style={{
        minWidth: 24,
        height: 22,
        paddingLeft: 7,
        paddingRight: 7,
        borderRadius: 6,
        borderWidth: 1,
        borderBottomWidth: 2,
        borderColor: accent
          ? parseColorToRgba(t.tokens.accent_vivid, 0.46)
          : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
        backgroundColor: accent
          ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.18 : 0.1)
          : parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.055),
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          lineHeight: 14,
          fontWeight: "700",
          letterSpacing: 0.1,
          color: accent ? t.tokens.accent_vivid : t.tokens.ink_middle,
          fontVariant: ["tabular-nums"],
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

interface PaletteHintProps {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly keyLabel: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}

function PaletteHint(props: PaletteHintProps) {
  const t = props.theme;
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      hoverStyle={hoverTint(t)}
      activeStyle={pressedTint(t)}
      focusVisibleStyle={focusRing(t)}
      style={{
        minHeight: HIT_TARGET,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 8,
        paddingRight: 8,
        borderRadius: 10,
      }}
    >
      <Keycap theme={t} label={props.keyLabel} />
      <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_middle }}>
        {props.label}
      </Text>
    </View>
  );
}

export function CommandPalette(props: CommandPaletteProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const clearColor = parseColorToRgba(t.tokens.foundation, 0);
  const chipBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.055);
  const chipBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const footerTint = parseColorToRgba(t.tokens.ink_active, isDark ? 0.04 : 0.03);
  const selectedIndex = signal(0);
  const localRecentIds = signal<string[]>([]);
  let inputRef: { focus(): void } | null = null;
  let scrollRef: { scrollTo(options: { x?: number; y?: number; animated?: boolean }): void } | null =
    null;
  let wasOpen = false;
  let lastQuery = "";
  const rowTops = new Map<string, number>();

  const effectiveItems = computed(() => {
    const base = props.items;
    if (base.some((item) => item.category === "recent_commands")) return base;
    const recentIds = props.recentCommandIds ?? localRecentIds();
    const recents = buildRecentCommandItems(base, recentIds);
    return recents.length > 0 ? [...recents, ...base] : base;
  });

  const filtered = computed(() =>
    filterPaletteItems(effectiveItems(), props.query, props.maxResults ?? 60),
  );

  const sections = computed(() => groupPaletteItems(filtered()));

  const flatItems = computed(() => {
    const out: PaletteItem[] = [];
    const list = sections();
    for (let i = 0; i < list.length; i++) {
      const group = list[i].items;
      for (let j = 0; j < group.length; j++) {
        out.push(group[j]);
      }
    }
    return out;
  });

  // Reset highlight whenever query changes or palette re-opens; clamp on shrink.
  effect(() => {
    const isOpen = props.open;
    const query = props.query;
    const count = flatItems().length;
    if (isOpen && !wasOpen) {
      lastQuery = query;
      selectedIndex.set(0);
      inputRef?.focus();
    } else if (isOpen && query !== lastQuery) {
      lastQuery = query;
      selectedIndex.set(0);
    }
    const current = selectedIndex();
    if (current >= count) selectedIndex.set(count > 0 ? count - 1 : 0);
    else if (current < 0) selectedIndex.set(0);
    wasOpen = isOpen;
  });

  // Hardware keyboard navigation while open — arrows, Home/End and Ctrl+P/N
  // work even while the search input holds focus.
  effect(() => {
    const isOpen = props.open;
    if (!isOpen) return;
    const options = { when: "always" as const, repeat: true };
    const count = () => flatItems().length;
    const move = (delta: number) => {
      const total = count();
      if (total <= 0) return;
      selectedIndex.set((selectedIndex() + delta + total) % total);
    };
    const unbind = [
      keymap.bind("down", () => move(1), options),
      keymap.bind("up", () => move(-1), options),
      keymap.bind(
        "home",
        () => {
          if (count() > 0) selectedIndex.set(0);
        },
        options,
      ),
      keymap.bind(
        "end",
        () => {
          const total = count();
          if (total > 0) selectedIndex.set(total - 1);
        },
        options,
      ),
      keymap.bind("ctrl+n", () => move(1), options),
      keymap.bind("ctrl+p", () => move(-1), options),
      keymap.bind("escape", () => props.onClose(), { when: "always", repeat: false }),
    ];
    return () => {
      for (let i = 0; i < unbind.length; i++) unbind[i]();
    };
  });

  // Keep the highlighted row inside the scroll viewport.
  effect(() => {
    const isOpen = props.open;
    const list = flatItems();
    const item = list[selectedIndex()];
    if (!isOpen || !item) return;
    const top = rowTops.get(item.id);
    if (typeof top === "number") {
      scrollRef?.scrollTo({ y: Math.max(0, top - 8), animated: true });
    }
  });

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    const canonicalId = canonicalPaletteCommandId(item);
    if (canonicalId) {
      const current = props.recentCommandIds ?? localRecentIds();
      const next = recordRecentCommandId(current, canonicalId);
      localRecentIds.set(next);
      props.onRecentCommandsChange?.(next);
    }
    props.onExecute(item.action, item);
  };

  const handleKey = (key: string, ctrl?: boolean, meta?: boolean) => {
    const list = flatItems();
    const res = handlePaletteKey(
      { query: props.query, selectedIndex: selectedIndex() },
      key,
      list.length,
      { ctrl, meta },
    );
    if (res.type === "close") {
      props.onClose();
      return;
    }
    if (res.type === "select") {
      selectedIndex.set(res.selectedIndex);
      return;
    }
    if (res.type === "execute") {
      const chosen = list[res.selectedIndex];
      if (chosen) {
        runItem(chosen);
      }
    }
  };

  const hasQuery = () => props.query.trim().length > 0;

  const runQuickAction = (quick: PaletteQuickAction) => {
    if (quick.directMatch) {
      const match = effectiveItems().find(quick.directMatch);
      if (match) {
        runItem(match);
        return;
      }
    }
    selectedIndex.set(0);
    props.onQueryChange(quick.query);
    inputRef?.focus();
  };

  return (
    <If when={props.open}>
      <View
        testID="command-palette-backdrop"
        onPress={() => props.onClose()}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          zIndex: 60,
          alignItems: "center",
          justifyContent: "flex-start",
          paddingTop: 72,
          paddingLeft: 20,
          paddingRight: 20,
          backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.62 : 0.44),
        }}
      >
        <View
          testID="command-palette-dialog"
          role="dialog"
          accessibilityLabel="Command palette"
          onPress={(event) => {
            // Prevent clicks inside the dialog from closing the backdrop.
            const stop = (event as { stopPropagation?: () => void })?.stopPropagation;
            if (typeof stop === "function") stop();
          }}
          {...glassProps(t, "Popover", 18, {
            width: 620,
            maxWidth: "100%",
            maxHeight: 520,
            overflow: "hidden",
            flexDirection: "column",
            borderTopColor: t.tokens.hairline_top,
            borderRightColor: t.tokens.border,
            borderBottomColor: t.tokens.border,
            borderLeftColor: t.tokens.border,
            boxShadow: `0px 20px 56px ${parseColorToRgba(isDark ? t.tokens.foundation : t.tokens.ink_active, isDark ? 0.62 : 0.18)}`,
            ...(!t.glass.Popover.frostActive ? { backgroundColor: t.tokens.popover } : {}),
          })}
        >
          {/* Specular top hairline edge on frosted glass only; matte stays flat */}
          <If when={t.glass.Popover.frostActive}>
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 18,
                right: 18,
                height: 1,
                backgroundImage: `linear-gradient(90deg, ${parseColorToRgba(t.tokens.hairline_top, 0)} 0%, ${parseColorToRgba(t.tokens.hairline_top, isDark ? 0.62 : 0.8)} 50%, ${parseColorToRgba(t.tokens.hairline_top, 0)} 100%)`,
                pointerEvents: "none",
              }}
            />
          </If>
          {/* Search input header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingLeft: 14,
              paddingRight: 8,
              paddingTop: 8,
              paddingBottom: 8,
              borderBottomWidth: 1,
              borderBottomColor: hairline,
            }}
          >
            <PreetIcon
              name="search"
              size={17}
              color={hasQuery() ? t.tokens.accent_vivid : t.tokens.ink_distant}
            />
            <Input
              testID="command-palette-input"
              ref={(node) => {
                inputRef = node;
              }}
              value={props.query}
              placeholder="Jump to routes, tracks, playlists, insights, local folders, or commands…"
              accessibilityLabel="Command palette search"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              submitBehavior="submit"
              onChange={(event) => {
                selectedIndex.set(0);
                props.onQueryChange(event.value);
              }}
              onSubmit={() => {
                const list = flatItems();
                if (list.length > 0) {
                  runItem(list[Math.min(selectedIndex(), list.length - 1)]);
                } else if (hasQuery() && props.onSearchFallback) {
                  props.onSearchFallback(props.query.trim());
                }
              }}
              style={{
                flex: 1,
                minWidth: 0,
                height: HIT_TARGET,
                fontSize: 15,
                color: t.tokens.ink_active,
                placeholderColor: t.tokens.ink_distant,
                borderRadius: 10,
                paddingLeft: 4,
                paddingRight: 4,
              }}
              focusVisibleStyle={focusRing(t)}
            />

            <If when={hasQuery()}>
              <View
                testID="command-palette-clear"
                role="button"
                accessibilityLabel="Clear command query"
                onPress={() => {
                  selectedIndex.set(0);
                  props.onQueryChange("");
                  inputRef?.focus();
                }}
                hoverStyle={hoverTint(t)}
                activeStyle={pressedTint(t)}
                focusVisibleStyle={focusRing(t)}
                style={{
                  width: HIT_TARGET,
                  height: HIT_TARGET,
                  borderRadius: 12,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 8,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: chipBg,
                    borderWidth: 1,
                    borderColor: chipBorder,
                  }}
                >
                  <PreetIcon name="close" size={12} color={t.tokens.ink_middle} />
                </View>
              </View>
            </If>

            <View
              testID="command-palette-close"
              role="button"
              accessibilityLabel="Close command palette"
              onPress={() => props.onClose()}
              hoverStyle={hoverTint(t)}
              activeStyle={pressedTint(t)}
              focusVisibleStyle={focusRing(t)}
              style={{
                minWidth: HIT_TARGET,
                height: HIT_TARGET,
                paddingLeft: 6,
                paddingRight: 6,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Keycap theme={t} label={PALETTE_KEY_HINTS.close} />
            </View>
          </View>

          {/* Quick actions strip — shown when query is empty, matte zero-blur chips */}
          <If when={!hasQuery()}>
            <View
              testID="command-palette-quick-actions"
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 6,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 8,
                paddingBottom: 8,
                borderBottomWidth: 1,
                borderBottomColor: hairline,
                backgroundColor: clearColor,
              }}
            >
              {PALETTE_QUICK_ACTIONS.map((quick) => (
                <View
                  testID={`command-palette-quick-${quick.id}`}
                  role="button"
                  accessibilityLabel={quick.label}
                  onPress={() => runQuickAction(quick)}
                  hoverStyle={hoverTint(t)}
                  activeStyle={pressedTint(t)}
                  focusVisibleStyle={focusRing(t)}
                  style={{
                    minHeight: HIT_TARGET,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 12,
                    paddingRight: 12,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: chipBorder,
                    backgroundColor: chipBg,
                  }}
                >
                  <PreetIcon name={quick.icon} size={14} color={t.tokens.accent_vivid} />
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: t.tokens.ink_near,
                      numberOfLines: 1,
                    }}
                  >
                    {quick.label}
                  </Text>
                </View>
              ))}
            </View>
          </If>

          {/* Results list — blur-free rows */}
          <Scroll
            testID="command-palette-results"
            ref={(node) => {
              scrollRef = node;
            }}
            style={{
              flex: 1,
              minHeight: 120,
              maxHeight: 360,
              paddingTop: 4,
              paddingBottom: 8,
              paddingLeft: 8,
              paddingRight: 8,
              gap: 4,
            }}
          >
            <If when={flatItems().length === 0}>
              <View
                testID="command-palette-empty"
                style={{
                  paddingTop: 30,
                  paddingBottom: 30,
                  paddingLeft: 20,
                  paddingRight: 20,
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <View
                  style={{
                    width: HIT_TARGET,
                    height: HIT_TARGET,
                    borderRadius: HIT_TARGET / 2,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: chipBg,
                    borderWidth: 1,
                    borderColor: chipBorder,
                  }}
                >
                  <PreetIcon name="search" size={20} color={t.tokens.ink_distant} />
                </View>
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "700",
                    letterSpacing: -0.1,
                    color: t.tokens.ink_active,
                    marginTop: 2,
                  }}
                >
                  {hasQuery() ? "No matching commands" : "Nothing to run yet"}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 18,
                    color: t.tokens.ink_distant,
                    textAlign: "center",
                    maxWidth: 380,
                  }}
                >
                  {hasQuery()
                    ? "Try a shorter term, or search YouTube Music directly."
                    : "Start typing to search routes, tracks, playlists, insights, local folders, or settings."}
                </Text>
                <If when={!hasQuery()}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      marginTop: 6,
                    }}
                  >
                    <Keycap theme={t} label={PALETTE_KEY_HINTS.navigate} />
                    <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_distant }}>
                      Move
                    </Text>
                    <Keycap theme={t} label={PALETTE_KEY_HINTS.run} accent />
                    <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_distant }}>
                      Run
                    </Text>
                    <Keycap theme={t} label={PALETTE_KEY_HINTS.close} />
                    <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_distant }}>
                      Close
                    </Text>
                  </View>
                </If>
                <If when={hasQuery()}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      marginTop: 8,
                    }}
                  >
                    <If when={props.onSearchFallback !== undefined}>
                      <View
                        testID="command-palette-search-fallback"
                        role="button"
                        accessibilityLabel="Search YouTube Music"
                        onPress={() => props.onSearchFallback?.(props.query.trim())}
                        hoverStyle={{
                          backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.88),
                        }}
                        activeStyle={{
                          backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.8),
                        }}
                        focusVisibleStyle={focusRing(t)}
                        style={{
                          minHeight: HIT_TARGET,
                          maxWidth: 320,
                          alignItems: "center",
                          justifyContent: "center",
                          borderRadius: 12,
                          borderWidth: 1,
                          borderBottomWidth: 2,
                          borderColor: t.tokens.accent_vivid,
                          backgroundColor: t.tokens.accent_vivid,
                          paddingLeft: 16,
                          paddingRight: 16,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: "700",
                            color: t.tokens.on_accent,
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          Search “{props.query.trim()}”
                        </Text>
                      </View>
                    </If>
                    <View
                      testID="command-palette-empty-clear"
                      role="button"
                      accessibilityLabel="Clear query"
                      onPress={() => {
                        selectedIndex.set(0);
                        props.onQueryChange("");
                        inputRef?.focus();
                      }}
                      hoverStyle={hoverTint(t)}
                      activeStyle={pressedTint(t)}
                      focusVisibleStyle={focusRing(t)}
                      style={{
                        minHeight: HIT_TARGET,
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: 12,
                        borderWidth: 1,
                        borderBottomWidth: 2,
                        borderColor: chipBorder,
                        backgroundColor: chipBg,
                        paddingLeft: 16,
                        paddingRight: 16,
                      }}
                    >
                      <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_near }}>
                        Clear query
                      </Text>
                    </View>
                  </View>
                </If>
              </View>
            </If>

            {(() => {
              let runningIndex = 0;
              return sections().map((section) => (
                <View style={{ gap: 2, marginTop: 4 }}>
                  <Text
                    style={{
                      fontSize: 10,
                      lineHeight: 14,
                      fontWeight: "700",
                      letterSpacing: 0.8,
                      color: t.tokens.ink_distant,
                      paddingLeft: 12,
                      paddingRight: 10,
                      paddingTop: 6,
                      paddingBottom: 2,
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {formatPaletteSectionHeader(section)}
                  </Text>
                  {section.items.map((item) => {
                    const rowIndex = runningIndex;
                    runningIndex += 1;
                    const isSelected = () => selectedIndex() === rowIndex;
                    const artworkUrl =
                      item.action.type === "play_track" ? item.action.artworkUrl : undefined;
                    const shortcutLabel =
                      typeof item.shortcut === "string" ? formatShortcutHint(item.shortcut) : "";

                    return (
                      <View
                        testID={`command-palette-item-${item.id}`}
                        role="option"
                        accessibilityLabel={item.title}
                        accessibilityState={{ selected: isSelected() }}
                        onPress={() => runItem(item)}
                        onLayout={(event) => {
                          rowTops.set(item.id, event.bounds.origin.y);
                        }}
                        hoverStyle={
                          isSelected()
                            ? undefined
                            : {
                                backgroundColor: parseColorToRgba(
                                  t.tokens.accent_vivid,
                                  isDark ? 0.1 : 0.06,
                                ),
                              }
                        }
                        focusVisibleStyle={focusRing(t)}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10,
                          minHeight: ROW_MIN_HEIGHT,
                          borderRadius: 12,
                          paddingLeft: 8,
                          paddingRight: 10,
                          paddingTop: 7,
                          paddingBottom: 7,
                          backgroundColor: isSelected()
                            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.14)
                            : clearColor,
                          borderWidth: 1,
                          borderColor: isSelected()
                            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.48 : 0.34)
                            : clearColor,
                          borderTopColor: isSelected()
                            ? parseColorToRgba(t.tokens.hairline_top, isDark ? 0.45 : 0.65)
                            : clearColor,
                          borderLeftWidth: 3,
                          borderLeftColor: isSelected() ? t.tokens.accent_vivid : clearColor,
                          outlineWidth: isSelected() ? 2 : 0,
                          outlineColor: isSelected() ? t.tokens.focus : clearColor,
                          outlineStyle: "solid",
                          outlineOffset: -2,
                        }}
                      >
                        <View
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 9,
                            overflow: "hidden",
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: isSelected()
                              ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.24 : 0.16)
                              : chipBg,
                            borderWidth: 1,
                            borderColor: isSelected()
                              ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.3)
                              : chipBorder,
                            flexShrink: 0,
                          }}
                        >
                          {artworkUrl ? (
                            <Image
                              src={artworkUrl}
                              accessibilityLabel={item.title}
                              style={{ width: 32, height: 32, objectFit: "cover" }}
                            />
                          ) : (
                            <PreetIcon
                              name={item.icon}
                              size={16}
                              color={
                                isSelected() || item.active
                                  ? t.tokens.accent_vivid
                                  : t.tokens.ink_near
                              }
                            />
                          )}
                        </View>

                        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: isSelected() ? "700" : "600",
                              color: t.tokens.ink_active,
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {item.title}
                          </Text>
                          <If when={typeof item.subtitle === "string" && item.subtitle.length > 0}>
                            <Text
                              style={{
                                fontSize: 12,
                                color: isSelected() ? t.tokens.ink_near : t.tokens.ink_distant,
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                            >
                              {item.subtitle}
                            </Text>
                          </If>
                        </View>

                        <If when={item.active === true}>
                          <View
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: 11,
                              alignItems: "center",
                              justifyContent: "center",
                              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.18),
                              flexShrink: 0,
                            }}
                          >
                            <PreetIcon name="check" size={12} color={t.tokens.accent_vivid} />
                          </View>
                        </If>

                        <If when={shortcutLabel.length > 0}>
                          <Keycap theme={t} label={shortcutLabel} />
                        </If>

                        <If when={isSelected()}>
                          <View accessibilityLabel="Press Enter to run" style={{ flexShrink: 0 }}>
                            <Keycap theme={t} label={PALETTE_KEY_HINTS.run} accent />
                          </View>
                        </If>
                      </View>
                    );
                  })}
                </View>
              ));
            })()}
          </Scroll>

          {/* Footer keyboard hints */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingLeft: 6,
              paddingRight: 12,
              paddingTop: 4,
              paddingBottom: 4,
              borderTopWidth: 1,
              borderTopColor: hairline,
              backgroundColor: footerTint,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
              <PaletteHint
                theme={t}
                testID="command-palette-hint-navigate"
                keyLabel={PALETTE_KEY_HINTS.navigate}
                label="Navigate"
                accessibilityLabel="Move selection"
                onPress={() => handleKey("ArrowDown")}
              />
              <PaletteHint
                theme={t}
                testID="command-palette-hint-run"
                keyLabel={PALETTE_KEY_HINTS.run}
                label="Run"
                accessibilityLabel="Run selected command"
                onPress={() => handleKey("Enter")}
              />
              <PaletteHint
                theme={t}
                testID="command-palette-hint-close"
                keyLabel={PALETTE_KEY_HINTS.close}
                label="Close"
                accessibilityLabel="Close palette"
                onPress={() => handleKey("Escape")}
              />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Keycap theme={t} label={PALETTE_KEY_HINTS.toggle} />
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "600",
                  color: t.tokens.ink_distant,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {flatItems().length} {flatItems().length === 1 ? "result" : "results"}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </If>
  );
}
