//! Pure NSH P3 screen view models, state machines, and layout constants.
//!
//! Covers:
//! 1. Library & Local Folders (`Albums | Artists | Tracks | Folders`, durable Android SAF).
//! 2. Offline Downloads (strict `ExplicitlyRetained` vs `EphemeralCache`, safe `.part` sweep, 4 Hz cap).
//! 3. Settings & Brand Accounts (7 sections, `(auth_user, page_id)` rollback, Rex-style smooth updates).
//! 4. Queue Drawer (380–420dp desktop / 88% mobile sheet, duplicate-track identity safety, undo).
//!
//! Zero raw hex literals are used; all colors reference semantic tokens from `theme.json`.

// ---------------------------------------------------------------------------
// Semantic token keys (no raw hex literals)
// ---------------------------------------------------------------------------

pub const TOKEN_SURFACE: &str = "surface";
pub const TOKEN_SURFACE_ELEVATED: &str = "surface_elevated";
pub const TOKEN_FOREGROUND: &str = "foreground";
pub const TOKEN_FOREGROUND_MUTED: &str = "foreground_muted";
pub const TOKEN_ACCENT: &str = "accent";
pub const TOKEN_BORDER_SUBTLE: &str = "border_subtle";
pub const TOKEN_STATUS_WARNING: &str = "status_warning";
pub const TOKEN_STATUS_ERROR: &str = "status_error";
pub const TOKEN_STATUS_OK: &str = "status_ok";

// ---------------------------------------------------------------------------
// 1. Library & Local Folders
// ---------------------------------------------------------------------------

/// Top-level tabs in the Library screen.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum LibraryTab {
    #[default]
    Albums,
    Artists,
    Tracks,
    Folders,
}

impl LibraryTab {
    pub const ALL: [Self; 4] = [Self::Albums, Self::Artists, Self::Tracks, Self::Folders];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Albums => "Albums",
            Self::Artists => "Artists",
            Self::Tracks => "Tracks",
            Self::Folders => "Folders",
        }
    }
}

/// Lifecycle state for a registered local music folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FolderState {
    Scanning,
    Ready,
    PermissionRevoked,
    Moved,
    Unavailable,
    ScanCancelled,
}

impl FolderState {
    pub const fn label(self) -> &'static str {
        match self {
            Self::Scanning => "Scanning",
            Self::Ready => "Ready",
            Self::PermissionRevoked => "Permission revoked",
            Self::Moved => "Moved",
            Self::Unavailable => "Unavailable",
            Self::ScanCancelled => "Scan cancelled",
        }
    }

    pub const fn is_healthy(self) -> bool {
        matches!(self, Self::Ready)
    }
}

/// Durable Android Storage Access Framework (`persistedUriPermissions`) status.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SafPermissionStatus {
    #[default]
    NotApplicable,
    Persisted,
    Revoked,
    NeedsRegrant,
}

/// A single local folder tracked by the library index.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalFolderEntry {
    pub id: String,
    pub display_name: String,
    pub location: String,
    pub state: FolderState,
    pub track_count: u32,
    pub saf_status: SafPermissionStatus,
    pub last_scan_epoch_ms: u64,
}

/// Confirmation prompt copy when removing a folder from the Preet library.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoveFolderConfirmation {
    pub folder_id: String,
    pub title: String,
    pub message: String,
    pub confirm_label: &'static str,
    pub cancel_label: &'static str,
}

impl RemoveFolderConfirmation {
    pub fn for_folder(folder_id: impl Into<String>, display_name: &str) -> Self {
        Self {
            folder_id: folder_id.into(),
            title: format!("Remove \"{display_name}\" from library?"),
            message: "This removes the folder from Preet's library only. Your device files remain untouched on disk.".to_string(),
            confirm_label: "Remove from library",
            cancel_label: "Cancel",
        }
    }
}

/// Pure view model for the Library & Local Folders screen.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LibraryViewModel {
    pub active_tab: LibraryTab,
    pub folders: Vec<LocalFolderEntry>,
    pub pending_remove: Option<RemoveFolderConfirmation>,
}

impl LibraryViewModel {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn select_tab(&mut self, tab: LibraryTab) {
        self.active_tab = tab;
    }

    pub fn add_folder(&mut self, folder: LocalFolderEntry) {
        self.folders.push(folder);
    }

    pub fn request_remove_folder(&mut self, folder_id: &str) -> bool {
        let Some(folder) = self.folders.iter().find(|f| f.id == folder_id) else {
            return false;
        };
        self.pending_remove = Some(RemoveFolderConfirmation::for_folder(
            folder.id.clone(),
            &folder.display_name,
        ));
        true
    }

    pub fn cancel_remove_folder(&mut self) {
        self.pending_remove = None;
    }

    pub fn confirm_remove_folder(&mut self) -> Option<LocalFolderEntry> {
        let target_id = self.pending_remove.take()?.folder_id;
        let idx = self.folders.iter().position(|f| f.id == target_id)?;
        Some(self.folders.remove(idx))
    }

    /// Marks an Android SAF folder as revoked without deleting metadata or playlists (N31).
    pub fn mark_saf_revoked(&mut self, folder_id: &str) -> bool {
        let Some(folder) = self.folders.iter_mut().find(|f| f.id == folder_id) else {
            return false;
        };
        folder.saf_status = SafPermissionStatus::Revoked;
        folder.state = FolderState::PermissionRevoked;
        true
    }

    /// Empty-library prompt showing `"Your library is empty"` + sole CTA `"Add music folder"`.
    pub fn empty_state(&self) -> LibraryEmptyState {
        LibraryEmptyState {
            visible: self.folders.is_empty(),
            title: LIBRARY_EMPTY_TITLE,
            sole_cta_label: LIBRARY_EMPTY_CTA,
        }
    }
}

pub const LIBRARY_EMPTY_TITLE: &str = "Your library is empty";
pub const LIBRARY_EMPTY_CTA: &str = "Add music folder";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LibraryEmptyState {
    pub visible: bool,
    pub title: &'static str,
    pub sole_cta_label: &'static str,
}

/// Discovered sibling `.lrc` sidecar file paired with a local audio file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SidecarLyricMatch {
    pub audio_path: String,
    pub sidecar_lrc_path: String,
    pub exists: bool,
}

/// Derives the sibling `.lrc` sidecar path for a local audio file (e.g. `track.flac` -> `track.lrc`).
pub fn derive_sidecar_lrc_path(audio_path: &str) -> String {
    if audio_path.is_empty() {
        return String::new();
    }
    let last_sep = audio_path.rfind(['/', '\\']);
    let last_dot = audio_path.rfind('.');
    let stem_end = match (last_dot, last_sep) {
        (Some(dot), Some(sep)) if dot > sep + 1 => dot,
        (Some(dot), None) if dot > 0 => dot,
        _ => audio_path.len(),
    };
    format!("{}.lrc", &audio_path[..stem_end])
}

// ---------------------------------------------------------------------------
// 2. Offline Downloads
// ---------------------------------------------------------------------------

/// Maximum UI refresh rate for download progress updates (4 Hz).
pub const DOWNLOAD_UI_MAX_REFRESH_HZ: u8 = 4;
/// Minimum interval between UI download progress refreshes (250 ms).
pub const DOWNLOAD_UI_MIN_REFRESH_INTERVAL_MS: u64 = 1_000 / DOWNLOAD_UI_MAX_REFRESH_HZ as u64;
/// Age threshold for sweeping *unreferenced* orphan `.part` files (24 hours).
pub const ORPHAN_PART_SWEEP_AGE_MS: u64 = 24 * 60 * 60 * 1_000;

/// Two strict storage pools in `bsqlite`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DownloadPool {
    /// Pinned offline downloads: NEVER silently auto-evicted.
    ExplicitlyRetained,
    /// Stream segments, artwork, lyrics: strict LRU eviction.
    EphemeralCache,
}

/// Top-level visual sections on the Downloads screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DownloadSection {
    Active,
    Available,
}

/// Strict lifecycle state machine for an offline download item.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DownloadLifecycle {
    Queued,
    Downloading,
    Paused,
    Interrupted,
    Verifying,
    Available,
    FailedNetwork,
    FailedStorage,
    FailedIntegrity,
    Cancelled,
}

impl DownloadLifecycle {
    pub const fn section(self) -> Option<DownloadSection> {
        match self {
            Self::Queued | Self::Downloading | Self::Paused | Self::Interrupted | Self::Verifying => {
                Some(DownloadSection::Active)
            }
            Self::Available => Some(DownloadSection::Available),
            Self::FailedNetwork | Self::FailedStorage | Self::FailedIntegrity | Self::Cancelled => {
                None
            }
        }
    }

    pub const fn is_terminal_error(self) -> bool {
        matches!(
            self,
            Self::FailedNetwork | Self::FailedStorage | Self::FailedIntegrity | Self::Cancelled
        )
    }

    pub const fn keeps_part_reference(self) -> bool {
        matches!(
            self,
            Self::Downloading | Self::Paused | Self::Interrupted | Self::Verifying
        )
    }

    pub const fn can_transition_to(self, next: Self) -> bool {
        use DownloadLifecycle::*;
        matches!(
            (self, next),
            (Queued, Downloading)
                | (Queued, Cancelled)
                | (Downloading, Paused)
                | (Downloading, Interrupted)
                | (Downloading, Verifying)
                | (Downloading, FailedNetwork)
                | (Downloading, FailedStorage)
                | (Downloading, Cancelled)
                | (Paused, Queued)
                | (Paused, Downloading)
                | (Paused, Cancelled)
                | (Interrupted, Queued)
                | (Interrupted, Downloading)
                | (Interrupted, Cancelled)
                | (Verifying, Available)
                | (Verifying, FailedIntegrity)
                | (Verifying, FailedStorage)
                | (Verifying, Cancelled)
        )
    }
}

/// Storage capacity error surfaced when `ExplicitlyRetained` cannot fit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StorageError {
    QuotaExceeded { needed_bytes: u64, available_bytes: u64 },
}

/// A `.part` file candidate considered by the startup orphan sweep.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PartFileEntry {
    pub path_key: String,
    pub track_id: String,
    pub bytes: u64,
    pub age_ms: u64,
    pub referenced_in_db: bool,
}

/// Safe `.part` orphan-sweep rule:
/// referenced `.part` files (paused/interrupted/active) survive the 24h sweep indefinitely.
pub const fn should_sweep_part_file(entry: &PartFileEntry) -> bool {
    !entry.referenced_in_db && entry.age_ms >= ORPHAN_PART_SWEEP_AGE_MS
}

/// One download record in the Downloads view model.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DownloadItem {
    pub track_id: String,
    pub title: String,
    pub pool: DownloadPool,
    pub state: DownloadLifecycle,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub last_access_seq: u64,
}

impl DownloadItem {
    pub fn transition_to(&mut self, next: DownloadLifecycle) -> bool {
        if self.state.can_transition_to(next) {
            self.state = next;
            true
        } else {
            false
        }
    }
}

/// Pure view model for the Offline Downloads screen and pool accounting.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DownloadManagerModel {
    pub max_cache_bytes: u64,
    pub max_retained_bytes: u64,
    pub items: Vec<DownloadItem>,
    pub last_ui_refresh_ms: Option<u64>,
}

impl DownloadManagerModel {
    pub fn new(max_cache_bytes: u64, max_retained_bytes: u64) -> Self {
        Self {
            max_cache_bytes,
            max_retained_bytes,
            items: Vec::new(),
            last_ui_refresh_ms: None,
        }
    }

    pub fn used_bytes(&self, pool: DownloadPool) -> u64 {
        self.items
            .iter()
            .filter(|item| item.pool == pool && !item.state.is_terminal_error())
            .map(|item| item.total_bytes.max(item.downloaded_bytes))
            .sum()
    }

    /// Checks whether a new retained download fits; never evicts `ExplicitlyRetained`.
    pub fn reserve_retained(&self, needed_bytes: u64) -> Result<(), StorageError> {
        let used = self.used_bytes(DownloadPool::ExplicitlyRetained);
        let available_bytes = self.max_retained_bytes.saturating_sub(used);
        if needed_bytes > available_bytes {
            Err(StorageError::QuotaExceeded {
                needed_bytes,
                available_bytes,
            })
        } else {
            Ok(())
        }
    }

    /// Evicts oldest `EphemeralCache` items only until `used <= max_cache_bytes`.
    /// `ExplicitlyRetained` items are strictly immune to eviction.
    pub fn evict_ephemeral_lru(&mut self) -> Vec<String> {
        let mut evicted = Vec::new();
        while self.used_bytes(DownloadPool::EphemeralCache) > self.max_cache_bytes {
            let candidate = self
                .items
                .iter()
                .enumerate()
                .filter(|(_, item)| {
                    item.pool == DownloadPool::EphemeralCache && !item.state.is_terminal_error()
                })
                .min_by_key(|(_, item)| item.last_access_seq)
                .map(|(idx, _)| idx);
            let Some(idx) = candidate else {
                break;
            };
            evicted.push(self.items.remove(idx).track_id);
        }
        evicted
    }

    pub fn items_in_section(&self, section: DownloadSection) -> Vec<&DownloadItem> {
        self.items
            .iter()
            .filter(|item| item.state.section() == Some(section))
            .collect()
    }

    /// Enforces the 4 Hz max UI refresh rate for progress rendering.
    pub fn try_mark_ui_refresh(&mut self, now_ms: u64) -> bool {
        match self.last_ui_refresh_ms {
            None => {
                self.last_ui_refresh_ms = Some(now_ms);
                true
            }
            Some(prev) if now_ms.saturating_sub(prev) >= DOWNLOAD_UI_MIN_REFRESH_INTERVAL_MS => {
                self.last_ui_refresh_ms = Some(now_ms);
                true
            }
            Some(_) => false,
        }
    }
}

// ---------------------------------------------------------------------------
// 3. Settings, Brand Accounts & Rex-style Smooth Auto-Update
// ---------------------------------------------------------------------------

/// The 7 locked Settings sections (no generic integrations section).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SettingsSection {
    #[default]
    Appearance,
    Playback,
    LibraryAndStorage,
    Account,
    Privacy,
    Accessibility,
    AboutAndUpdates,
}

impl SettingsSection {
    pub const ALL: [Self; 7] = [
        Self::Appearance,
        Self::Playback,
        Self::LibraryAndStorage,
        Self::Account,
        Self::Privacy,
        Self::Accessibility,
        Self::AboutAndUpdates,
    ];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Appearance => "Appearance",
            Self::Playback => "Playback",
            Self::LibraryAndStorage => "Library & Storage",
            Self::Account => "Account",
            Self::Privacy => "Privacy",
            Self::Accessibility => "Accessibility",
            Self::AboutAndUpdates => "About & Updates",
        }
    }
}

/// Isolation badge mode for account-sensitive vs anonymous requests.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AuthIsolationMode {
    #[default]
    SignedIn,
    AnonymousOnly,
}

pub const ANONYMOUS_ONLY_BADGE_LABEL: &str = "Anonymous only";

impl AuthIsolationMode {
    pub const fn lock_badge(self) -> Option<&'static str> {
        match self {
            Self::SignedIn => None,
            Self::AnonymousOnly => Some(ANONYMOUS_ONLY_BADGE_LABEL),
        }
    }
}

/// Brand Account selector tuple `(auth_user, page_id)`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BrandAccountId {
    pub auth_user: u32,
    pub page_id: String,
}

/// Tracks active and pending Brand Account switches with rollback-on-failure.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BrandAccountSwitchState {
    pub active: BrandAccountId,
    pub pending: Option<BrandAccountId>,
    pub last_error: Option<String>,
}

impl BrandAccountSwitchState {
    pub fn new(active: BrandAccountId) -> Self {
        Self {
            active,
            pending: None,
            last_error: None,
        }
    }

    pub fn begin_switch(&mut self, target: BrandAccountId) {
        self.pending = Some(target);
        self.last_error = None;
    }

    pub fn commit_switch(&mut self) -> bool {
        let Some(target) = self.pending.take() else {
            return false;
        };
        self.active = target;
        self.last_error = None;
        true
    }

    pub fn rollback_switch(&mut self, reason: impl Into<String>) {
        self.pending = None;
        self.last_error = Some(reason.into());
    }
}

/// Release channel for Rex-style smooth auto-update.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum UpdateChannel {
    #[default]
    Stable,
    Nightly,
}

/// Update delivery policy. Switching to `ManualOnly` preserves `UpdateChannel`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum UpdatePolicy {
    #[default]
    Auto,
    ManualOnly,
}

/// Orthogonal auto-update preferences.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct UpdateSettings {
    pub channel: UpdateChannel,
    pub policy: UpdatePolicy,
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self {
            channel: UpdateChannel::Stable,
            policy: UpdatePolicy::Auto,
        }
    }
}

impl UpdateSettings {
    pub fn set_policy(&mut self, policy: UpdatePolicy) {
        // Channel is explicitly preserved when toggling policy.
        self.policy = policy;
    }

    pub const fn scheduled_requests_allowed(self) -> bool {
        matches!(self.policy, UpdatePolicy::Auto)
    }
}

/// Complete state machine for Rex-style smooth auto-update.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum UpdateLifecycle {
    #[default]
    Idle,
    Checking,
    Downloading,
    Verifying,
    Staged,
    RestartRequested,
    Checkpointing,
    Activating,
    HealthCheck,
    Committed,
    RolledBack,
}

impl UpdateLifecycle {
    /// Updates never force a mid-song restart.
    pub const fn forces_mid_song_restart(self) -> bool {
        false
    }

    pub const fn shows_restart_pill(self) -> bool {
        matches!(self, Self::Staged)
    }
}

pub const RESTART_TO_UPDATE_LABEL: &str = "Restart to update";
pub const UPDATE_PILL_WIDTH_DP: u16 = 160;
pub const UPDATE_PILL_HEIGHT_DP: u16 = 32;

/// Subtle optional pill model in a reserved 160x32dp chrome slot (zero CLS).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdatePillModel {
    pub width_dp: u16,
    pub height_dp: u16,
    pub slot_reserved: bool,
    pub zero_cls: bool,
    pub visible: bool,
    pub label: &'static str,
    pub target_version: Option<String>,
    pub rollback_notice: Option<String>,
}

impl UpdatePillModel {
    pub fn from_state(
        lifecycle: UpdateLifecycle,
        target_version: Option<String>,
        recovered_version: Option<&str>,
    ) -> Self {
        let rollback_notice = if lifecycle == UpdateLifecycle::RolledBack {
            recovered_version.map(format_rollback_notice)
        } else {
            None
        };
        Self {
            width_dp: UPDATE_PILL_WIDTH_DP,
            height_dp: UPDATE_PILL_HEIGHT_DP,
            slot_reserved: true,
            zero_cls: true,
            visible: lifecycle.shows_restart_pill(),
            label: RESTART_TO_UPDATE_LABEL,
            target_version,
            rollback_notice,
        }
    }
}

pub fn format_rollback_notice(recovered_version: &str) -> String {
    format!(
        "Preet returned to version {recovered_version} because the update couldn't start. Your library and queue are intact."
    )
}

/// Per-device audio boost opt-in policy (default off -> 100% unity ceiling).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeviceBoostOptIn {
    pub device_id: String,
    pub device_name: String,
    pub boost_enabled: bool,
    pub max_gain_pct: u16,
}

impl DeviceBoostOptIn {
    pub fn new(device_id: impl Into<String>, device_name: impl Into<String>, boost_enabled: bool) -> Self {
        Self {
            device_id: device_id.into(),
            device_name: device_name.into(),
            boost_enabled,
            max_gain_pct: if boost_enabled { 200 } else { 100 },
        }
    }
}

/// Pure view model for the Settings & Brand Accounts screen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SettingsViewModel {
    pub active_section: SettingsSection,
    pub auth_isolation: AuthIsolationMode,
    pub account_switch: BrandAccountSwitchState,
    pub cookie_draft: String,
    pub update_settings: UpdateSettings,
    pub update_lifecycle: UpdateLifecycle,
    pub device_boost_opt_ins: Vec<DeviceBoostOptIn>,
}

impl SettingsViewModel {
    pub fn new(active_account: BrandAccountId) -> Self {
        Self {
            active_section: SettingsSection::Appearance,
            auth_isolation: AuthIsolationMode::SignedIn,
            account_switch: BrandAccountSwitchState::new(active_account),
            cookie_draft: String::new(),
            update_settings: UpdateSettings::default(),
            update_lifecycle: UpdateLifecycle::Idle,
            device_boost_opt_ins: Vec::new(),
        }
    }

    pub fn select_section(&mut self, section: SettingsSection) {
        self.active_section = section;
    }

    /// Clears the in-memory cookie draft buffer immediately.
    pub fn clear_cookie_draft(&mut self) {
        self.cookie_draft.clear();
        self.cookie_draft.shrink_to_fit();
    }

    /// Sets or updates per-device boost opt-in (default off/100%, opted-in up to 200%).
    pub fn set_device_boost_opt_in(
        &mut self,
        device_id: impl Into<String>,
        device_name: impl Into<String>,
        boost_enabled: bool,
    ) {
        let id = device_id.into();
        let name = device_name.into();
        if let Some(existing) = self.device_boost_opt_ins.iter_mut().find(|d| d.device_id == id) {
            existing.device_name = name;
            existing.boost_enabled = boost_enabled;
            existing.max_gain_pct = if boost_enabled { 200 } else { 100 };
        } else {
            self.device_boost_opt_ins
                .push(DeviceBoostOptIn::new(id, name, boost_enabled));
        }
    }

    /// Returns the effective max gain % for a device (100% unless explicitly opted in).
    pub fn effective_device_max_gain_pct(&self, device_id: &str) -> u16 {
        self.device_boost_opt_ins
            .iter()
            .find(|d| d.device_id == device_id)
            .map(|d| d.max_gain_pct)
            .unwrap_or(100)
    }

    pub fn update_pill(
        &self,
        target_version: Option<String>,
        recovered_version: Option<&str>,
    ) -> UpdatePillModel {
        UpdatePillModel::from_state(self.update_lifecycle, target_version, recovered_version)
    }
}

// ---------------------------------------------------------------------------
// 4. Queue Drawer
// ---------------------------------------------------------------------------

/// Desktop queue drawer minimum width (dp).
pub const QUEUE_DRAWER_DESKTOP_MIN_DP: u16 = 380;
/// Desktop queue drawer maximum width (dp).
pub const QUEUE_DRAWER_DESKTOP_MAX_DP: u16 = 420;
/// Mobile queue bottom sheet height (% of viewport height).
pub const QUEUE_DRAWER_MOBILE_HEIGHT_PCT: u8 = 88;

/// A queue entry with a unique `instance_id` so duplicate `track_id`s stay distinct.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QueueItem {
    pub instance_id: u64,
    pub track_id: String,
    pub title: String,
    pub artist: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RemovedQueueEntry {
    original_index: usize,
    item: QueueItem,
}

/// Pure view model for the Queue Drawer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct QueueDrawerModel {
    next_instance_id: u64,
    pub current: Option<QueueItem>,
    pub upcoming: Vec<QueueItem>,
    last_removed: Option<RemovedQueueEntry>,
}

impl QueueDrawerModel {
    pub fn new() -> Self {
        Self {
            next_instance_id: 1,
            current: None,
            upcoming: Vec::new(),
            last_removed: None,
        }
    }

    fn alloc_instance_id(&mut self) -> u64 {
        let id = self.next_instance_id;
        self.next_instance_id += 1;
        id
    }

    pub fn set_current(
        &mut self,
        track_id: impl Into<String>,
        title: impl Into<String>,
        artist: impl Into<String>,
    ) -> u64 {
        let instance_id = self.alloc_instance_id();
        self.current = Some(QueueItem {
            instance_id,
            track_id: track_id.into(),
            title: title.into(),
            artist: artist.into(),
        });
        instance_id
    }

    pub fn push_upcoming(
        &mut self,
        track_id: impl Into<String>,
        title: impl Into<String>,
        artist: impl Into<String>,
    ) -> u64 {
        let instance_id = self.alloc_instance_id();
        self.upcoming.push(QueueItem {
            instance_id,
            track_id: track_id.into(),
            title: title.into(),
            artist: artist.into(),
        });
        instance_id
    }

    /// Inserts a track immediately after the pinned current track.
    pub fn play_next(
        &mut self,
        track_id: impl Into<String>,
        title: impl Into<String>,
        artist: impl Into<String>,
    ) -> u64 {
        let instance_id = self.alloc_instance_id();
        self.upcoming.insert(
            0,
            QueueItem {
                instance_id,
                track_id: track_id.into(),
                title: title.into(),
                artist: artist.into(),
            },
        );
        instance_id
    }

    /// Drag-and-drop reorder by unique `instance_id` (safe for duplicate `track_id`s).
    pub fn reorder_upcoming(&mut self, instance_id: u64, target_index: usize) -> bool {
        let Some(from_idx) = self
            .upcoming
            .iter()
            .position(|item| item.instance_id == instance_id)
        else {
            return false;
        };
        let clamped_target = target_index.min(self.upcoming.len().saturating_sub(1));
        if from_idx == clamped_target {
            return true;
        }
        let item = self.upcoming.remove(from_idx);
        self.upcoming.insert(clamped_target, item);
        true
    }

    /// Keyboard MoveUp action.
    pub fn move_up(&mut self, instance_id: u64) -> bool {
        let Some(idx) = self
            .upcoming
            .iter()
            .position(|item| item.instance_id == instance_id)
        else {
            return false;
        };
        if idx == 0 {
            return false;
        }
        self.upcoming.swap(idx, idx - 1);
        true
    }

    /// Keyboard MoveDown action.
    pub fn move_down(&mut self, instance_id: u64) -> bool {
        let Some(idx) = self
            .upcoming
            .iter()
            .position(|item| item.instance_id == instance_id)
        else {
            return false;
        };
        if idx + 1 >= self.upcoming.len() {
            return false;
        }
        self.upcoming.swap(idx, idx + 1);
        true
    }

    /// Removes a single upcoming item by `instance_id` and records Undo state.
    pub fn remove(&mut self, instance_id: u64) -> Option<QueueItem> {
        let idx = self
            .upcoming
            .iter()
            .position(|item| item.instance_id == instance_id)?;
        let item = self.upcoming.remove(idx);
        self.last_removed = Some(RemovedQueueEntry {
            original_index: idx,
            item: item.clone(),
        });
        Some(item)
    }

    /// Restores the most recently removed single upcoming item.
    pub fn undo_remove(&mut self) -> Option<QueueItem> {
        let entry = self.last_removed.take()?;
        let insert_at = entry.original_index.min(self.upcoming.len());
        self.upcoming.insert(insert_at, entry.item.clone());
        Some(entry.item)
    }

    /// Clears all upcoming tracks while keeping the pinned current track intact.
    pub fn clear_upcoming(&mut self) {
        self.upcoming.clear();
        self.last_removed = None;
    }
}

// ---------------------------------------------------------------------------
// 5. Home / Explore & Search Screen View Models
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HomeShelfViewModel {
    pub id: String,
    pub title: String,
    pub item_count: usize,
    pub show_all_route: String,
    pub tile_blur_dp: u32,
}

impl HomeShelfViewModel {
    pub fn new(
        id: impl Into<String>,
        title: impl Into<String>,
        item_count: usize,
        show_all_route: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            title: title.into(),
            item_count,
            show_all_route: show_all_route.into(),
            tile_blur_dp: 0,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct HomeExploreViewModel {
    pub shelves: Vec<HomeShelfViewModel>,
    pub scroll_offset_dp: u32,
    pub partial_failure_notice: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SearchLoadState {
    #[default]
    Empty,
    Loading,
    Loaded,
    Error,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SearchScreenViewModel {
    pub query: String,
    pub focused: bool,
    pub ime_composing: bool,
    pub active_rev: u64,
    pub load_state: SearchLoadState,
    pub result_count: usize,
    pub error_message: Option<String>,
}

impl SearchScreenViewModel {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn focus(&mut self) {
        self.focused = true;
    }

    pub fn clear(&mut self) {
        self.query.clear();
        self.ime_composing = false;
        self.active_rev = self.active_rev.saturating_add(1);
        self.load_state = SearchLoadState::Empty;
        self.result_count = 0;
        self.error_message = None;
    }

    pub fn begin_query(&mut self, query: impl Into<String>) -> u64 {
        let q = query.into();
        if q.trim().is_empty() {
            self.clear();
            return self.active_rev;
        }
        self.query = q;
        self.focused = true;
        self.active_rev = self.active_rev.saturating_add(1);
        self.load_state = SearchLoadState::Loading;
        self.result_count = 0;
        self.error_message = None;
        self.active_rev
    }

    /// Applies an async search result only if `rev == self.active_rev`.
    pub fn apply_response(
        &mut self,
        rev: u64,
        result_count: usize,
        error: Option<String>,
    ) -> bool {
        if rev != self.active_rev {
            return false;
        }
        if let Some(msg) = error {
            self.load_state = SearchLoadState::Error;
            self.result_count = 0;
            self.error_message = Some(msg);
        } else {
            self.load_state = if result_count == 0 {
                SearchLoadState::Empty
            } else {
                SearchLoadState::Loaded
            };
            self.result_count = result_count;
            self.error_message = None;
        }
        true
    }
}

// ---------------------------------------------------------------------------
// 6. OPML & NewPipe Import Preview (N33 immutable plan + dedupe)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImportSourceKind {
    Opml,
    NewPipe,
}

impl ImportSourceKind {
    pub const fn tag(self) -> &'static str {
        match self {
            Self::Opml => "opml",
            Self::NewPipe => "newpipe",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportEntryModel {
    pub title: String,
    pub feed_url: String,
    pub external_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportPlanViewModel {
    pub import_plan_id: String,
    pub plan_hash: String,
    pub source_kind: ImportSourceKind,
    pub entries: Vec<ImportEntryModel>,
    pub duplicate_in_file_count: usize,
    pub already_present_count: usize,
    pub tile_blur_dp: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportCommitResult {
    pub import_plan_id: String,
    pub inserted: Vec<ImportEntryModel>,
    pub skipped_existing: usize,
}

pub fn normalize_import_external_id(url: &str) -> String {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Some(pos) = trimmed.find("channel_id=") {
        let rest = &trimmed[pos + "channel_id=".len()..];
        let id = rest
            .split(['/', '?', '#', '&', ' ', '\t', '\r', '\n'])
            .next()
            .unwrap_or("");
        if !id.is_empty() {
            return format!("yt:channel:{id}");
        }
    }
    if let Some(pos) = trimmed.find("/channel/") {
        let rest = &trimmed[pos + "/channel/".len()..];
        let id = rest
            .split(['/', '?', '#', '&', ' ', '\t', '\r', '\n'])
            .next()
            .unwrap_or("");
        if !id.is_empty() {
            return format!("yt:channel:{id}");
        }
    }
    trimmed.to_string()
}

pub fn canonical_import_key(kind: ImportSourceKind, external_id: &str) -> String {
    if external_id.is_empty() {
        return String::new();
    }
    format!("{}:{external_id}", kind.tag())
}

fn fnv1a_64_update(mut h: u64, s: &str) -> u64 {
    for b in s.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(1_099_511_628_211);
    }
    h
}

fn compute_import_plan_hash(kind: ImportSourceKind, entries: &[ImportEntryModel]) -> String {
    let mut h1: u64 = 14_695_981_039_346_656_037;
    let mut h2: u64 = 1_099_511_628_211 ^ 14_695_981_039_346_656_037;
    h1 = fnv1a_64_update(h1, kind.tag());
    h1 = fnv1a_64_update(h1, &format!("|{}|", entries.len()));
    h2 = fnv1a_64_update(h2, &format!("{}:{}:", entries.len(), kind.tag()));
    for e in entries {
        h1 = fnv1a_64_update(h1, &e.title);
        h1 = fnv1a_64_update(h1, "\u{001f}");
        h1 = fnv1a_64_update(h1, &e.external_id);
        h1 = fnv1a_64_update(h1, "\u{001f}");
        h1 = fnv1a_64_update(h1, &e.feed_url);
        h1 = fnv1a_64_update(h1, "\n");
        h2 = fnv1a_64_update(h2, &e.external_id);
        h2 = fnv1a_64_update(h2, "|");
        h2 = fnv1a_64_update(h2, &e.title);
        h2 = fnv1a_64_update(h2, "\n");
    }
    format!("{h1:016x}{h2:016x}")
}

fn extract_xml_attr(tag: &str, attr: &str) -> Option<String> {
    let needle = format!("{attr}=\"");
    let start = tag.find(&needle)? + needle.len();
    let rest = &tag[start..];
    let end = rest.find('"')?;
    Some(rest[..end].trim().to_string())
}

fn finalize_import_plan(
    kind: ImportSourceKind,
    raw: Vec<(String, String)>,
    existing_keys: &[String],
) -> ImportPlanViewModel {
    let mut seen = std::collections::HashSet::new();
    let mut entries = Vec::new();
    let mut duplicate_in_file_count = 0usize;
    for (title, url) in raw {
        let ext_id = normalize_import_external_id(&url);
        if ext_id.is_empty() {
            continue;
        }
        if !seen.insert(ext_id.clone()) {
            duplicate_in_file_count += 1;
            continue;
        }
        entries.push(ImportEntryModel {
            title: if title.trim().is_empty() {
                url.trim().to_string()
            } else {
                title.trim().to_string()
            },
            feed_url: url.trim().to_string(),
            external_id: ext_id,
        });
    }
    let existing: std::collections::HashSet<&str> =
        existing_keys.iter().map(|s| s.trim()).collect();
    let already_present_count = entries
        .iter()
        .filter(|e| existing.contains(canonical_import_key(kind, &e.external_id).as_str()))
        .count();
    let plan_hash = compute_import_plan_hash(kind, &entries);
    let import_plan_id = format!("plan-{}-{}", kind.tag(), &plan_hash[..16]);
    ImportPlanViewModel {
        import_plan_id,
        plan_hash,
        source_kind: kind,
        entries,
        duplicate_in_file_count,
        already_present_count,
        tile_blur_dp: 0,
    }
}

pub fn build_opml_import_plan(
    xml: &str,
    existing_keys: &[String],
) -> Result<ImportPlanViewModel, &'static str> {
    let trimmed = xml.trim();
    if !trimmed.contains("<opml") || !trimmed.contains("</opml>") {
        return Err("missing OPML root element");
    }
    let mut raw = Vec::new();
    let mut rest = trimmed;
    while let Some(idx) = rest.find("<outline") {
        let after = &rest[idx..];
        let Some(end) = after.find('>') else {
            return Err("unterminated outline tag");
        };
        let tag = &after[..=end];
        if let Some(url) = extract_xml_attr(tag, "xmlUrl") {
            let title = extract_xml_attr(tag, "title")
                .or_else(|| extract_xml_attr(tag, "text"))
                .unwrap_or_else(|| url.clone());
            raw.push((title, url));
        }
        rest = &after[end + 1..];
    }
    Ok(finalize_import_plan(ImportSourceKind::Opml, raw, existing_keys))
}

pub fn build_newpipe_import_plan(
    json: &str,
    existing_keys: &[String],
) -> Result<ImportPlanViewModel, &'static str> {
    let trimmed = json.trim();
    if !trimmed.starts_with('{') || !trimmed.contains("\"subscriptions\"") {
        return Err("invalid NewPipe JSON");
    }
    let mut raw = Vec::new();
    let mut rest = trimmed;
    while let Some(url_pos) = rest.find("\"url\"") {
        let after_url = &rest[url_pos + 5..];
        let Some(colon) = after_url.find(':') else {
            return Err("malformed url field");
        };
        let val_part = after_url[colon + 1..].trim_start();
        if !val_part.starts_with('"') {
            return Err("url must be string");
        }
        let val_inner = &val_part[1..];
        let Some(val_end) = val_inner.find('"') else {
            return Err("unterminated url string");
        };
        let url = val_inner[..val_end].to_string();
        // Look backward in the current object slice for "name" if present.
        let obj_start = rest[..url_pos].rfind('{').unwrap_or(0);
        let obj_prefix = &rest[obj_start..url_pos];
        let name = obj_prefix
            .find("\"name\"")
            .and_then(|np| {
                let s = obj_prefix[np + 6..].find(':').map(|c| obj_prefix[np + 6 + c + 1..].trim_start())?;
                let inner = s.strip_prefix('"')?;
                let end = inner.find('"')?;
                Some(inner[..end].to_string())
            })
            .unwrap_or_else(|| url.clone());
        raw.push((name, url));
        rest = &val_inner[val_end + 1..];
    }
    Ok(finalize_import_plan(
        ImportSourceKind::NewPipe,
        raw,
        existing_keys,
    ))
}

impl ImportPlanViewModel {
    /// N33 atomic commit check: verifies immutable `import_plan_id` + `plan_hash`
    /// and deduplicates on `(source_kind, external_id)` against `existing_keys`.
    pub fn commit(
        &self,
        expected_plan_id: &str,
        expected_plan_hash: &str,
        existing_keys: &[String],
    ) -> Result<ImportCommitResult, &'static str> {
        if expected_plan_id.is_empty() || self.import_plan_id != expected_plan_id {
            return Err("import_plan_id mismatch");
        }
        if expected_plan_hash.is_empty() || self.plan_hash != expected_plan_hash {
            return Err("plan_hash mismatch");
        }
        let recomputed = compute_import_plan_hash(self.source_kind, &self.entries);
        if recomputed != self.plan_hash {
            return Err("import plan mutated after preview");
        }
        let mut seen: std::collections::HashSet<String> = existing_keys
            .iter()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .collect();
        let mut inserted = Vec::new();
        let mut skipped_existing = 0usize;
        for entry in &self.entries {
            let key = canonical_import_key(self.source_kind, &entry.external_id);
            if !seen.insert(key) {
                skipped_existing += 1;
                continue;
            }
            inserted.push(entry.clone());
        }
        Ok(ImportCommitResult {
            import_plan_id: self.import_plan_id.clone(),
            inserted,
            skipped_existing,
        })
    }
}

// ---------------------------------------------------------------------------
// Focused unit tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semantic_tokens_contain_no_raw_hex() {
        let tokens = [
            TOKEN_SURFACE,
            TOKEN_SURFACE_ELEVATED,
            TOKEN_FOREGROUND,
            TOKEN_FOREGROUND_MUTED,
            TOKEN_ACCENT,
            TOKEN_BORDER_SUBTLE,
            TOKEN_STATUS_WARNING,
            TOKEN_STATUS_ERROR,
            TOKEN_STATUS_OK,
        ];
        for token in tokens {
            assert!(!token.is_empty());
            assert!(!token.contains('#'));
        }
    }

    #[test]
    fn library_tabs_folders_remove_copy_and_saf_revocation() {
        assert_eq!(LibraryTab::ALL.len(), 4);
        assert_eq!(LibraryTab::Albums.label(), "Albums");
        assert_eq!(LibraryTab::Artists.label(), "Artists");
        assert_eq!(LibraryTab::Tracks.label(), "Tracks");
        assert_eq!(LibraryTab::Folders.label(), "Folders");

        for state in [
            FolderState::Scanning,
            FolderState::Ready,
            FolderState::PermissionRevoked,
            FolderState::Moved,
            FolderState::Unavailable,
            FolderState::ScanCancelled,
        ] {
            assert!(!state.label().is_empty());
            assert_eq!(state.is_healthy(), state == FolderState::Ready);
        }
        assert_eq!(
            SafPermissionStatus::NeedsRegrant,
            SafPermissionStatus::NeedsRegrant
        );

        let mut vm = LibraryViewModel::new();
        vm.select_tab(LibraryTab::Folders);
        assert_eq!(vm.active_tab, LibraryTab::Folders);

        vm.add_folder(LocalFolderEntry {
            id: "f1".into(),
            display_name: "Flac Archive".into(),
            location: "content://com.android.externalstorage/tree/primary%3AMusic".into(),
            state: FolderState::Ready,
            track_count: 142,
            saf_status: SafPermissionStatus::Persisted,
            last_scan_epoch_ms: 1_700_000_000_000,
        });

        assert!(vm.mark_saf_revoked("f1"));
        assert_eq!(vm.folders[0].state, FolderState::PermissionRevoked);
        assert_eq!(vm.folders[0].saf_status, SafPermissionStatus::Revoked);
        assert_eq!(vm.folders[0].track_count, 142);

        assert!(vm.request_remove_folder("f1"));
        vm.cancel_remove_folder();
        assert!(vm.pending_remove.is_none());

        assert!(vm.request_remove_folder("f1"));
        let confirm = vm.pending_remove.as_ref().expect("confirmation present");
        assert!(confirm.message.contains("device files remain"));
        let removed = vm.confirm_remove_folder().expect("folder removed");
        assert_eq!(removed.id, "f1");
        assert!(vm.folders.is_empty());
    }

    #[test]
    fn downloads_pools_lifecycle_quota_and_part_sweep() {
        let mut mgr = DownloadManagerModel::new(100, 200);
        mgr.items.push(DownloadItem {
            track_id: "retained-1".into(),
            title: "Pinned Song".into(),
            pool: DownloadPool::ExplicitlyRetained,
            state: DownloadLifecycle::Available,
            downloaded_bytes: 150,
            total_bytes: 150,
            last_access_seq: 1,
        });
        mgr.items.push(DownloadItem {
            track_id: "cache-old".into(),
            title: "Old Segment".into(),
            pool: DownloadPool::EphemeralCache,
            state: DownloadLifecycle::Available,
            downloaded_bytes: 80,
            total_bytes: 80,
            last_access_seq: 2,
        });
        mgr.items.push(DownloadItem {
            track_id: "cache-new".into(),
            title: "New Segment".into(),
            pool: DownloadPool::EphemeralCache,
            state: DownloadLifecycle::Available,
            downloaded_bytes: 60,
            total_bytes: 60,
            last_access_seq: 3,
        });

        assert_eq!(mgr.items_in_section(DownloadSection::Available).len(), 3);
        assert!(mgr.items_in_section(DownloadSection::Active).is_empty());

        // Quota check on retained pool fails instead of evicting pinned items.
        assert_eq!(
            mgr.reserve_retained(60),
            Err(StorageError::QuotaExceeded {
                needed_bytes: 60,
                available_bytes: 50,
            })
        );

        // LRU eviction removes only oldest EphemeralCache item.
        let evicted = mgr.evict_ephemeral_lru();
        assert_eq!(evicted, vec!["cache-old"]);
        assert!(mgr.items.iter().any(|i| i.track_id == "retained-1"));

        // Safe .part sweep: referenced paused/interrupted survives >24h indefinitely.
        let referenced_old = PartFileEntry {
            path_key: "t1.part".into(),
            track_id: "t1".into(),
            bytes: 4096,
            age_ms: ORPHAN_PART_SWEEP_AGE_MS * 10,
            referenced_in_db: true,
        };
        let unreferenced_old = PartFileEntry {
            path_key: "t2.part".into(),
            track_id: "t2".into(),
            bytes: 1024,
            age_ms: ORPHAN_PART_SWEEP_AGE_MS,
            referenced_in_db: false,
        };
        assert!(!should_sweep_part_file(&referenced_old));
        assert!(should_sweep_part_file(&unreferenced_old));

        // 4 Hz UI refresh cap.
        assert!(mgr.try_mark_ui_refresh(1_000));
        assert!(!mgr.try_mark_ui_refresh(1_100));
        assert!(mgr.try_mark_ui_refresh(1_250));

        // Lifecycle transitions & terminal errors.
        assert_eq!(
            DownloadLifecycle::Interrupted.section(),
            Some(DownloadSection::Active)
        );
        for terminal in [
            DownloadLifecycle::FailedNetwork,
            DownloadLifecycle::FailedStorage,
            DownloadLifecycle::FailedIntegrity,
            DownloadLifecycle::Cancelled,
        ] {
            assert!(terminal.is_terminal_error());
            assert_eq!(terminal.section(), None);
        }

        let mut active = DownloadItem {
            track_id: "dl".into(),
            title: "Song".into(),
            pool: DownloadPool::ExplicitlyRetained,
            state: DownloadLifecycle::Queued,
            downloaded_bytes: 0,
            total_bytes: 100,
            last_access_seq: 4,
        };
        assert!(active.transition_to(DownloadLifecycle::Downloading));
        assert!(active.transition_to(DownloadLifecycle::Paused));
        assert!(active.state.keeps_part_reference());
        assert!(active.transition_to(DownloadLifecycle::Downloading));
        assert!(active.transition_to(DownloadLifecycle::Verifying));
        assert!(active.transition_to(DownloadLifecycle::Available));
        assert!(!active.transition_to(DownloadLifecycle::Downloading));
    }

    #[test]
    fn settings_sections_brand_accounts_cookie_clear_and_smooth_updates() {
        assert_eq!(SettingsSection::ALL.len(), 7);
        for section in SettingsSection::ALL {
            assert!(!section.label().is_empty());
        }

        let mut settings = SettingsViewModel::new(BrandAccountId {
            auth_user: 0,
            page_id: "primary".into(),
        });
        settings.select_section(SettingsSection::AboutAndUpdates);
        assert_eq!(settings.active_section, SettingsSection::AboutAndUpdates);
        assert_eq!(settings.update_settings.channel, UpdateChannel::Stable);
        assert_eq!(settings.update_settings.policy, UpdatePolicy::Auto);

        // Switching to ManualOnly preserves channel and disables scheduled requests.
        settings.update_settings.channel = UpdateChannel::Nightly;
        settings.update_settings.set_policy(UpdatePolicy::ManualOnly);
        assert_eq!(settings.update_settings.channel, UpdateChannel::Nightly);
        assert!(!settings.update_settings.scheduled_requests_allowed());

        // Brand account switch rollback-on-failure keeps original active account.
        settings.account_switch.begin_switch(BrandAccountId {
            auth_user: 1,
            page_id: "brand-page".into(),
        });
        settings.account_switch.rollback_switch("network timeout");
        assert_eq!(settings.account_switch.active.auth_user, 0);
        assert_eq!(settings.account_switch.active.page_id, "primary");
        assert!(settings.account_switch.pending.is_none());

        // Brand account switch commit succeeds.
        settings.account_switch.begin_switch(BrandAccountId {
            auth_user: 2,
            page_id: "brand-page-2".into(),
        });
        assert!(settings.account_switch.commit_switch());
        assert_eq!(settings.account_switch.active.auth_user, 2);
        assert_eq!(settings.account_switch.active.page_id, "brand-page-2");

        // Cookie draft clear helper empties draft.
        settings.cookie_draft = "SAPISID=redacted".into();
        settings.clear_cookie_draft();
        assert!(settings.cookie_draft.is_empty());

        // AnonymousOnly lock badge.
        assert_eq!(
            AuthIsolationMode::AnonymousOnly.lock_badge(),
            Some(ANONYMOUS_ONLY_BADGE_LABEL)
        );

        // All update lifecycle states never force mid-song restarts.
        for state in [
            UpdateLifecycle::Idle,
            UpdateLifecycle::Checking,
            UpdateLifecycle::Downloading,
            UpdateLifecycle::Verifying,
            UpdateLifecycle::Staged,
            UpdateLifecycle::RestartRequested,
            UpdateLifecycle::Checkpointing,
            UpdateLifecycle::Activating,
            UpdateLifecycle::HealthCheck,
            UpdateLifecycle::Committed,
            UpdateLifecycle::RolledBack,
        ] {
            assert!(!state.forces_mid_song_restart());
            assert_eq!(state.shows_restart_pill(), state == UpdateLifecycle::Staged);
        }

        // Update pill and rollback notice.
        settings.update_lifecycle = UpdateLifecycle::Staged;
        let pill = settings.update_pill(Some("0.2.0".into()), None);
        assert!(pill.visible);
        assert_eq!(pill.label, "Restart to update");

        settings.update_lifecycle = UpdateLifecycle::RolledBack;
        let rolled_back = settings.update_pill(None, Some("0.1.9"));
        assert!(!rolled_back.visible);
        assert_eq!(
            rolled_back.rollback_notice.as_deref(),
            Some("Preet returned to version 0.1.9 because the update couldn't start. Your library and queue are intact.")
        );
    }

    #[test]
    fn queue_drawer_layout_duplicates_reorder_and_undo() {
        assert_eq!(QUEUE_DRAWER_DESKTOP_MIN_DP, 380);
        assert_eq!(QUEUE_DRAWER_DESKTOP_MAX_DP, 420);
        assert_eq!(QUEUE_DRAWER_MOBILE_HEIGHT_PCT, 88);

        let mut queue = QueueDrawerModel::new();
        queue.set_current("curr", "Current", "Artist");
        let dup_a = queue.push_upcoming("same-track", "Echo", "Artist");
        let mid = queue.push_upcoming("other", "Other", "Artist");
        let dup_b = queue.push_upcoming("same-track", "Echo", "Artist");
        assert_ne!(dup_a, dup_b);

        // Play next inserts at front.
        let next_id = queue.play_next("urgent", "Urgent", "Artist");
        assert_eq!(queue.upcoming[0].instance_id, next_id);

        // Keyboard MoveUp / MoveDown.
        assert!(queue.move_up(dup_b));
        assert_eq!(queue.upcoming[2].instance_id, dup_b);
        assert!(queue.move_down(dup_b));
        assert_eq!(queue.upcoming[3].instance_id, dup_b);

        // Drag reorder targets specific duplicate instance.
        assert!(queue.reorder_upcoming(dup_b, 1));
        assert_eq!(queue.upcoming[1].instance_id, dup_b);

        // Remove only targets the matching instance_id, and Undo restores it.
        let removed = queue.remove(dup_b).expect("removed duplicate B");
        assert_eq!(removed.instance_id, dup_b);
        assert!(queue.upcoming.iter().any(|i| i.instance_id == dup_a));
        assert!(queue.upcoming.iter().any(|i| i.instance_id == mid));

        let restored = queue.undo_remove().expect("restored");
        assert_eq!(restored.instance_id, dup_b);
        assert_eq!(queue.upcoming[1].instance_id, dup_b);

        // Clear upcoming keeps pinned current track.
        queue.clear_upcoming();
        assert!(queue.upcoming.is_empty());
        assert_eq!(queue.current.as_ref().unwrap().track_id, "curr");
    }

    #[test]
    fn restart_pill_is_hidden_until_update_is_staged() {
        let hidden_states = [
            UpdateLifecycle::Idle,
            UpdateLifecycle::Checking,
            UpdateLifecycle::Downloading,
            UpdateLifecycle::Verifying,
            UpdateLifecycle::RestartRequested,
            UpdateLifecycle::Checkpointing,
            UpdateLifecycle::Activating,
            UpdateLifecycle::HealthCheck,
            UpdateLifecycle::Committed,
            UpdateLifecycle::RolledBack,
        ];
        let mut settings = SettingsViewModel::new(BrandAccountId {
            auth_user: 0,
            page_id: "primary".into(),
        });

        for state in hidden_states {
            settings.update_lifecycle = state;
            assert!(
                !state.shows_restart_pill(),
                "state {:?} must hide restart pill",
                state
            );
            let pill = settings.update_pill(Some("0.2.0".into()), None);
            assert!(
                !pill.visible,
                "state {:?} must hide restart pill",
                state
            );
            assert_eq!(pill.label, RESTART_TO_UPDATE_LABEL);
            assert_eq!(pill.label, "Restart to update");
        }

        // Only staged/ready state reveals the updater pill.
        settings.update_lifecycle = UpdateLifecycle::Staged;
        assert!(UpdateLifecycle::Staged.shows_restart_pill());
        let pill = settings.update_pill(Some("0.2.0".into()), None);
        assert!(pill.visible);
        assert_eq!(pill.label, "Restart to update");
        assert_eq!(pill.target_version.as_deref(), Some("0.2.0"));
        assert!(pill.rollback_notice.is_none());
    }

    #[test]
    fn manual_only_toggle_preserves_selected_update_channel() {
        for channel in [UpdateChannel::Stable, UpdateChannel::Nightly] {
            let mut settings = SettingsViewModel::new(BrandAccountId {
                auth_user: 0,
                page_id: "primary".into(),
            });
            settings.update_settings.channel = channel;

            settings.update_settings.set_policy(UpdatePolicy::ManualOnly);
            assert_eq!(settings.update_settings.channel, channel);
            assert_eq!(settings.update_settings.policy, UpdatePolicy::ManualOnly);
            assert!(!settings.update_settings.scheduled_requests_allowed());

            settings.update_settings.set_policy(UpdatePolicy::Auto);
            assert_eq!(settings.update_settings.channel, channel);
            assert_eq!(settings.update_settings.policy, UpdatePolicy::Auto);
            assert!(settings.update_settings.scheduled_requests_allowed());
        }
    }

    #[test]
    fn rendered_labels_contain_no_n40_excluded_strings() {
        // Built from fragments so this guard test never embeds an excluded token in source.
        let excluded = [
            ["listen", "brainz"].concat(),
            ["last", ".fm"].concat(),
            ["last", "fm"].concat(),
            ["discord", "_rpc"].concat(),
            ["discord", "-rpc"].concat(),
        ];
        assert_eq!(excluded.len(), 5);

        let mut rendered_labels: Vec<String> = Vec::new();
        rendered_labels.extend(LibraryTab::ALL.iter().map(|tab| tab.label().to_string()));
        for folder_state in [
            FolderState::Scanning,
            FolderState::Ready,
            FolderState::PermissionRevoked,
            FolderState::Moved,
            FolderState::Unavailable,
            FolderState::ScanCancelled,
        ] {
            rendered_labels.push(folder_state.label().to_string());
        }
        rendered_labels.extend(
            SettingsSection::ALL
                .iter()
                .map(|section| section.label().to_string()),
        );
        rendered_labels.push(RESTART_TO_UPDATE_LABEL.to_string());
        rendered_labels.push(ANONYMOUS_ONLY_BADGE_LABEL.to_string());
        rendered_labels.push(format_rollback_notice("0.1.9"));
        let confirmation = RemoveFolderConfirmation::for_folder("f1", "Flac Archive");
        rendered_labels.push(confirmation.title);
        rendered_labels.push(confirmation.message);
        rendered_labels.push(confirmation.confirm_label.to_string());
        rendered_labels.push(confirmation.cancel_label.to_string());

        for label in &rendered_labels {
            assert!(!label.is_empty());
            let lower = label.to_lowercase();
            for token in &excluded {
                assert!(
                    !lower.contains(token.as_str()),
                    "rendered label {:?} contains excluded token",
                    label
                );
            }
        }
    }

    #[test]
    fn library_empty_state_sidecar_home_search_and_device_boost_opt_in() {
        let lib = LibraryViewModel::new();
        let empty = lib.empty_state();
        assert!(empty.visible);
        assert_eq!(empty.title, "Your library is empty");
        assert_eq!(empty.sole_cta_label, "Add music folder");

        assert_eq!(
            derive_sidecar_lrc_path("/music/raag_yaman.flac"),
            "/music/raag_yaman.lrc"
        );
        assert_eq!(derive_sidecar_lrc_path("track"), "track.lrc");
        let sidecar = SidecarLyricMatch {
            audio_path: "/music/raag_yaman.flac".into(),
            sidecar_lrc_path: derive_sidecar_lrc_path("/music/raag_yaman.flac"),
            exists: true,
        };
        assert!(sidecar.exists);

        let home = HomeExploreViewModel {
            shelves: vec![HomeShelfViewModel::new("quick", "Quick picks", 10, "home/quick")],
            scroll_offset_dp: 240,
            partial_failure_notice: None,
        };
        assert_eq!(home.shelves[0].tile_blur_dp, 0);
        assert_eq!(home.scroll_offset_dp, 240);

        let mut search = SearchScreenViewModel::new();
        search.focus();
        assert!(search.focused);
        let rev1 = search.begin_query("राग");
        assert_eq!(search.load_state, SearchLoadState::Loading);
        let rev2 = search.begin_query("राग यमन");
        assert!(!search.apply_response(rev1, 99, None));
        assert!(search.apply_response(rev2, 4, None));
        assert_eq!(search.load_state, SearchLoadState::Loaded);
        assert_eq!(search.result_count, 4);
        search.clear();
        assert_eq!(search.load_state, SearchLoadState::Empty);
        assert!(search.query.is_empty());

        let mut settings = SettingsViewModel::new(BrandAccountId {
            auth_user: 0,
            page_id: "primary".into(),
        });
        assert_eq!(settings.effective_device_max_gain_pct("bt-unknown"), 100);
        settings.set_device_boost_opt_in("desk-dac", "Desk DAC", true);
        assert_eq!(settings.effective_device_max_gain_pct("desk-dac"), 200);
        settings.set_device_boost_opt_in("desk-dac", "Desk DAC", false);
        assert_eq!(settings.effective_device_max_gain_pct("desk-dac"), 100);
    }

    #[test]
    fn reserved_update_pill_slot_is_160x32_zero_cls_and_import_preview_enforces_n33() {
        let mut settings = SettingsViewModel::new(BrandAccountId {
            auth_user: 0,
            page_id: "primary".into(),
        });
        let hidden_pill = settings.update_pill(None, None);
        assert_eq!(hidden_pill.width_dp, 160);
        assert_eq!(hidden_pill.height_dp, 32);
        assert!(hidden_pill.slot_reserved);
        assert!(hidden_pill.zero_cls);
        assert!(!hidden_pill.visible);

        settings.update_lifecycle = UpdateLifecycle::Staged;
        let ready_pill = settings.update_pill(Some("0.2.0".into()), None);
        assert_eq!(ready_pill.width_dp, 160);
        assert_eq!(ready_pill.height_dp, 32);
        assert!(ready_pill.slot_reserved);
        assert!(ready_pill.zero_cls);
        assert!(ready_pill.visible);

        // OPML N33 preview + dedupe + tamper rejection + commit
        let opml = "<opml version=\"1.1\"><body><outline title=\"Chan A\" xmlUrl=\"https://www.youtube.com/feeds/videos.xml?channel_id=UC111\" /><outline title=\"Chan A Dup\" xmlUrl=\"https://www.youtube.com/channel/UC111\" /><outline title=\"Chan B\" xmlUrl=\"https://www.youtube.com/feeds/videos.xml?channel_id=UC222\" /></body></opml>";
        let existing = vec!["opml:yt:channel:UC111".to_string()];
        let mut plan = build_opml_import_plan(opml, &existing).expect("opml plan");
        assert_eq!(plan.tile_blur_dp, 0);
        assert_eq!(plan.duplicate_in_file_count, 1);
        assert_eq!(plan.already_present_count, 1);
        assert_eq!(plan.entries.len(), 2);

        let committed = plan
            .commit(&plan.import_plan_id, &plan.plan_hash, &existing)
            .expect("commit");
        assert_eq!(committed.skipped_existing, 1);
        assert_eq!(committed.inserted.len(), 1);
        assert_eq!(committed.inserted[0].title, "Chan B");

        // Mutating plan entries after preview invalidates plan_hash (N33).
        plan.entries[0].title = "Tampered".into();
        assert!(plan
            .commit(&plan.import_plan_id, &plan.plan_hash, &existing)
            .is_err());

        // NewPipe N33 preview + dedupe
        let newpipe = r#"{"subscriptions":[{"name":"Studio","url":"https://www.youtube.com/channel/UC999"},{"name":"Studio Dup","url":"https://www.youtube.com/feeds/videos.xml?channel_id=UC999"}]}"#;
        let np = build_newpipe_import_plan(newpipe, &[]).expect("newpipe plan");
        assert_eq!(np.duplicate_in_file_count, 1);
        assert_eq!(np.entries.len(), 1);
        let np_commit = np
            .commit(&np.import_plan_id, &np.plan_hash, &[])
            .expect("newpipe commit");
        assert_eq!(np_commit.inserted.len(), 1);
        assert_eq!(np_commit.inserted[0].title, "Studio");
    }
}

