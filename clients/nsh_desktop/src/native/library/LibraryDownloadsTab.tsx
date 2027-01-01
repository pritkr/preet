// Preet desktop v1 — Library Downloads tab: storage quota, format/subtitle picker,
// and a filterable offline download queue with inline two-step purge confirmations.
// Semantic tokens only; zero raw hex colors, zero glass layers in rows/chips;
// every interactive control keeps a >= 44pt hit target.

import { Text, View, computed, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import {
  DOWNLOAD_FORMAT_OPTIONS,
  OFFLINE_QUEUE_BUCKET_OPTIONS,
  SUBTITLE_FORMAT_OPTIONS,
  SUBTITLE_LANG_OPTIONS,
  calculateEtaMs,
  calculateItemProgressPercent,
  countQueueItemsByBucket,
  filterQueueItemsByBucket,
  formatDownloadSpeed,
  formatEta,
  formatQueueStatusLabel,
  redactOfflineError,
  type DownloadFormatOption,
  type OfflineQueueBucket,
  type OfflineQueueItem,
  type OfflineQueueItemStatus,
  type OfflineQueueState,
  type SubtitleFormat,
  type SubtitleLang,
} from "../../model/offline_queue_model";
import {
  formatStorageBytes,
  formatStoragePercent,
  type StorageBreakdown,
  type StorageWarningLevel,
} from "../../model/storage_manager";
import type { ResolvedTheme } from "../../themes";
import { createBrowseStyles } from "../browse/BrowsePrimitives";
import { PreetIcon } from "../icons/PreetIcons";
import { singleLine } from "./library_shared";

export interface LibraryDownloadsTabProps {
  readonly theme: ResolvedTheme;
  readonly queue: OfflineQueueState;
  readonly storageBreakdown?: StorageBreakdown;
  readonly quotaBytes?: number | null;
  readonly usedBytes?: number;
  readonly selectedFormat?: DownloadFormatOption;
  readonly selectedSubtitleLang?: SubtitleLang;
  readonly selectedSubtitleFormat?: SubtitleFormat;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onPauseItem?: (id: string) => void;
  readonly onResumeItem?: (id: string) => void;
  readonly onRetryItem?: (id: string) => void;
  readonly onRemoveItem?: (id: string) => void;
  readonly onPauseAll?: () => void;
  readonly onResumeAll?: () => void;
  readonly onFormatChange?: (format: DownloadFormatOption) => void;
  readonly onSubtitleLangChange?: (lang: SubtitleLang) => void;
  readonly onSubtitleFormatChange?: (format: SubtitleFormat) => void;
  readonly onPurgeFailed?: () => void;
  readonly onPurgeStaleParts?: () => void;
  readonly onClearCompleted?: () => void;
  readonly onRetryFailed?: () => void;
  readonly onPurgeAll?: () => void;
  readonly onDismissError?: () => void;
  readonly onPlayOffline?: (item: OfflineQueueItem) => void;
}

type PurgeKind = "failed" | "parts" | "completed" | "all";

function isQueueItem(value: unknown): value is OfflineQueueItem {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as OfflineQueueItem;
  return typeof candidate.id === "string" && candidate.id.length > 0 && typeof candidate.status === "string";
}

function canPauseItem(status: OfflineQueueItemStatus): boolean {
  return status === "queued" || status === "downloading" || status === "waiting_retry";
}

export function LibraryDownloadsTab(props: LibraryDownloadsTabProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, false);
  const isDark = t.polarity === "dark";

  const busy = (): boolean => props.busy === true;
  const bucket = signal<OfflineQueueBucket>("all");
  const pendingPurge = signal<PurgeKind | null>(null);

  const queueItems = computed<readonly OfflineQueueItem[]>(() => {
    const raw = props.queue?.items;
    if (!Array.isArray(raw)) return [];
    return raw.filter(isQueueItem);
  });
  const bucketCounts = computed(() => countQueueItemsByBucket(queueItems()));
  const visibleItems = computed<readonly OfflineQueueItem[]>(() => filterQueueItemsByBucket(queueItems(), bucket()));

  const breakdown = computed<StorageBreakdown | null>(() =>
    props.storageBreakdown && typeof props.storageBreakdown === "object" ? props.storageBreakdown : null,
  );

  const quotaBytes = (): number => {
    const direct = props.quotaBytes;
    if (typeof direct === "number" && Number.isFinite(direct) && direct > 0) return direct;
    const fromBreakdown = breakdown()?.quotaBytes;
    if (typeof fromBreakdown === "number" && Number.isFinite(fromBreakdown) && fromBreakdown > 0) return fromBreakdown;
    return 0;
  };

  const usedBytes = (): number => {
    const direct = props.usedBytes;
    if (typeof direct === "number" && Number.isFinite(direct) && direct >= 0) return direct;
    const fromBreakdown = breakdown()?.totalBytes;
    return typeof fromBreakdown === "number" && Number.isFinite(fromBreakdown) && fromBreakdown >= 0 ? fromBreakdown : 0;
  };

  const warningLevel = computed<StorageWarningLevel>(() => {
    const level = breakdown()?.warning?.level;
    if (level === "ok" || level === "warning" || level === "critical") return level;
    const quota = quotaBytes();
    if (quota > 0) {
      const ratio = usedBytes() / quota;
      if (ratio >= 0.95) return "critical";
      if (ratio >= 0.85) return "warning";
    }
    return "ok";
  });

  const quotaSet = computed<boolean>(() => quotaBytes() > 0);

  const usedPercent = computed<number>(() => {
    const quota = quotaBytes();
    if (quota <= 0) return 0;
    return Math.max(0, Math.min(100, (usedBytes() / quota) * 100));
  });

  const remainingBytes = computed<number>(() => Math.max(0, quotaBytes() - usedBytes()));
  const overQuotaBytes = computed<number>(() => Math.max(0, usedBytes() - quotaBytes()));

  const barColor = computed<string>(() => {
    const level = warningLevel();
    if (level === "critical") return t.tokens.destructive;
    if (level === "warning") return t.tokens.status_warning;
    return t.tokens.accent_vivid;
  });

  const usageColor = computed<string>(() => {
    const level = warningLevel();
    if (level === "critical") return t.tokens.destructive;
    if (level === "warning") return t.tokens.status_warning;
    return t.tokens.accent_vivid;
  });

  const quotaLabel = computed<string>(() => {
    if (quotaSet()) return formatStorageBytes(quotaBytes());
    const total = breakdown()?.totalBytes;
    return typeof total === "number" && total > 0 ? formatStorageBytes(total) : "No quota set";
  });

  const storageMessage = computed<string>(() => {
    const warning = breakdown()?.warning;
    if (warning && typeof warning.message === "string" && warning.message.trim().length > 0) return warning.message;
    const level = warningLevel();
    if (level === "critical") return "Offline storage is critically full. Free space before downloading more.";
    if (level === "warning") return "Offline storage is nearing its limit.";
    return "Offline storage is within safe limits.";
  });

  const storageMessageColor = computed<string>(() => {
    const level = warningLevel();
    if (level === "critical") return t.tokens.destructive;
    if (level === "warning") return t.tokens.status_warning;
    return t.tokens.ink_middle;
  });

  const stalePartCount = computed<number>(() => {
    const count = breakdown()?.stalePartCount;
    return typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  });

  const stalePartLabel = computed<string>(() => {
    const count = stalePartCount();
    if (count <= 0) return "";
    const bytes = breakdown()?.stalePartBytes;
    const size = typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0 ? ` (${formatStorageBytes(bytes)})` : "";
    return `${count} stale .part ${count === 1 ? "file" : "files"}${size} can be cleaned up.`;
  });

  const purgeConfirmText = computed<string>(() => {
    const pending = pendingPurge();
    if (pending === "failed") return "Remove all failed downloads from the queue?";
    if (pending === "parts") return "Delete stale incomplete .part files?";
    if (pending === "completed") return "Clear all finished downloads and free their offline storage?";
    if (pending === "all") return "Delete every downloaded file and clear the queue? This cannot be undone.";
    return "";
  });

  const runPendingPurge = (): void => {
    const pending = pendingPurge();
    pendingPurge.set(null);
    if (busy()) return;
    if (pending === "failed") props.onPurgeFailed?.();
    else if (pending === "parts") props.onPurgeStaleParts?.();
    else if (pending === "completed") props.onClearCompleted?.();
    else if (pending === "all") props.onPurgeAll?.();
  };

  const warningBadgeLabel = computed<string>(() => {
    const level = warningLevel();
    if (level === "critical") return "Storage full";
    if (level === "warning") return "Low space";
    return "";
  });

  const currentFormat = computed<DownloadFormatOption>(() => {
    const value = props.selectedFormat;
    return DOWNLOAD_FORMAT_OPTIONS.some((option) => option.id === value) ? (value as DownloadFormatOption) : "audio";
  });

  const currentSubtitleLang = computed<SubtitleLang>(() => {
    const value = props.selectedSubtitleLang;
    return SUBTITLE_LANG_OPTIONS.some((option) => option.id === value) ? (value as SubtitleLang) : "off";
  });

  const currentSubtitleFormat = computed<SubtitleFormat>(() => {
    const value = props.selectedSubtitleFormat;
    return SUBTITLE_FORMAT_OPTIONS.some((option) => option.id === value) ? (value as SubtitleFormat) : "vtt";
  });

  const errorText = computed<string>(() => redactOfflineError(props.error));
  const pausedAll = computed<boolean>(() => props.queue?.pausedAll === true);

  const emptyTitle = computed<string>(() => {
    switch (bucket()) {
      case "active":
        return "Nothing downloading";
      case "paused":
        return "No paused downloads";
      case "failed":
        return "No failed downloads";
      case "completed":
        return "No finished downloads";
      case "all":
      default:
        return "No downloads yet";
    }
  });

  const emptyBody = computed<string>(() => {
    switch (bucket()) {
      case "active":
        return "New downloads will start here when the queue and network allow.";
      case "paused":
        return "Pause a download to park it here until you resume it.";
      case "failed":
        return "Downloads that fail after retries show up here with a Retry action.";
      case "completed":
        return "Finished downloads appear here and can be played offline.";
      case "all":
      default:
        return "Songs you save for offline listening appear here.";
    }
  });

  const statusColor = (status: OfflineQueueItemStatus): string => {
    if (status === "completed") return t.tokens.status_ok;
    if (status === "failed") return t.tokens.destructive;
    if (status === "paused" || status === "waiting_retry") return t.tokens.status_warning;
    if (status === "downloading") return t.tokens.accent_vivid;
    return t.tokens.ink_middle;
  };

  const itemTitle = (item: OfflineQueueItem): string => {
    const raw = typeof item.title === "string" ? item.title.trim() : "";
    if (raw.length > 0) return raw;
    return typeof item.trackId === "string" && item.trackId.length > 0 ? item.trackId : "Untitled download";
  };

  const itemArtist = (item: OfflineQueueItem): string => {
    const raw = typeof item.artist === "string" ? item.artist.trim() : "";
    return raw.length > 0 ? raw : "Unknown artist";
  };

  const itemPctLabel = (item: OfflineQueueItem): string => `${Math.round(calculateItemProgressPercent(item))}%`;

  const itemSizeLabel = (item: OfflineQueueItem): string => {
    const downloaded = formatStorageBytes(item.bytesDownloaded);
    const total =
      typeof item.totalBytes === "number" && Number.isFinite(item.totalBytes) && item.totalBytes > 0
        ? formatStorageBytes(item.totalBytes)
        : "\u2014";
    return `${downloaded} / ${total} · ${itemPctLabel(item)}`;
  };

  const itemEtaLabel = (item: OfflineQueueItem): string => {
    const total = typeof item.totalBytes === "number" && Number.isFinite(item.totalBytes) ? item.totalBytes : 0;
    const downloaded =
      typeof item.bytesDownloaded === "number" && Number.isFinite(item.bytesDownloaded) ? item.bytesDownloaded : 0;
    const remaining = Math.max(0, total - downloaded);
    const etaMs = calculateEtaMs(remaining, item.speedBytesPerSec);
    const formatted = formatEta(etaMs);
    return formatted.length > 0 ? formatted : "\u2014";
  };

  const itemErrorText = (item: OfflineQueueItem): string => redactOfflineError(item.lastError);

  const glassBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const glassBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);

  const pillSurface = {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: glassBorder,
    backgroundColor: glassBg,
    paddingLeft: 14,
    paddingRight: 14,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 6,
  };

  const cardSurface = {
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: glassBorder,
    backgroundColor: glassBg,
    padding: 14,
  };

  const chipLabel = (selected: boolean): string => (selected ? t.tokens.on_accent : t.tokens.ink_middle);
  const chipBorder = (selected: boolean): string => (selected ? t.tokens.accent_vivid : glassBorder);
  const chipBg = (selected: boolean): string => (selected ? t.tokens.accent_vivid : glassBg);

  return (
    <View testID="downloads-tab" style={{ gap: 14 }}>
      <If when={errorText().length > 0}>
        <View
          testID="downloads-error-banner"
          role="alert"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.45 : 0.3),
            backgroundColor: glassBg,
            paddingLeft: 12,
            paddingRight: 8,
            paddingTop: 6,
            paddingBottom: 6,
          }}
        >
          <PreetIcon name="alert_circle" size={16} color={t.tokens.destructive} />
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, fontWeight: "500", color: t.tokens.destructive }}>
            {errorText()}
          </Text>
          <View
            role="button"
            testID="downloads-error-dismiss"
            accessibilityLabel="Dismiss downloads error"
            onPress={() => props.onDismissError?.()}
            {...s.interactiveStates}
            style={{
              minWidth: 44,
              minHeight: 44,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: t.tokens.border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon name="close" size={14} color={t.tokens.ink_middle} />
          </View>
        </View>
      </If>

      <View testID="downloads-storage-card" style={cardSurface}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <PreetIcon name="shield" size={15} color={t.tokens.ink_middle} />
            <Text style={{ fontSize: 14, fontWeight: "700", color: t.tokens.ink_active }}>Offline storage</Text>
            <If when={warningBadgeLabel().length > 0}>
              <View
                testID="downloads-storage-warning-badge"
                style={{
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(barColor(), isDark ? 0.55 : 0.45),
                  backgroundColor: parseColorToRgba(barColor(), isDark ? 0.18 : 0.12),
                  paddingLeft: 8,
                  paddingRight: 8,
                  paddingTop: 2,
                  paddingBottom: 2,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: barColor() }} />
                <Text style={{ fontSize: 11, fontWeight: "700", color: barColor() }}>
                  {warningBadgeLabel()}
                </Text>
              </View>
            </If>
          </View>
          <Text
            testID="downloads-storage-percent"
            style={{ fontSize: 12, fontWeight: "700", color: quotaSet() ? usageColor() : t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}
          >
            {quotaSet() ? formatStoragePercent(usedPercent()) : "No limit"}
          </Text>
        </View>

        <View
          testID="downloads-storage-bar"
          role="progressbar"
          accessibilityLabel={
            quotaSet()
              ? `Offline storage used ${formatStoragePercent(usedPercent())}`
              : `Offline storage used ${formatStorageBytes(usedBytes())}`
          }
          style={{
            height: 10,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.border, isDark ? 0.45 : 0.65),
            backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.06),
            overflow: "hidden",
          }}
        >
          <View
            testID="downloads-storage-bar-fill"
            style={{ height: 8, width: `${usedPercent()}%`, borderRadius: 999, backgroundColor: barColor() }}
          />
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ fontSize: 12, color: t.tokens.ink_middle, fontVariant: ["tabular-nums"] }}>
            {`${formatStorageBytes(usedBytes())} used${quotaSet() ? ` of ${quotaLabel()}` : ""}`}
          </Text>
          <If when={quotaSet() && overQuotaBytes() > 0}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.destructive, fontVariant: ["tabular-nums"] }}>
              {`${formatStorageBytes(overQuotaBytes())} over quota`}
            </Text>
          </If>
          <If when={quotaSet() && overQuotaBytes() <= 0}>
            <Text style={{ fontSize: 12, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
              {`${formatStorageBytes(remainingBytes())} remaining`}
            </Text>
          </If>
        </View>

        <Text testID="downloads-storage-message" style={{ fontSize: 12, lineHeight: 16, color: storageMessageColor() }}>
          {storageMessage()}
        </Text>

        <If when={stalePartLabel().length > 0}>
          <Text testID="downloads-stale-parts" style={{ fontSize: 12, lineHeight: 16, color: t.tokens.status_warning }}>
            {stalePartLabel()}
          </Text>
        </If>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <View
            role="button"
            testID="downloads-purge-failed"
            accessibilityLabel="Purge failed downloads"
            accessibilityState={{ selected: pendingPurge() === "failed", disabled: busy() }}
            onPress={() => {
              if (busy()) return;
              pendingPurge.set(pendingPurge() === "failed" ? null : "failed");
            }}
            {...(pendingPurge() === "failed" ? s.dangerButtonStates : s.interactiveStates)}
            style={{
              ...pillSurface,
              minWidth: 44,
              minHeight: 44,
              borderColor: pendingPurge() === "failed" ? t.tokens.destructive : t.tokens.border,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Purge Failed</Text>
          </View>
          <View
            role="button"
            testID="downloads-clear-completed"
            accessibilityLabel="Clear completed downloads"
            accessibilityState={{ selected: pendingPurge() === "completed", disabled: busy() || bucketCounts().completed === 0 }}
            onPress={() => {
              if (busy() || bucketCounts().completed === 0) return;
              pendingPurge.set(pendingPurge() === "completed" ? null : "completed");
            }}
            {...(pendingPurge() === "completed" ? s.dangerButtonStates : s.interactiveStates)}
            style={{
              ...pillSurface,
              minWidth: 44,
              minHeight: 44,
              borderColor: pendingPurge() === "completed" ? t.tokens.destructive : t.tokens.border,
              opacity: busy() || bucketCounts().completed === 0 ? 0.55 : 1,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Clear Completed</Text>
          </View>
          <View
            role="button"
            testID="downloads-purge-parts"
            accessibilityLabel="Clean stale part files"
            accessibilityState={{ selected: pendingPurge() === "parts", disabled: busy() }}
            onPress={() => {
              if (busy()) return;
              pendingPurge.set(pendingPurge() === "parts" ? null : "parts");
            }}
            {...(pendingPurge() === "parts" ? s.dangerButtonStates : s.interactiveStates)}
            style={{
              ...pillSurface,
              minWidth: 44,
              minHeight: 44,
              borderColor: pendingPurge() === "parts" ? t.tokens.destructive : t.tokens.border,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Clean .part</Text>
          </View>
          <View
            role="button"
            testID="downloads-purge-all"
            accessibilityLabel="Purge all downloads"
            accessibilityState={{ selected: pendingPurge() === "all", disabled: busy() }}
            onPress={() => {
              if (busy()) return;
              pendingPurge.set(pendingPurge() === "all" ? null : "all");
            }}
            {...s.dangerButtonStates}
            style={{
              ...pillSurface,
              minWidth: 44,
              minHeight: 44,
              borderColor: t.tokens.destructive,
            }}
          >
            <PreetIcon name="close" size={12} color={t.tokens.destructive} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.destructive }}>Purge All</Text>
          </View>
        </View>

        <If when={pendingPurge() !== null}>
          <View
            testID="downloads-purge-confirm-row"
            style={{
              gap: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.45 : 0.3),
              backgroundColor: glassBg,
              padding: 10,
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.destructive }}>
              {purgeConfirmText()}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <View
                role="button"
                testID="downloads-purge-confirm"
                accessibilityLabel="Confirm purge"
                accessibilityState={{ disabled: busy() }}
                onPress={runPendingPurge}
                {...s.dangerButtonStates}
                style={{
                  ...pillSurface,
                  minWidth: 44,
                  minHeight: 44,
                  borderColor: t.tokens.destructive,
                  backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.24 : 0.16),
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.destructive }}>Confirm</Text>
              </View>
              <View
                role="button"
                testID="downloads-purge-cancel"
                accessibilityLabel="Cancel purge"
                onPress={() => pendingPurge.set(null)}
                {...s.interactiveStates}
                style={{ ...pillSurface, minWidth: 44, minHeight: 44 }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle }}>Cancel</Text>
              </View>
            </View>
          </View>
        </If>
      </View>

      <View testID="downloads-format-card" style={cardSurface}>
        <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.ink_middle }}>Download quality</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Each of={DOWNLOAD_FORMAT_OPTIONS} key={(option) => option.id}>
            {(option) => {
              const selected = (): boolean => currentFormat() === option().id;
              return (
                <View
                  role="button"
                  testID={`downloads-format-${option().id}`}
                  accessibilityLabel={`Download quality ${option().label}`}
                  accessibilityState={{ selected: selected(), disabled: busy() }}
                  onPress={() => {
                    if (!busy()) props.onFormatChange?.(option().id);
                  }}
                  {...(selected() ? s.accentButtonStates : s.interactiveStates)}
                  style={{
                    minWidth: 44,
                    minHeight: 44,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: chipBorder(selected()),
                    backgroundColor: chipBg(selected()),
                    paddingLeft: 14,
                    paddingRight: 14,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: selected() ? "700" : "600", color: chipLabel(selected()) }}>
                    {option().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        <View style={{ height: 1, backgroundColor: t.tokens.border }} />

        <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.ink_middle }}>Subtitles</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Each of={SUBTITLE_LANG_OPTIONS} key={(option) => option.id}>
            {(option) => {
              const selected = (): boolean => currentSubtitleLang() === option().id;
              return (
                <View
                  role="button"
                  testID={`downloads-subtitle-lang-${option().id}`}
                  accessibilityLabel={`Subtitle language ${option().label}`}
                  accessibilityState={{ selected: selected(), disabled: busy() }}
                  onPress={() => {
                    if (!busy()) props.onSubtitleLangChange?.(option().id);
                  }}
                  {...(selected() ? s.accentButtonStates : s.interactiveStates)}
                  style={{
                    minWidth: 44,
                    minHeight: 44,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: chipBorder(selected()),
                    backgroundColor: chipBg(selected()),
                    paddingLeft: 14,
                    paddingRight: 14,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: selected() ? "700" : "600", color: chipLabel(selected()) }}>
                    {option().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.ink_middle }}>Subtitle format</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Each of={SUBTITLE_FORMAT_OPTIONS} key={(option) => option.id}>
            {(option) => {
              const selected = (): boolean => currentSubtitleFormat() === option().id;
              return (
                <View
                  role="button"
                  testID={`downloads-subtitle-format-${option().id}`}
                  accessibilityLabel={`Subtitle format ${option().label}`}
                  accessibilityState={{ selected: selected(), disabled: busy() }}
                  onPress={() => {
                    if (!busy()) props.onSubtitleFormatChange?.(option().id);
                  }}
                  {...(selected() ? s.accentButtonStates : s.interactiveStates)}
                  style={{
                    minWidth: 44,
                    minHeight: 44,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: chipBorder(selected()),
                    backgroundColor: chipBg(selected()),
                    paddingLeft: 14,
                    paddingRight: 14,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: selected() ? "700" : "600", color: chipLabel(selected()) }}>
                    {option().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      <View testID="downloads-queue-section" style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Each of={OFFLINE_QUEUE_BUCKET_OPTIONS} key={(option) => option.id}>
              {(option) => {
                const selected = (): boolean => bucket() === option().id;
                const count = (): number => bucketCounts()[option().id];
                return (
                  <View
                    role="button"
                    testID={`downloads-filter-${option().id}`}
                    accessibilityLabel={`Show ${option().label} downloads`}
                    accessibilityState={{ selected: selected() }}
                    onPress={() => bucket.set(option().id)}
                    {...(selected() ? s.accentButtonStates : s.interactiveStates)}
                    style={{
                      minWidth: 44,
                      minHeight: 44,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: chipBorder(selected()),
                      backgroundColor: chipBg(selected()),
                      paddingLeft: 12,
                      paddingRight: 12,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: selected() ? "700" : "600", color: chipLabel(selected()) }}>
                      {option().label}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "700",
                        color: selected() ? t.tokens.on_accent : t.tokens.ink_distant,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {`${count()}`}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <If when={bucketCounts().failed > 0}>
              <View
                role="button"
                testID="downloads-retry-failed"
                accessibilityLabel="Retry all failed downloads"
                accessibilityState={{ disabled: busy() }}
                onPress={() => {
                  if (!busy()) props.onRetryFailed?.();
                }}
                {...s.interactiveStates}
                style={{
                  ...pillSurface,
                  minWidth: 44,
                  minHeight: 44,
                  borderColor: t.tokens.status_warning,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.status_warning }}>
                  {`Retry Failed (${bucketCounts().failed})`}
                </Text>
              </View>
            </If>
            <View
              role="button"
              testID="downloads-pause-all"
              accessibilityLabel="Pause all downloads"
              accessibilityState={{ disabled: busy() || bucketCounts().active === 0 }}
              onPress={() => {
                if (!busy() && bucketCounts().active > 0) props.onPauseAll?.();
              }}
              {...s.interactiveStates}
              style={{
                ...pillSurface,
                minWidth: 44,
                minHeight: 44,
                opacity: busy() || bucketCounts().active === 0 ? 0.55 : 1,
              }}
            >
              <PreetIcon name="pause" size={13} color={t.tokens.ink_active} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Pause All</Text>
            </View>
            <View
              role="button"
              testID="downloads-resume-all"
              accessibilityLabel="Resume all downloads"
              accessibilityState={{ disabled: busy() || (bucketCounts().paused === 0 && !pausedAll()) }}
              onPress={() => {
                if (!busy() && (bucketCounts().paused > 0 || pausedAll())) props.onResumeAll?.();
              }}
              {...s.accentButtonStates}
              style={{
                ...pillSurface,
                minWidth: 44,
                minHeight: 44,
                borderColor: t.tokens.accent_vivid,
                backgroundColor: t.tokens.accent_vivid,
                opacity: busy() || (bucketCounts().paused === 0 && !pausedAll()) ? 0.55 : 1,
              }}
            >
              <PreetIcon name="play" size={13} color={t.tokens.on_accent} />
              <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>Resume All</Text>
            </View>
          </View>
        </View>

        <If when={visibleItems().length === 0}>
          <View
            testID="downloads-empty"
            style={{
              gap: 6,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: glassBg,
              padding: 16,
              alignItems: "center",
            }}
          >
            <PreetIcon name="queue" size={24} color={t.tokens.ink_distant} />
            <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active }}>{emptyTitle()}</Text>
            <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant, textAlign: "center" }}>
              {emptyBody()}
            </Text>
          </View>
        </If>

        <View style={{ gap: 8 }}>
          <Each of={visibleItems()} key={(item) => item.id}>
            {(item) => {
              const title = (): string => itemTitle(item());
              const showError = (): boolean => {
                const current = item();
                return (
                  (current.status === "failed" || current.status === "waiting_retry") &&
                  itemErrorText(current).length > 0
                );
              };
              return (
                <View
                  testID={`download-row-${item().id}`}
                  style={{
                    gap: 10,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: glassBorder,
                    backgroundColor: glassBg,
                    padding: 12,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        style={{
                          fontSize: 14,
                          lineHeight: 19,
                          fontWeight: "600",
                          color: t.tokens.ink_active,
                          ...singleLine,
                        }}
                      >
                        {title()}
                      </Text>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant, ...singleLine }}>
                        {itemArtist(item())}
                      </Text>
                    </View>
                    <View
                      testID={`download-status-${item().id}`}
                      accessibilityLabel={`Status: ${formatQueueStatusLabel(item().status)}`}
                      style={{
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: parseColorToRgba(statusColor(item().status), isDark ? 0.48 : 0.36),
                        backgroundColor: parseColorToRgba(statusColor(item().status), isDark ? 0.18 : 0.12),
                        paddingLeft: 10,
                        paddingRight: 10,
                        paddingTop: 4,
                        paddingBottom: 4,
                        minHeight: 24,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 999,
                          backgroundColor: statusColor(item().status),
                        }}
                      />
                      <Text style={{ fontSize: 11, fontWeight: "700", color: statusColor(item().status) }}>
                        {formatQueueStatusLabel(item().status)}
                      </Text>
                    </View>
                  </View>

                  <View style={{ gap: 5 }}>
                    <View
                      style={{
                        height: 5,
                        borderRadius: 999,
                        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08),
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: 5,
                          width: `${Math.round(calculateItemProgressPercent(item()))}%`,
                          borderRadius: 999,
                          backgroundColor: statusColor(item().status),
                        }}
                      />
                    </View>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                      <Text style={{ fontSize: 11, color: t.tokens.ink_middle, fontVariant: ["tabular-nums"] }}>
                        {itemSizeLabel(item())}
                      </Text>
                      <If when={item().status === "downloading"}>
                        <Text
                          testID={`download-row-speed-${item().id}`}
                          style={{ fontSize: 11, color: t.tokens.ink_middle, fontVariant: ["tabular-nums"] }}
                        >
                          {`${formatDownloadSpeed(item().speedBytesPerSec)} \u00b7 ETA ${itemEtaLabel(item())}`}
                        </Text>
                      </If>
                    </View>
                  </View>

                  <If when={showError()}>
                    <Text
                      testID={`download-row-error-${item().id}`}
                      style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: t.tokens.destructive }}
                    >
                      {itemErrorText(item())}
                    </Text>
                  </If>

                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                    <If when={canPauseItem(item().status)}>
                      <View
                        role="button"
                        testID={`download-pause-${item().id}`}
                        accessibilityLabel={`Pause ${title()}`}
                        accessibilityState={{ disabled: busy() }}
                        onPress={() => {
                          if (!busy()) props.onPauseItem?.(item().id);
                        }}
                        {...s.interactiveStates}
                        style={{
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: t.tokens.border,
                          paddingLeft: 10,
                          paddingRight: 10,
                          minWidth: 44,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active }}>Pause</Text>
                      </View>
                    </If>
                    <If when={item().status === "paused"}>
                      <View
                        role="button"
                        testID={`download-resume-${item().id}`}
                        accessibilityLabel={`Resume ${title()}`}
                        accessibilityState={{ disabled: busy() }}
                        onPress={() => {
                          if (!busy()) props.onResumeItem?.(item().id);
                        }}
                        {...s.accentButtonStates}
                        style={{
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: t.tokens.accent_vivid,
                          backgroundColor: t.tokens.accent_vivid,
                          paddingLeft: 10,
                          paddingRight: 10,
                          minWidth: 44,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.on_accent }}>Resume</Text>
                      </View>
                    </If>
                    <If when={item().status === "failed"}>
                      <View
                        role="button"
                        testID={`download-retry-${item().id}`}
                        accessibilityLabel={`Retry ${title()}`}
                        accessibilityState={{ disabled: busy() }}
                        onPress={() => {
                          if (!busy()) props.onRetryItem?.(item().id);
                        }}
                        {...s.accentButtonStates}
                        style={{
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: t.tokens.status_warning,
                          paddingLeft: 10,
                          paddingRight: 10,
                          minWidth: 44,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.status_warning }}>Retry</Text>
                      </View>
                    </If>
                    <If when={item().status === "completed"}>
                      <View
                        role="button"
                        testID={`download-play-${item().id}`}
                        accessibilityLabel={`Play ${title()} offline`}
                        accessibilityState={{ disabled: busy() }}
                        onPress={() => {
                          if (!busy()) props.onPlayOffline?.(item());
                        }}
                        {...s.accentButtonStates}
                        style={{
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: t.tokens.accent_vivid,
                          backgroundColor: t.tokens.accent_vivid,
                          paddingLeft: 10,
                          paddingRight: 10,
                          minWidth: 44,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.on_accent }}>Play</Text>
                      </View>
                    </If>
                    <View
                      role="button"
                      testID={`download-remove-${item().id}`}
                      accessibilityLabel={`Remove ${title()}`}
                      accessibilityState={{ disabled: busy() }}
                      onPress={() => {
                        if (!busy()) props.onRemoveItem?.(item().id);
                      }}
                      {...s.dangerButtonStates}
                      style={{
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: t.tokens.border,
                        paddingLeft: 10,
                        paddingRight: 10,
                        minWidth: 44,
                        minHeight: 44,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.destructive }}>Remove</Text>
                    </View>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
    </View>
  );
}