// Preet Aeri-parity Settings modal: searchable rail + Themes, Appearance, Playback,
// Sound, Equalizer, Lyrics, Music videos, Mini player, and Account.
// Semantic tokens only; zero raw hex colors; zero backdrop filters.
import { Scroll, Text, View, effect, signal } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ThemeId } from "../../themes";
import type { AppearanceChoice, LayoutMode, SettingsViewProps } from "../v1_props";
import type { CatalogTheme } from "../materials/themes_catalog";
import { browseBottomClearance } from "../browse/browse_helpers";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import {
  DEFAULT_EXTENDED_PREFERENCES,
  createExtendedPrefsController,
  type EqualizerPreferences,
  type ExtendedPreferences,
  type ExtendedPrefsController,
} from "../../runtime/session_prefs";
import {
  DEFAULT_PRIVACY_PREFERENCES,
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  filterSettingsSections,
  resolvePrivacyPreferences,
  type PrivacyPreferences,
  type PrivacyPreferencesPatch,
  type SettingsSectionId,
} from "./settings_model";
import {
  EqualizerSection,
  LyricsSection,
  MusicVideosSection,
  PlaybackSection,
  SoundSection,
} from "./SettingsSectionsAudio";
import {
  AccountSection,
  AppearanceSection,
  MiniPlayerSection,
  ThemesSection,
} from "./SettingsSectionsLook";
import {
  SettingsPrivacySection,
  type PrivacyProxyTestState,
} from "./SettingsSectionsPrivacy";

export interface ExtendedSettingsViewProps extends SettingsViewProps {
  readonly mode?: LayoutMode;
  readonly prefsController?: ExtendedPrefsController;
  readonly initialSection?: SettingsSectionId;
  readonly activeCatalogThemeId?: string | null;
  readonly onThemeSelect?: (themeId: ThemeId) => void;
  readonly onSelectCatalogTheme?: (theme: CatalogTheme) => void;
  readonly onPrefsChange?: (prefs: ExtendedPreferences) => void;
  readonly privacy?: PrivacyPreferences;
  readonly onPrivacyChange?: (
    privacy: PrivacyPreferences,
    patch: PrivacyPreferencesPatch,
  ) => void;
  readonly onTestPrivacyProxy?: () => void;
  readonly privacyProxyTest?: PrivacyProxyTestState;
}

const APPEARANCES: readonly { readonly id: AppearanceChoice; readonly label: string }[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "themes";

function normalizeSettingsSection(id: SettingsSectionId | undefined): SettingsSectionId {
  return id && SETTINGS_SECTIONS.some((section) => section.id === id)
    ? id
    : DEFAULT_SETTINGS_SECTION;
}

type SettingsSectionMeta = (typeof SETTINGS_SECTIONS)[number];

function sectionMatchReason(section: SettingsSectionMeta, query: string): string {
  const q = query.trim().toLowerCase();
  if (!q) return "";
  if (section.label.toLowerCase().includes(q)) return "Title match";
  if (section.id.toLowerCase().includes(q)) return "Section name match";
  const keyword = section.keywords.find((word) => word.toLowerCase().includes(q));
  return keyword ? `Keyword: ${keyword}` : "";
}

export function SettingsView(props: ExtendedSettingsViewProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const controller = props.prefsController ?? createExtendedPrefsController();
  const prefs = signal<ExtendedPreferences>(controller.get() ?? DEFAULT_EXTENDED_PREFERENCES);
  const localPrivacy = signal<PrivacyPreferences>(
    props.privacy ? resolvePrivacyPreferences(props.privacy) : DEFAULT_PRIVACY_PREFERENCES,
  );
  const activeSection = signal<SettingsSectionId>(normalizeSettingsSection(props.initialSection));
  const appliedInitialSection = signal<SettingsSectionId | undefined>(props.initialSection);
  const searchQuery = signal("");

  // Deep-linked startup sections (shortcuts, command palette) still apply when
  // the modal stays mounted across opens.
  effect(() => {
    const requested = props.initialSection;
    if (!requested || requested === appliedInitialSection()) return;
    appliedInitialSection.set(requested);
    activeSection.set(normalizeSettingsSection(requested));
  });

  const syncPrefs = (next: ExtendedPreferences) => {
    prefs.set(next);
    props.onPrefsChange?.(next);
  };

  const updateSection = <K extends keyof ExtendedPreferences>(
    section: K,
    patch: Partial<ExtendedPreferences[K]>,
  ) => {
    void controller.update(section, patch).then(syncPrefs).catch(() => undefined);
    syncPrefs(controller.get());
  };

  const setEqualizer = (next: EqualizerPreferences) => {
    void controller.update("equalizer", next).then(syncPrefs).catch(() => undefined);
    syncPrefs(controller.get());
  };

  const privacyValue = () => props.privacy ?? localPrivacy();

  const updatePrivacy = (patch: PrivacyPreferencesPatch) => {
    const merged: PrivacyPreferences = { ...privacyValue(), ...patch };
    localPrivacy.set(merged);
    props.onPrivacyChange?.(merged, patch);
  };

  const selectTheme = (themeId: ThemeId) => {
    const installed = prefs().themes.installedThemeIds;
    const nextInstalled = installed.includes(themeId) ? installed : [...installed, themeId];
    updateSection("themes", { activeThemeId: themeId, installedThemeIds: nextInstalled });
    props.onThemeSelect?.(themeId);
  };

  const visibleSections = () => filterSettingsSections(searchQuery());
  const applySearch = (value: string) => {
    searchQuery.set(value);
    if (value.trim().length === 0) return;
    const matches = filterSettingsSections(value);
    if (matches.length > 0 && !matches.some((section) => section.id === activeSection())) {
      activeSection.set(matches[0]!.id);
    }
  };
  const jumpToFirstMatch = () => {
    const matches = visibleSections();
    if (matches.length > 0) activeSection.set(matches[0]!.id);
  };
  const currentMeta = () =>
    SETTINGS_SECTIONS.find((s) => s.id === activeSection()) ?? SETTINGS_SECTIONS[0]!;

  const hoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const railPress = {
    hoverStyle: { backgroundColor: hoverBg },
    activeStyle: { opacity: 0.86 },
    focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
  };
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.08);
  const activeNavBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.15 : 0.09);

  return (
    <View
      testID="settings-view"
      accessibilityLabel="Settings"
      role="dialog"
      style={{
        width: 980,
        maxWidth: "100%",
        height: 690,
        maxHeight: "92%",
        flexDirection: "row",
        backgroundColor: parseColorToRgba(t.tokens.popover, isDark ? 0.72 : 0.80),
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
        borderTopColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.15 : 0.12),
        borderRadius: 24,
        boxShadow: [
          { x: 0, y: 24, blur: 64, color: parseColorToRgba(t.tokens.foundation, isDark ? 0.62 : 0.24) },
        ],
        overflow: "hidden",
      }}
    >
      {/* Left navigation rail */}
      <View
        style={{
          width: 232,
          backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.52 : 0.68),
          borderRightWidth: 1,
          borderColor: hairline,
          padding: 16,
          gap: 12,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            height: 44,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
            backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05),
            paddingLeft: 12,
            paddingRight: 8,
          }}
        >
          <PreetIcon name="search" size={14} color={t.tokens.ink_distant} />
          <Input
            testID="settings-search-input"
            value={searchQuery()}
            placeholder="Search settings"
            accessibilityLabel="Search settings"
            returnKeyType="go"
            submitBehavior="submit"
            onChange={(e) => applySearch(e.value)}
            onSubmit={jumpToFirstMatch}
            style={{
              flex: 1,
              fontSize: 13,
              color: t.tokens.ink_active,
              placeholderColor: t.tokens.ink_distant,
              backgroundColor: "transparent",
            }}
          />
          <If when={searchQuery().length === 0}>
            <View
              accessibilityLabel="Shortcut slash"
              style={{
                width: 20,
                height: 20,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.12),
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 11, lineHeight: 12, fontWeight: "600", color: t.tokens.ink_distant }}>
                /
              </Text>
            </View>
          </If>
          <If when={searchQuery().length > 0}>
            <View
              role="button"
              testID="settings-search-clear"
              accessibilityLabel="Clear search"
              onPress={() => searchQuery.set("")}
              hitSlop={8}
              {...railPress}
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.1),
              }}
            >
              <PreetIcon name="close" size={11} color={t.tokens.ink_middle} />
            </View>
          </If>
        </View>

        <If when={searchQuery().trim().length > 0}>
          <View
            testID="settings-search-summary"
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingLeft: 4,
              paddingRight: 4,
            }}
          >
            <Text
              testID="settings-search-count"
              accessibilityLabel={`${visibleSections().length} matching sections`}
              style={{
                fontSize: 11,
                lineHeight: 14,
                fontWeight: "600",
                color: visibleSections().length === 0 ? t.tokens.ink_distant : t.tokens.ink_middle,
              }}
            >
              {visibleSections().length === 0
                ? "No matching sections"
                : `${visibleSections().length} of ${SETTINGS_SECTIONS.length} sections`}
            </Text>
            <If when={visibleSections().length > 0}>
              <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "600", color: t.tokens.ink_distant }}>
                Enter to jump
              </Text>
            </If>
          </View>
        </If>

        <Scroll style={{ flex: 1 }}>
          <View style={{ gap: 16, paddingBottom: 24 }}>
            <If when={visibleSections().length === 0}>
              <View style={{ alignItems: "center", gap: 8, paddingTop: 28, paddingBottom: 12, paddingLeft: 12, paddingRight: 12 }}>
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 10,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08),
                  }}
                >
                  <PreetIcon name="search" size={16} color={t.tokens.ink_distant} />
                </View>
                <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_near, textAlign: "center" }}>
                  No matching settings
                </Text>
                <Text style={{ fontSize: 11, lineHeight: 15, color: t.tokens.ink_distant, textAlign: "center" }}>
                  Try a control name like “crossfeed”, “seek knob”, or “romanization”.
                </Text>
                <View
                  role="button"
                  testID="settings-search-empty-clear"
                  accessibilityLabel="Clear search"
                  onPress={() => searchQuery.set("")}
                  hitSlop={8}
                  {...railPress}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 10,
                    paddingLeft: 12,
                    paddingRight: 12,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.accent_vivid }}>
                    Clear search
                  </Text>
                </View>
              </View>
            </If>
            <Each of={SETTINGS_GROUPS} key={(g) => g.id}>
              {(group) => {
                const items = () => visibleSections().filter((s) => s.group === group().id);
                return (
                  <If when={items().length > 0}>
                    <View style={{ gap: 4 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          lineHeight: 14,
                          fontWeight: "600",
                          letterSpacing: 0.4,
                          color: t.tokens.ink_distant,
                          paddingLeft: 12,
                          paddingTop: 6,
                          paddingBottom: 4,
                        }}
                      >
                        {group().label}
                      </Text>
                      <Each of={items()} key={(s) => s.id}>
                        {(section) => {
                          const selected = () => activeSection() === section().id;
                          return (
                            <View
                              role="button"
                              testID={`settings-nav-${section().id}`}
                              accessibilityLabel={section().label}
                              accessibilityState={{ selected: selected() }}
                              onPress={() => activeSection.set(section().id)}
                              {...railPress}
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 10,
                                borderRadius: 999,
                                minHeight: 44,
                                paddingLeft: 12,
                                paddingRight: 14,
                                paddingTop: 8,
                                paddingBottom: 8,
                                backgroundColor: selected() ? activeNavBg : "transparent",
                              }}
                            >
                              <PreetIcon
                                name={section().icon as PreetIconName}
                                size={15}
                                color={selected() ? t.tokens.ink_active : t.tokens.ink_middle}
                              />
                              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                                <Text
                                  style={{
                                    fontSize: 13,
                                    lineHeight: 18,
                                    fontWeight: selected() ? "600" : "500",
                                    color: selected() ? t.tokens.ink_active : t.tokens.ink_near,
                                    numberOfLines: 1,
                                  }}
                                >
                                  {section().label}
                                </Text>
                                <If
                                  when={
                                    searchQuery().trim().length > 0 &&
                                    sectionMatchReason(section(), searchQuery()).length > 0
                                  }
                                >
                                  <Text
                                    testID={`settings-nav-${section().id}-match`}
                                    style={{
                                      fontSize: 10,
                                      lineHeight: 13,
                                      fontWeight: "500",
                                      color: t.tokens.ink_distant,
                                      numberOfLines: 1,
                                      textOverflow: "ellipsis",
                                    }}
                                  >
                                    {sectionMatchReason(section(), searchQuery())}
                                  </Text>
                                </If>
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </If>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </View>

      {/* Right active section pane */}
      <View style={{ flex: 1, minWidth: 0 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingLeft: 32,
            paddingRight: 20,
            paddingTop: 14,
            paddingBottom: 14,
            borderBottomWidth: 1,
            borderColor: hairline,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "500", color: t.tokens.ink_middle }}>
              Settings
            </Text>
            <Text style={{ fontSize: 14, lineHeight: 20, color: t.tokens.ink_distant }}>›</Text>
            <Text
              role="header"
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: "700",
                letterSpacing: -0.1,
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              {currentMeta().label}
            </Text>
          </View>
          <View
            role="button"
            testID="settings-close"
            accessibilityLabel="Close settings"
            onPress={() => props.onClose()}
            {...railPress}
            style={{
              width: 44,
              height: 44,
              flexShrink: 0,
              borderRadius: 22,
              backgroundColor: "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon name="close" size={16} color={t.tokens.ink_middle} />
          </View>
        </View>

        <Scroll style={{ flex: 1 }}>
          <View
            style={{
              paddingLeft: 32,
              paddingRight: 32,
              paddingTop: 24,
              paddingBottom: Math.max(180, browseBottomClearance(props.mode)),
              gap: 20,
            }}
          >
            <If when={activeSection() === "themes"}>
              <ThemesSection
                theme={t}
                appearance={props.appearance}
                value={prefs().themes}
                activeCatalogThemeId={props.activeCatalogThemeId}
                onAppearanceChange={(choice) => props.onAppearanceChange(choice)}
                onChange={(patch) => updateSection("themes", patch)}
                onSelectTheme={selectTheme}
                onSelectCatalogTheme={props.onSelectCatalogTheme}
              />
            </If>

            <If when={activeSection() === "appearance"}>
              <View style={{ gap: 18 }}>
                <View
                  style={{
                    flexDirection: "row",
                    gap: 4,
                    padding: 4,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: hairline,
                    backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04),
                  }}
                >
                  <Each of={APPEARANCES} key={(option) => option.id}>
                    {(option) => (
                      <View
                        role="button"
                        testID={`appearance-${option().id}`}
                        accessibilityLabel={option().label}
                        accessibilityState={{ selected: props.appearance === option().id }}
                        onPress={() => props.onAppearanceChange(option().id)}
                        {...railPress}
                        style={{
                          flex: 1,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor:
                            props.appearance === option().id ? t.tokens.accent_vivid : "transparent",
                          backgroundColor:
                            props.appearance === option().id ? t.tokens.accent_vivid : "transparent",
                          paddingTop: 8,
                          paddingBottom: 8,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            lineHeight: 18,
                            fontWeight: props.appearance === option().id ? "700" : "600",
                            color:
                              props.appearance === option().id ? t.tokens.on_accent : t.tokens.ink_near,
                          }}
                        >
                          {option().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
                <AppearanceSection
                  theme={t}
                  value={prefs().appearance}
                  reduceMotion={props.reduceMotion}
                  reduceMotionTestID="reduce-motion-switch"
                  onChange={(patch) => updateSection("appearance", patch)}
                  onToggleReduceMotion={(val) => props.onToggleReduceMotion(val)}
                />
              </View>
            </If>

            <If when={activeSection() === "playback"}>
              <PlaybackSection
                theme={t}
                value={prefs().playback}
                onChange={(patch) => updateSection("playback", patch)}
              />
            </If>

            <If when={activeSection() === "sound"}>
              <SoundSection
                theme={t}
                value={prefs().sound}
                onChange={(patch) => updateSection("sound", patch)}
              />
            </If>

            <If when={activeSection() === "equalizer"}>
              <EqualizerSection
                theme={t}
                value={prefs().equalizer}
                onChange={setEqualizer}
              />
            </If>

            <If when={activeSection() === "lyrics"}>
              <LyricsSection
                theme={t}
                value={prefs().lyrics}
                onChange={(patch) => updateSection("lyrics", patch)}
              />
            </If>

            <If when={activeSection() === "music_videos"}>
              <MusicVideosSection
                theme={t}
                value={prefs().musicVideos}
                onChange={(patch) => updateSection("musicVideos", patch)}
              />
            </If>

            <If when={activeSection() === "mini_player"}>
              <MiniPlayerSection
                theme={t}
                value={prefs().miniPlayer}
                onChange={(patch) => updateSection("miniPlayer", patch)}
              />
            </If>

            <If when={activeSection() === "privacy"}>
              <SettingsPrivacySection
                theme={t}
                value={privacyValue()}
                onChange={updatePrivacy}
                onTestProxy={props.onTestPrivacyProxy}
                proxyTest={props.privacyProxyTest}
              />
            </If>

            <If when={activeSection() === "account"}>
              <AccountSection
                theme={t}
                authStatus={props.authStatus}
                authLoading={props.authLoading}
                authError={props.authError}
                bridgeOnline={props.bridgeOnline}
                cookieInputTestID="cookie-import-input"
                maskedCookieInput={true}
                onRefreshAuth={() => props.onRefreshAuth()}
                onImportCookies={(cookie) => props.onImportCookies(cookie)}
                onSwitchChannel={(id) => props.onSwitchChannel(id)}
                onSignOut={() => props.onSignOut()}
              />
            </If>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
