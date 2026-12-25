import { Text, View } from "nsh";
import { Command, type CommandEntry, type CommandGroup, type CommandItem } from "nsh/base";
import { parseColorToRgba } from "../kawarp_shader";
import type { ResolvedTheme } from "../themes";

export interface AeriCommandPaletteProps {
  readonly open: boolean;
  readonly theme: ResolvedTheme;
  readonly items: readonly CommandItem[];
  readonly panelStyle?: Record<string, unknown>;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
}

export function AeriCommandPalette(props: AeriCommandPaletteProps) {
  if (!props.open) return null;

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const scrimColor = parseColorToRgba(t.tokens.foundation, isDark ? 0.52 : 0.34);
  const surfaceBg = t.tokens.elevated;
  const activeBadgeBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.14);
  const keycapBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const separatorColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.08);
  const searchBg = parseColorToRgba(t.tokens.foundation, isDark ? 0.48 : 0.55);

  return (
    <View
      testID="aeri-command-palette-backdrop"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 90,
        backgroundColor: scrimColor,
        alignItems: "center",
        justifyContent: "flex-start",
        paddingTop: 84,
        paddingLeft: 16,
        paddingRight: 16,
      }}
      onPress={props.onClose}
    >
      <View
        testID="aeri-command-palette-card"
        style={{
          width: 580,
          maxWidth: "94%",
          borderRadius: 18,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor:
            typeof props.panelStyle?.backgroundColor === "string"
              ? props.panelStyle.backgroundColor
              : surfaceBg,
          overflow: "hidden",
          ...(props.panelStyle ?? {}),
        }}
        onPress={() => {
          // Absorb presses inside the palette card so backdrop onPress does not fire.
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 16,
            paddingRight: 16,
            paddingTop: 12,
            paddingBottom: 10,
            borderBottomWidth: 1,
            borderBottomColor: separatorColor,
          }}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: t.tokens.ink_active,
              letterSpacing: 0.2,
            }}
          >
            Command Palette
          </Text>
          <View
            style={{
              paddingLeft: 8,
              paddingRight: 8,
              paddingTop: 3,
              paddingBottom: 3,
              borderRadius: 6,
              backgroundColor: keycapBg,
              borderWidth: 1,
              borderColor: t.tokens.border,
            }}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: t.tokens.ink_distant,
              }}
            >
              Esc
            </Text>
          </View>
        </View>

        <Command
          items={[...props.items]}
          placeholder="Jump to screen, theme, background, or action..."
          accessibilityLabel="Preet Command Palette"
          searchAccessibilityLabel="Search commands"
          separator={true}
          searchBarStyle={{
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 10,
            paddingBottom: 10,
            backgroundColor: searchBg,
            borderBottomWidth: 1,
            borderBottomColor: separatorColor,
          }}
          searchStyle={{
            flex: 1,
            fontSize: 14,
            color: t.tokens.ink_active,
            placeholderColor: t.tokens.ink_distant,
            backgroundColor: "transparent",
            paddingTop: 2,
            paddingBottom: 2,
          }}
          listStyle={{
            maxHeight: 340,
            paddingTop: 6,
            paddingBottom: 6,
          }}
          separatorStyle={{
            height: 1,
            marginLeft: 14,
            marginRight: 14,
            marginTop: 6,
            marginBottom: 4,
            backgroundColor: separatorColor,
          }}
          itemStyle={{
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 8,
            paddingBottom: 8,
            marginLeft: 6,
            marginRight: 6,
            borderRadius: 10,
          }}
          renderGroup={(group: CommandGroup) => (
            <View
              style={{
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 8,
                paddingBottom: 4,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "700",
                  color: t.tokens.ink_distant,
                  letterSpacing: 0.8,
                }}
              >
                {group.heading.toUpperCase()}
              </Text>
            </View>
          )}
          renderItem={(entry: CommandEntry) => (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                opacity: entry.disabled ? 0.45 : 1,
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  flex: 1,
                  minWidth: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: entry.checked ? "600" : "400",
                    color: entry.checked ? t.tokens.accent_vivid : t.tokens.ink_active,
                  }}
                >
                  {entry.label}
                </Text>
                {entry.checked ? (
                  <View
                    style={{
                      paddingLeft: 7,
                      paddingRight: 7,
                      paddingTop: 2,
                      paddingBottom: 2,
                      borderRadius: 999,
                      backgroundColor: activeBadgeBg,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: "700",
                        color: t.tokens.accent_vivid,
                      }}
                    >
                      Active
                    </Text>
                  </View>
                ) : null}
              </View>

              {entry.shortcutLabel || entry.shortcut ? (
                <View
                  style={{
                    paddingLeft: 7,
                    paddingRight: 7,
                    paddingTop: 2,
                    paddingBottom: 2,
                    borderRadius: 6,
                    backgroundColor: keycapBg,
                    borderWidth: 1,
                    borderColor: separatorColor,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: t.tokens.ink_distant,
                    }}
                  >
                    {entry.shortcutLabel ?? entry.shortcut}
                  </Text>
                </View>
              ) : null}
            </View>
          )}
          empty={
            <View
              style={{
                paddingTop: 28,
                paddingBottom: 28,
                paddingLeft: 16,
                paddingRight: 16,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>
                No matching commands
              </Text>
            </View>
          }
          footer={
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 9,
                paddingBottom: 9,
                borderTopWidth: 1,
                borderTopColor: separatorColor,
              }}
            >
              <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>
                ↑↓ Navigate · Enter Run · Esc Close
              </Text>
              <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_distant }}>
                ⌘K
              </Text>
            </View>
          }
          onSelect={(e) => props.onSelect(e.id)}
          onCancel={props.onClose}
        />
      </View>
    </View>
  );
}
