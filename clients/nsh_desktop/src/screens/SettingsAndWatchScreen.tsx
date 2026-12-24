/** @jsxImportSource ../jsx */
/**
 * Settings, Account, OPML/NewPipe Import, Smooth Updates, AND Video Watch Lease Screens:
 * - All 7 Settings sections (Playback, Appearance, Library, Offline, Account, Import, Updates)
 * - Brand Account picker (authUser, pageId) with atomic rollback demo + AnonymousOnly isolation
 * - Per-device boost opt-in + audio output switch (clamps boost to 100% before unmute)
 * - OPML & NewPipe N33 import preview (immutable importPlanId + planHash + dedupe counts + Apply)
 * - Smooth Updates (channel: stable|nightly, policy: auto|manual-only, state simulator)
 * - Dedicated Video Watch Lease screen (AnonymousOnly, captions/chapters, queueRev-guarded restore)
 */

import { SAMPLE_VIDEO_WATCH } from "../fixtures";
import { Badge, Box, Button, HStack, ProgressBar, Text, VStack } from "../primitives";
import {
  formatTimeMs,
  type AppAction,
  type AppState,
  type SettingsSection,
  type UpdatePillState,
  type ViewportMetrics,
} from "../state";
import { TYPOGRAPHY, type ResolvedTheme } from "../themes";

const SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: "playback", label: "Playback & Audio" },
  { id: "appearance", label: "Appearance" },
  { id: "library", label: "Library" },
  { id: "offline", label: "Offline" },
  { id: "account", label: "Account" },
  { id: "import", label: "OPML / NewPipe" },
  { id: "updates", label: "Smooth Updates" },
];

const UPDATE_STATES: UpdatePillState[] = [
  "absent",
  "checking",
  "downloading",
  "ready",
  "focused",
  "restarting",
  "rolled_back",
];

export function SettingsScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;

  return (
    <VStack gap={20} testId="screen-settings">
      <VStack gap={4}>
        <Text theme={theme} role="active" size={TYPOGRAPHY.page.size} weight={700}>
          Settings
        </Text>
        <Text theme={theme} role="middle" size={13}>
          Audio routing, Brand Accounts, OPML/NewPipe import, and Smooth Updates
        </Text>
      </VStack>

      <HStack gap={6} style={{ flexWrap: "wrap" }}>
        {SECTIONS.map((sec) => (
          <Button
            key={sec.id}
            theme={theme}
            label={sec.label}
            variant={state.settingsSection === sec.id ? "primary" : "subtle"}
            active={state.settingsSection === sec.id}
            testId={`settings-tab-${sec.id}`}
            onPress={() => dispatch({ type: "SET_SETTINGS_SECTION", section: sec.id })}
          />
        ))}
      </HStack>

      {/* Section 1: Playback & Per-Device Boost / Output Clamp */}
      {state.settingsSection === "playback" && (
        <VStack gap={12} testId="settings-section-playback">
          <Text theme={theme} role="active" size={17} weight={700}>
            Audio Output Devices & Per-Device Boost Opt-In
          </Text>
          <Text theme={theme} role="middle" size={13}>
            Switching audio output devices always clamps playback volume back to 100% before unmute.
          </Text>
          {state.deviceSwitchNotice && (
            <Badge
              theme={theme}
              label={state.deviceSwitchNotice}
              tone="warning"
              testId="settings-device-clamp-notice"
            />
          )}
          {state.devices.map((dev) => {
            const active = dev.deviceId === state.activeDeviceId;
            return (
              <Box
                key={dev.deviceId}
                testId={`audio-device-${dev.deviceId}`}
                style={{
                  backgroundColor: active ? t.elevated : t.surface,
                  borderColor: active ? t.accent_vivid : t.border,
                  borderWidth: 1,
                  borderStyle: "solid",
                  borderRadius: 12,
                  padding: 14,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <VStack gap={2}>
                  <Text theme={theme} role="active" size={14} weight={600}>
                    {dev.name}
                  </Text>
                  <Text theme={theme} role="middle" size={12}>
                    Kind: {dev.kind} · Boost opt-in: {dev.boostOptIn ? "Enabled" : "Off"}
                  </Text>
                </VStack>
                <HStack gap={6}>
                  <Button
                    theme={theme}
                    label={dev.boostOptIn ? "Opt-In: ON" : "Opt-In: OFF"}
                    variant={dev.boostOptIn ? "primary" : "subtle"}
                    testId={`device-optin-${dev.deviceId}`}
                    onPress={() =>
                      dispatch({ type: "TOGGLE_DEVICE_BOOST_OPT_IN", deviceId: dev.deviceId })
                    }
                  />
                  <Button
                    theme={theme}
                    label={active ? "Active Output" : "Switch Output"}
                    variant={active ? "primary" : "secondary"}
                    testId={`device-switch-${dev.deviceId}`}
                    onPress={() =>
                      dispatch({ type: "SWITCH_AUDIO_DEVICE", deviceId: dev.deviceId })
                    }
                  />
                </HStack>
              </Box>
            );
          })}
        </VStack>
      )}

      {/* Section 2: Appearance Shortcut */}
      {state.settingsSection === "appearance" && (
        <Box
          testId="settings-section-appearance"
          style={{
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 14,
            padding: 18,
            gap: 10,
          }}
        >
          <Text theme={theme} role="active" size={16} weight={700}>
            Active Theme: {theme.theme.name} ({theme.polarity})
          </Text>
          <Text theme={theme} role="middle" size={13}>
            Configure all 4 canonical and 6 community themes, Kawarp tiers, and frosted glass fallback
            in the Theme Gallery.
          </Text>
          <Button
            theme={theme}
            label="Open Theme Gallery"
            variant="primary"
            onPress={() => dispatch({ type: "NAVIGATE", route: "themes" })}
          />
        </Box>
      )}

      {/* Section 3: Library Shortcut */}
      {state.settingsSection === "library" && (
        <Box
          testId="settings-section-library"
          style={{
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 14,
            padding: 18,
            gap: 10,
          }}
        >
          <Text theme={theme} role="active" size={16} weight={700}>
            Local Folders ({state.folders.length} indexed)
          </Text>
          <Button
            theme={theme}
            label="Manage Local Folders"
            variant="primary"
            onPress={() => {
              dispatch({ type: "SET_LIBRARY_TAB", tab: "folders" });
              dispatch({ type: "NAVIGATE", route: "library" });
            }}
          />
        </Box>
      )}

      {/* Section 4: Offline Shortcut */}
      {state.settingsSection === "offline" && (
        <Box
          testId="settings-section-offline"
          style={{
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 14,
            padding: 18,
            gap: 10,
          }}
        >
          <Text theme={theme} role="active" size={16} weight={700}>
            Offline Pools ({state.downloads.length} items)
          </Text>
          <Button
            theme={theme}
            label="Manage Offline Downloads"
            variant="primary"
            onPress={() => dispatch({ type: "NAVIGATE", route: "offline" })}
          />
        </Box>
      )}

      {/* Section 5: Account & Brand Account Picker */}
      {state.settingsSection === "account" && (
        <VStack gap={12} testId="settings-section-account">
          <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={8}>
            <Text theme={theme} role="active" size={17} weight={700}>
              Account Mode & Brand Accounts
            </Text>
            <HStack gap={6}>
              <Button
                theme={theme}
                label="Authenticated"
                variant={state.authMode === "Authenticated" ? "primary" : "subtle"}
                testId="auth-mode-authenticated"
                onPress={() => dispatch({ type: "SET_AUTH_MODE", mode: "Authenticated" })}
              />
              <Button
                theme={theme}
                label="AnonymousOnly"
                variant={state.authMode === "AnonymousOnly" ? "primary" : "subtle"}
                testId="auth-mode-anonymous"
                onPress={() => dispatch({ type: "SET_AUTH_MODE", mode: "AnonymousOnly" })}
              />
            </HStack>
          </HStack>

          {state.accountNotice && (
            <Badge
              theme={theme}
              label={state.accountNotice}
              tone="warning"
              testId="account-status-notice"
            />
          )}

          {state.accounts.map((acc, idx) => {
            const active = idx === state.activeAccountIndex;
            return (
              <Box
                key={acc.pageId}
                testId={`brand-account-${idx}`}
                style={{
                  backgroundColor: active ? t.elevated : t.surface,
                  borderColor: active ? t.accent_vivid : t.border,
                  borderWidth: 1,
                  borderStyle: "solid",
                  borderRadius: 12,
                  padding: 14,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <VStack gap={2}>
                  <Text theme={theme} role="active" size={14} weight={600}>
                    {acc.displayName} ({acc.handle})
                  </Text>
                  <Text theme={theme} role="middle" size={12} mono>
                    authuser={acc.authUser} · pageId={acc.pageId}
                  </Text>
                </VStack>
                <Button
                  theme={theme}
                  label={active ? "Selected" : "Switch"}
                  variant={active ? "primary" : "subtle"}
                  disabled={state.authMode === "AnonymousOnly"}
                  testId={`select-brand-${idx}`}
                  onPress={() => dispatch({ type: "SELECT_BRAND_ACCOUNT", index: idx })}
                />
              </Box>
            );
          })}
        </VStack>
      )}

      {/* Section 6: OPML & NewPipe Import Preview (N33 Immutable Plan + Dedupe) */}
      {state.settingsSection === "import" && (
        <VStack gap={12} testId="settings-section-import">
          <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={8}>
            <Text theme={theme} role="active" size={17} weight={700}>
              OPML & NewPipe Subscription Import (N33 Preview → Apply)
            </Text>
            <HStack gap={6}>
              <Button
                theme={theme}
                label="OPML Sample"
                variant={state.importSourceKind === "opml" ? "primary" : "subtle"}
                testId="import-src-opml"
                onPress={() => dispatch({ type: "SET_IMPORT_SOURCE", kind: "opml" })}
              />
              <Button
                theme={theme}
                label="NewPipe JSON Sample"
                variant={state.importSourceKind === "newpipe" ? "primary" : "subtle"}
                testId="import-src-newpipe"
                onPress={() => dispatch({ type: "SET_IMPORT_SOURCE", kind: "newpipe" })}
              />
              <Button
                theme={theme}
                label="Preview Import"
                variant="primary"
                testId="import-preview-button"
                onPress={() => dispatch({ type: "PREVIEW_IMPORT" })}
              />
            </HStack>
          </HStack>

          {state.importPreview && (
            <Box
              testId="import-preview-card"
              style={{
                backgroundColor: t.surface,
                borderColor: t.accent_vivid,
                borderWidth: 1,
                borderStyle: "solid",
                borderRadius: 14,
                padding: 16,
                gap: 10,
              }}
            >
              <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={8}>
                <Text theme={theme} role="active" size={14} weight={700} mono>
                  Plan {state.importPreview.importPlanId} · hash {state.importPreview.planHash}
                </Text>
                <Badge
                  theme={theme}
                  label={
                    state.importPreview.applied
                      ? "Applied"
                      : `${state.importPreview.uniqueNew} new · ${state.importPreview.duplicateInInput} duplicates · ${state.importPreview.alreadyPresent} existing`
                  }
                  tone={state.importPreview.applied ? "ok" : "accent"}
                  testId="import-dedupe-badge"
                />
              </HStack>

              {state.importPreview.entries.map((entry, idx) => (
                <HStack
                  key={`${entry.channelId}-${idx}`}
                  style={{ justifyContent: "space-between" }}
                >
                  <Text theme={theme} role="near" size={13}>
                    {entry.name} ({entry.channelId})
                  </Text>
                  <Badge
                    theme={theme}
                    label={
                      entry.duplicateInInput
                        ? "Duplicate in file"
                        : entry.alreadyPresent
                          ? "Already present"
                          : "New"
                    }
                    tone={entry.duplicateInInput || entry.alreadyPresent ? "warning" : "ok"}
                  />
                </HStack>
              ))}

              <HStack style={{ justifyContent: "space-between" }}>
                <Text theme={theme} role="middle" size={12}>
                  Total imported channels in library: {state.importedChannelIds.length}
                </Text>
                <Button
                  theme={theme}
                  label={state.importPreview.applied ? "Plan Applied" : "Apply Immutable Plan"}
                  variant="primary"
                  disabled={state.importPreview.applied}
                  testId="import-apply-button"
                  onPress={() => dispatch({ type: "APPLY_IMPORT" })}
                />
              </HStack>
            </Box>
          )}
        </VStack>
      )}

      {/* Section 7: Smooth Updates (Channel, Policy, State Simulator) */}
      {state.settingsSection === "updates" && (
        <VStack gap={14} testId="settings-section-updates">
          <Text theme={theme} role="active" size={17} weight={700}>
            Smooth Updates (v{state.updater.currentVersion} → v{state.updater.targetVersion})
          </Text>

          <HStack gap={10} style={{ flexWrap: "wrap" }}>
            <Text theme={theme} role="near" size={13} weight={600}>
              Channel:
            </Text>
            <Button
              theme={theme}
              label="stable"
              variant={state.updater.channel === "stable" ? "primary" : "subtle"}
              testId="update-channel-stable"
              onPress={() => dispatch({ type: "SET_UPDATE_CHANNEL", channel: "stable" })}
            />
            <Button
              theme={theme}
              label="nightly"
              variant={state.updater.channel === "nightly" ? "primary" : "subtle"}
              testId="update-channel-nightly"
              onPress={() => dispatch({ type: "SET_UPDATE_CHANNEL", channel: "nightly" })}
            />
          </HStack>

          <HStack gap={10} style={{ flexWrap: "wrap" }}>
            <Text theme={theme} role="near" size={13} weight={600}>
              Policy:
            </Text>
            <Button
              theme={theme}
              label="auto"
              variant={state.updater.policy === "auto" ? "primary" : "subtle"}
              testId="update-policy-auto"
              onPress={() => dispatch({ type: "SET_UPDATE_POLICY", policy: "auto" })}
            />
            <Button
              theme={theme}
              label="manual-only"
              variant={state.updater.policy === "manual-only" ? "primary" : "subtle"}
              testId="update-policy-manual"
              onPress={() => dispatch({ type: "SET_UPDATE_POLICY", policy: "manual-only" })}
            />
            <Badge
              theme={theme}
              label={`Scheduled checks: ${state.updater.scheduledChecksCount}`}
              tone={state.updater.scheduledChecksCount === 0 ? "ok" : "neutral"}
              testId="update-scheduled-checks-badge"
            />
          </HStack>

          <VStack gap={8}>
            <Text theme={theme} role="near" size={13} weight={600}>
              Simulate Update Pill & Recovery States (Top-Bar 160×32 Slot — Zero CLS):
            </Text>
            <HStack gap={6} style={{ flexWrap: "wrap" }}>
              {UPDATE_STATES.map((st) => (
                <Button
                  key={st}
                  theme={theme}
                  label={st}
                  variant={state.updater.state === st ? "primary" : "ghost"}
                  testId={`update-sim-${st}`}
                  onPress={() => dispatch({ type: "SIMULATE_UPDATE_STATE", state: st })}
                />
              ))}
            </HStack>
          </VStack>
        </VStack>
      )}
    </VStack>
  );
}

/**
 * Dedicated Video Watch Lease Screen (N25/N26/N27):
 * - Always AnonymousOnly (zero cookie writes / zero Brand Account access)
 * - Captions & Chapters support
 * - Restores previous music playback ONLY if queueRev remained unchanged during lease
 */
export function VideoWatchScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;
  const vw = state.videoWatch;
  const ratio = vw.durationMs > 0 ? vw.positionMs / vw.durationMs : 0;

  return (
    <VStack gap={18} testId="screen-video-watch">
      <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={10}>
        <HStack gap={8}>
          <Badge theme={theme} label="AnonymousOnly Lease" tone="ok" testId="vw-anon-badge" />
          <Badge
            theme={theme}
            label={`Saved queue_rev=${vw.savedQueueRev} · Current=${state.queueRev}`}
            tone="neutral"
          />
        </HStack>
        <Button
          theme={theme}
          label="Exit Video Watch"
          variant="primary"
          mobileTouch={metrics.isMobile}
          testId="vw-exit-button"
          onPress={() => dispatch({ type: "EXIT_VIDEO_WATCH" })}
        />
      </HStack>

      <Box
        testId="vw-player-surface"
        style={{
          backgroundColor: t.surface,
          background: theme.ambientBackdrop,
          borderColor: t.border,
          borderWidth: 1,
          borderStyle: "solid",
          borderRadius: 18,
          padding: 24,
          gap: 14,
        }}
      >
        <Text theme={theme} role="active" size={22} weight={700}>
          {vw.title}
        </Text>
        <Text theme={theme} role="near" size={14}>
          {vw.channel} · {formatTimeMs(vw.positionMs)} / {formatTimeMs(vw.durationMs)}
        </Text>
        <ProgressBar theme={theme} ratio={ratio} heightDp={8} />

        {vw.captionsEnabled && (
          <Box
            testId="vw-captions-box"
            style={{
              backgroundColor: t.elevated,
              borderColor: t.border,
              borderWidth: 1,
              borderStyle: "solid",
              borderRadius: 10,
              padding: 12,
            }}
          >
            <Text theme={theme} role="active" size={14}>
              {SAMPLE_VIDEO_WATCH.captions[vw.activeChapterIndex % SAMPLE_VIDEO_WATCH.captions.length]}
            </Text>
          </Box>
        )}

        <HStack gap={8} style={{ flexWrap: "wrap" }}>
          <Button
            theme={theme}
            label={vw.playing ? "Pause Video" : "Play Video"}
            variant="primary"
            testId="vw-play-toggle"
            onPress={() => dispatch({ type: "VIDEO_WATCH_TOGGLE_PLAY" })}
          />
          <Button
            theme={theme}
            label={vw.captionsEnabled ? "Captions: ON" : "Captions: OFF"}
            variant="subtle"
            testId="vw-captions-toggle"
            onPress={() => dispatch({ type: "VIDEO_WATCH_TOGGLE_CAPTIONS" })}
          />
        </HStack>
      </Box>

      <VStack gap={8}>
        <Text theme={theme} role="active" size={16} weight={700}>
          Chapters
        </Text>
        <HStack gap={8} style={{ flexWrap: "wrap" }}>
          {SAMPLE_VIDEO_WATCH.chapters.map((chap, idx) => (
            <Button
              key={chap.title}
              theme={theme}
              label={`${formatTimeMs(chap.startMs)} ${chap.title}`}
              variant={vw.activeChapterIndex === idx ? "primary" : "subtle"}
              testId={`vw-chapter-${idx}`}
              onPress={() => dispatch({ type: "VIDEO_WATCH_SELECT_CHAPTER", index: idx })}
            />
          ))}
        </HStack>
      </VStack>
    </VStack>
  );
}
