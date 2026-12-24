//! Pure anti-slop UI shell view models for the NSH bridge.
//!
//! All colors are referenced strictly by semantic token keys from `theme.json`.
//! No raw hex/RGB literals, no opacity-faded or blurred lyrics, no character-level
//! `lit_chars` splitting (safe for Devanagari/Indic shaping), and no blur inside
//! virtual list rows or album tiles.

// ---------------------------------------------------------------------------
// Core invariants & semantic tokens
// ---------------------------------------------------------------------------

/// Maximum software gain volume percentage supported by the audio engine.
pub const MAX_VOLUME_PCT: u16 = 200;
/// Unity gain detent / reference mark percentage (100%).
pub const VOLUME_UNITY_DETENT_PCT: u16 = 100;
/// Explicit 100% reference mark constant on the 0–200% boost slider.
pub const VOLUME_REFERENCE_MARK_PCT: u16 = VOLUME_UNITY_DETENT_PCT;
/// Snap tolerance around the 100% unity gain detent.
pub const VOLUME_DETENT_SNAP_TOLERANCE_PCT: u16 = 3;
/// Solid 100%-opacity ink alpha invariant for lyrics.
pub const SOLID_INK_ALPHA: f32 = 1.0;
/// Zero-blur invariant for virtual rows, album tiles, and lyric lines.
pub const ZERO_BLUR_DP: f32 = 0.0;
/// Minimum clamped opacity when native frost is unavailable or reduced transparency is active.
pub const GLASS_FALLBACK_MIN_ALPHA: f32 = 0.90;
/// Maximum clamped opacity when native frost is unavailable or reduced transparency is active.
pub const GLASS_FALLBACK_MAX_ALPHA: f32 = 0.98;
/// Specular edge stroke width for frosted-glass chrome and its opaque fallback.
pub const SPECULAR_EDGE_PX: f32 = 1.0;

/// Semantic token keys matching `clients/nsh_bridge/theme.json`.
pub const TOKEN_ROW_BG: &str = "surface";
pub const TOKEN_ROW_INK: &str = "foreground";
pub const TOKEN_LYRIC_INK_ACTIVE: &str = "ink_active";
pub const TOKEN_LYRIC_INK_NEAR: &str = "ink_near";
pub const TOKEN_LYRIC_INK_MIDDLE: &str = "ink_middle";
pub const TOKEN_LYRIC_INK_DISTANT: &str = "ink_distant";

// ---------------------------------------------------------------------------
// Kawarp dynamic background constants
// ---------------------------------------------------------------------------

/// Smoothstep crossfade duration between track artwork palettes in milliseconds.
pub const KAWARP_CROSSFADE_MS: u32 = 820;
/// Maximum allowed beat/audio pulse intensity for Kawarp immersive background.
pub const KAWARP_PULSE_MAX: f32 = 0.030;

// ---------------------------------------------------------------------------
// Layout constants (Now Playing, Dock, Mini-player, Grid, Search, Toast)
// ---------------------------------------------------------------------------

// Now Playing desktop split & artwork/title metrics.
pub const NOW_PLAYING_ARTWORK_SPLIT_PCT: u8 = 44;
pub const NOW_PLAYING_LYRICS_SPLIT_PCT: u8 = 56;
pub const NOW_PLAYING_MARGIN_DP: f32 = 72.0;
pub const NOW_PLAYING_GAP_DP: f32 = 72.0;
pub const NOW_PLAYING_ARTWORK_MAX_DP: f32 = 520.0;
pub const NOW_PLAYING_ARTWORK_RADIUS_DP: f32 = 18.0;
pub const NOW_PLAYING_TITLE_SIZE_DP: f32 = 26.0;
pub const NOW_PLAYING_TITLE_LINE_HEIGHT_DP: f32 = 32.0;

// Desktop floating dock & Android mini-player metrics.
pub const DOCK_HEIGHT_DP: f32 = 84.0;
pub const DOCK_RADIUS_DP: f32 = 22.0;
pub const DOCK_COL_LEFT_PCT: u8 = 28;
pub const DOCK_COL_CENTER_PCT: u8 = 44;
pub const DOCK_COL_RIGHT_PCT: u8 = 28;
pub const MINI_PLAYER_HEIGHT_DP: f32 = 60.0;
pub const MINI_PLAYER_RADIUS_DP: f32 = 30.0;
pub const MINI_PLAYER_ARTWORK_DP: f32 = 44.0;
pub const MINI_PLAYER_PROGRESS_DP: f32 = 2.0;

// Home / Explore grid & chrome metrics.
pub const SIDEBAR_EXPANDED_DP: f32 = 232.0;
pub const SIDEBAR_RAIL_DP: f32 = 72.0;
pub const TOP_BAR_HEIGHT_DP: f32 = 64.0;
pub const GRID_DESKTOP_INSET_DP: f32 = 32.0;
pub const GRID_TILE_MIN_DP: f32 = 168.0;
pub const GRID_DESKTOP_GUTTER_DP: f32 = 20.0;
pub const GRID_SECTION_SPACING_DP: f32 = 32.0;
pub const GRID_MOBILE_INSET_DP: f32 = 16.0;
pub const GRID_MOBILE_GUTTER_DP: f32 = 12.0;
pub const GRID_MOBILE_COLUMNS: usize = 2;

// Search field metrics.
pub const SEARCH_FIELD_HEIGHT_DP: f32 = 48.0;
pub const SEARCH_FIELD_PAD_X_DP: f32 = 16.0;
pub const SEARCH_DEBOUNCE_MS: u32 = 180;

// SponsorBlock Undo toast metrics.
pub const SPONSORBLOCK_TOAST_MIN_HEIGHT_DP: f32 = 48.0;
pub const SPONSORBLOCK_TOAST_CLEARANCE_DP: f32 = 12.0;
pub const SPONSORBLOCK_TOAST_TIMEOUT_MS: u32 = 6000;
pub const SPONSORBLOCK_TOAST_ENTRANCE_MS: u32 = 140;

// ---------------------------------------------------------------------------
// Lyrics typography & motion constants
// ---------------------------------------------------------------------------

pub const LYRIC_FONT_LATIN: &str = "Inter";
pub const LYRIC_FONT_DEVANAGARI: &str = "Noto Sans Devanagari";
pub const LYRIC_SIZE_DESKTOP_DP: f32 = 34.0;
pub const LYRIC_LINE_HEIGHT_DESKTOP_DP: f32 = 44.0;
pub const LYRIC_SIZE_MOBILE_DP: f32 = 28.0;
pub const LYRIC_LINE_HEIGHT_MOBILE_DP: f32 = 38.0;
pub const LYRIC_TRANSLATION_SIZE_DP: f32 = 19.0;
pub const LYRIC_TRANSLATION_LINE_HEIGHT_DP: f32 = 28.0;
pub const LYRIC_DEVANAGARI_MIN_LINE_HEIGHT_MULT: f32 = 1.45;
pub const LYRIC_VIEWPORT_ANCHOR_RATIO: f32 = 0.38;
pub const LYRIC_SCROLL_OMEGA: f32 = 14.0;
pub const LYRIC_JUMP_THRESHOLD_VIEWPORTS: f32 = 1.5;
pub const LYRIC_MANUAL_SCROLL_SUSPEND_MS: u32 = 5000;
pub const LYRIC_RESUME_SYNC_OFFSET_RATIO: f32 = 0.12;

// ---------------------------------------------------------------------------
// Routes & shell state
// ---------------------------------------------------------------------------

/// Primary shell navigation routes. Themes are exposed through [`NavRoute::Settings`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum NavRoute {
    #[default]
    Home,
    Explore,
    Search,
    Library,
    Queue,
    Lyrics,
    NowPlaying,
    Settings,
}

/// Sub-sections exposed under [`NavRoute::Settings`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SettingsSection {
    #[default]
    General,
    Themes,
}

/// Top-level UI shell state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ShellState {
    pub route: NavRoute,
    pub settings_section: SettingsSection,
    pub sidebar_open: bool,
    pub mini_player_visible: bool,
    pub volume_pct: u16,
}

impl Default for ShellState {
    fn default() -> Self {
        Self {
            route: NavRoute::Home,
            settings_section: SettingsSection::General,
            sidebar_open: true,
            mini_player_visible: true,
            volume_pct: VOLUME_UNITY_DETENT_PCT,
        }
    }
}

impl ShellState {
    /// Update volume percentage, clamped to `0..=200`.
    pub fn set_volume_pct(&mut self, volume_pct: u16) {
        self.volume_pct = volume_pct.min(MAX_VOLUME_PCT);
    }

    /// Update volume percentage with a magnetic detent snap around 100%.
    pub fn set_volume_pct_with_detent(&mut self, volume_pct: u16) {
        self.volume_pct = snap_volume_detent(volume_pct);
    }

    /// Keyboard reset back to the 100% unity reference mark.
    pub fn reset_volume_to_unity(&mut self) {
        self.volume_pct = VOLUME_REFERENCE_MARK_PCT;
    }

    /// Navigate to a primary shell route.
    pub fn navigate(&mut self, route: NavRoute) {
        self.route = route;
    }

    /// Open the Themes gallery exposed inside Settings.
    pub fn open_themes(&mut self) {
        self.route = NavRoute::Settings;
        self.settings_section = SettingsSection::Themes;
    }
}

// ---------------------------------------------------------------------------
// Audio boost & gain-reduction helpers
// ---------------------------------------------------------------------------

/// Clamp volume to `0..=200` and snap values within `±3%` of 100% to the unity detent.
pub const fn snap_volume_detent(volume_pct: u16) -> u16 {
    let clamped = if volume_pct > MAX_VOLUME_PCT {
        MAX_VOLUME_PCT
    } else {
        volume_pct
    };
    let diff = clamped.abs_diff(VOLUME_UNITY_DETENT_PCT);
    if diff <= VOLUME_DETENT_SNAP_TOLERANCE_PCT {
        VOLUME_UNITY_DETENT_PCT
    } else {
        clamped
    }
}

/// Returns `true` when software gain boost is active (`> 100%`).
pub const fn is_volume_boosted(volume_pct: u16) -> bool {
    volume_pct > VOLUME_UNITY_DETENT_PCT
}

/// Numeric boost percentage clamped to `0..=200` for display badges.
pub const fn volume_boost_pct(volume_pct: u16) -> u16 {
    if volume_pct > MAX_VOLUME_PCT {
        MAX_VOLUME_PCT
    } else {
        volume_pct
    }
}

/// Gain-reduction indicator model paired with the 0–200% software gain control.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GainReductionIndicator {
    pub volume_pct: u16,
    pub is_boosted: bool,
    /// Non-positive limiter attenuation in dB (`<= 0.0`).
    pub reduction_db: f32,
    pub limiter_active: bool,
}

/// Build a sanitized gain-reduction indicator for the volume control.
pub fn gain_reduction_indicator(volume_pct: u16, reduction_db: f32) -> GainReductionIndicator {
    let clamped_pct = volume_boost_pct(volume_pct);
    let sanitized_db = if !reduction_db.is_finite() || reduction_db > 0.0 {
        0.0
    } else {
        reduction_db
    };
    GainReductionIndicator {
        volume_pct: clamped_pct,
        is_boosted: is_volume_boosted(clamped_pct),
        reduction_db: sanitized_db,
        limiter_active: sanitized_db < 0.0,
    }
}

// ---------------------------------------------------------------------------
// Per-layer frosted-glass material table
// ---------------------------------------------------------------------------

/// Active theme polarity used to select frosted-glass tint opacity.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThemePolarity {
    Dark,
    Light,
}

/// Named UI surface layers with locked frost tint/blur parameters.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GlassLayer {
    TopBar,
    Sidebar,
    Dock,
    MiniPlayer,
    Queue,
    Popover,
    Sheet,
    /// Virtualized list row: MUST always remain zero blur.
    VirtualRow,
    /// Album/playlist grid tile: MUST always remain zero blur.
    AlbumTile,
}

/// Static material parameters for a [`GlassLayer`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GlassMaterialSpec {
    pub dark_alpha: f32,
    pub light_alpha: f32,
    pub blur_dp: f32,
    pub specular_edge_px: f32,
}

/// Resolved runtime material after applying polarity, native frost, reduced
/// transparency, and theme `glass_enabled` policy (e.g. Paper disables frost).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ResolvedGlassMaterial {
    pub alpha: f32,
    pub blur_dp: f32,
    pub specular_edge_px: f32,
}

impl GlassLayer {
    /// Studio material table specification for this layer.
    pub const fn spec(self) -> GlassMaterialSpec {
        match self {
            Self::TopBar => GlassMaterialSpec {
                dark_alpha: 0.64,
                light_alpha: 0.72,
                blur_dp: 16.0,
                specular_edge_px: SPECULAR_EDGE_PX,
            },
            Self::Sidebar => GlassMaterialSpec {
                dark_alpha: 0.72,
                light_alpha: 0.80,
                blur_dp: 18.0,
                specular_edge_px: SPECULAR_EDGE_PX,
            },
            Self::Dock => GlassMaterialSpec {
                dark_alpha: 0.68,
                light_alpha: 0.76,
                blur_dp: 24.0,
                specular_edge_px: SPECULAR_EDGE_PX,
            },
            Self::MiniPlayer => GlassMaterialSpec {
                dark_alpha: 0.74,
                light_alpha: 0.82,
                blur_dp: 20.0,
                specular_edge_px: SPECULAR_EDGE_PX,
            },
            Self::Queue => GlassMaterialSpec {
                dark_alpha: 0.82,
                light_alpha: 0.88,
                blur_dp: 24.0,
                specular_edge_px: SPECULAR_EDGE_PX,
            },
            Self::Popover => GlassMaterialSpec {
                dark_alpha: 0.84,
                light_alpha: 0.90,
                blur_dp: 20.0,
                specular_edge_px: SPECULAR_EDGE_PX,
            },
            Self::Sheet => GlassMaterialSpec {
                dark_alpha: 0.88,
                light_alpha: 0.92,
                blur_dp: 24.0,
                specular_edge_px: SPECULAR_EDGE_PX,
            },
            Self::VirtualRow | Self::AlbumTile => GlassMaterialSpec {
                dark_alpha: 1.0,
                light_alpha: 1.0,
                blur_dp: ZERO_BLUR_DP,
                specular_edge_px: 0.0,
            },
        }
    }
}

/// Resolve a layer's runtime glass material.
///
/// - `VirtualRow` and `AlbumTile` are always opaque with `blur_dp == 0.0`.
/// - When `glass_enabled == false` (e.g. Paper), `has_frost == false`, or
///   `reduced_transparency == true`, falls back to `0.90..=0.98`, zero blur,
///   and a `1px` specular edge.
pub fn resolve_glass_material(
    layer: GlassLayer,
    polarity: ThemePolarity,
    has_frost: bool,
    reduced_transparency: bool,
    glass_enabled: bool,
) -> ResolvedGlassMaterial {
    let spec = layer.spec();
    if matches!(layer, GlassLayer::VirtualRow | GlassLayer::AlbumTile) {
        return ResolvedGlassMaterial {
            alpha: 1.0,
            blur_dp: ZERO_BLUR_DP,
            specular_edge_px: 0.0,
        };
    }

    let base_alpha = match polarity {
        ThemePolarity::Dark => spec.dark_alpha,
        ThemePolarity::Light => spec.light_alpha,
    };

    if glass_enabled && has_frost && !reduced_transparency {
        ResolvedGlassMaterial {
            alpha: glass_fallback_alpha(true, false, base_alpha),
            blur_dp: spec.blur_dp,
            specular_edge_px: spec.specular_edge_px,
        }
    } else {
        ResolvedGlassMaterial {
            alpha: glass_fallback_alpha(false, true, base_alpha),
            blur_dp: ZERO_BLUR_DP,
            specular_edge_px: SPECULAR_EDGE_PX,
        }
    }
}

/// Compute surface alpha for translucent chrome. When native frost is unavailable
/// or reduced transparency is active, clamps strictly to `0.90..=0.98`.
pub fn glass_fallback_alpha(has_frost: bool, reduced_transparency: bool, base_alpha: f32) -> f32 {
    if !has_frost || reduced_transparency {
        if !base_alpha.is_finite() {
            return GLASS_FALLBACK_MAX_ALPHA;
        }
        base_alpha.clamp(GLASS_FALLBACK_MIN_ALPHA, GLASS_FALLBACK_MAX_ALPHA)
    } else if !base_alpha.is_finite() {
        1.0
    } else {
        base_alpha.clamp(0.0, 1.0)
    }
}

// ---------------------------------------------------------------------------
// Kawarp dynamic background specification
// ---------------------------------------------------------------------------

/// Locked Kawarp dynamic background parameters.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct KawarpSpec {
    pub gradient_mix: f32,
    pub zoom: f32,
    pub warp: f32,
    pub saturation: f32,
    pub pulse_max: f32,
    pub dither: f32,
    pub crossfade_ms: u32,
}

impl KawarpSpec {
    /// Restrained Studio Browse gradient backdrop (mix `0.18`).
    pub const STUDIO_BROWSE: Self = Self {
        gradient_mix: 0.18,
        zoom: 1.0,
        warp: 0.0,
        saturation: 1.0,
        pulse_max: 0.0,
        dither: 0.70,
        crossfade_ms: KAWARP_CROSSFADE_MS,
    };

    /// Full Immersive / Now Playing Kawarp backdrop.
    pub const IMMERSIVE: Self = Self {
        gradient_mix: 0.80,
        zoom: 1.42,
        warp: 0.105,
        saturation: 1.12,
        pulse_max: KAWARP_PULSE_MAX,
        dither: 0.70,
        crossfade_ms: KAWARP_CROSSFADE_MS,
    };
}

/// Returns `true` only when continuous Kawarp motion is permitted.
/// Stops immediately when paused, hidden, reduced motion is active, or video is displayed.
pub const fn should_animate_kawarp(
    is_playing: bool,
    is_visible: bool,
    reduced_motion: bool,
    is_showing_video: bool,
) -> bool {
    is_playing && is_visible && !reduced_motion && !is_showing_video
}

/// Cubic smoothstep crossfade weight in `0.0..=1.0` over `KAWARP_CROSSFADE_MS` (820 ms).
pub fn kawarp_crossfade_weight(elapsed_ms: u32) -> f32 {
    if KAWARP_CROSSFADE_MS == 0 {
        return 1.0;
    }
    let t = (elapsed_ms as f32 / KAWARP_CROSSFADE_MS as f32).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

// ---------------------------------------------------------------------------
// Virtual rows & album tiles (always zero blur)
// ---------------------------------------------------------------------------

/// View model for a virtualized track row. Always blur-free and token-colored.
#[derive(Clone, Debug, PartialEq)]
pub struct VirtualRowModel {
    pub track_id: String,
    pub title: String,
    pub artist: String,
    pub blur_dp: f32,
    pub bg_token: &'static str,
    pub ink_token: &'static str,
}

impl VirtualRowModel {
    /// Construct a virtual row enforcing `blur_dp == 0.0` and semantic tokens.
    pub fn new(
        track_id: impl Into<String>,
        title: impl Into<String>,
        artist: impl Into<String>,
    ) -> Self {
        Self {
            track_id: track_id.into(),
            title: title.into(),
            artist: artist.into(),
            blur_dp: ZERO_BLUR_DP,
            bg_token: TOKEN_ROW_BG,
            ink_token: TOKEN_ROW_INK,
        }
    }
}

/// View model for a Home/Explore album tile. Always blur-free and token-colored.
#[derive(Clone, Debug, PartialEq)]
pub struct AlbumTileModel {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub blur_dp: f32,
    pub bg_token: &'static str,
    pub ink_token: &'static str,
}

impl AlbumTileModel {
    /// Construct an album tile enforcing `blur_dp == 0.0` and semantic tokens.
    pub fn new(
        id: impl Into<String>,
        title: impl Into<String>,
        subtitle: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            title: title.into(),
            subtitle: subtitle.into(),
            blur_dp: ZERO_BLUR_DP,
            bg_token: TOKEN_ROW_BG,
            ink_token: TOKEN_ROW_INK,
        }
    }
}

// ---------------------------------------------------------------------------
// Search input & SponsorBlock Undo toast
// ---------------------------------------------------------------------------

/// Search bar state suppressing debounce dispatch and Enter submission during IME composition.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SearchInputState {
    pub query: String,
    pub is_composing_ime: bool,
}

impl SearchInputState {
    pub const fn debounce_ms(&self) -> u32 {
        SEARCH_DEBOUNCE_MS
    }

    pub const fn can_dispatch_debounce(&self) -> bool {
        !self.is_composing_ime
    }

    pub fn should_submit_on_enter(&self) -> bool {
        !self.is_composing_ime && !self.query.trim().is_empty()
    }
}

/// SponsorBlock skip notification with 6000 ms Undo timeout paused on hover/focus.
#[derive(Clone, Debug, PartialEq)]
pub struct SponsorBlockUndoToast {
    pub segment_id: String,
    pub label: String,
    pub remaining_ms: u32,
    pub hovered: bool,
    pub focused: bool,
    pub min_height_dp: f32,
    pub dock_clearance_dp: f32,
    pub entrance_ms: u32,
    pub dismissed: bool,
}

impl SponsorBlockUndoToast {
    pub fn new(
        segment_id: impl Into<String>,
        label: impl Into<String>,
        reduced_motion: bool,
    ) -> Self {
        Self {
            segment_id: segment_id.into(),
            label: label.into(),
            remaining_ms: SPONSORBLOCK_TOAST_TIMEOUT_MS,
            hovered: false,
            focused: false,
            min_height_dp: SPONSORBLOCK_TOAST_MIN_HEIGHT_DP,
            dock_clearance_dp: SPONSORBLOCK_TOAST_CLEARANCE_DP,
            entrance_ms: if reduced_motion {
                0
            } else {
                SPONSORBLOCK_TOAST_ENTRANCE_MS
            },
            dismissed: false,
        }
    }

    pub const fn is_paused(&self) -> bool {
        self.hovered || self.focused
    }

    /// Advance toast countdown by `delta_ms`; pauses while hovered or focused.
    pub fn tick(&mut self, delta_ms: u32) {
        if self.dismissed || self.is_paused() {
            return;
        }
        self.remaining_ms = self.remaining_ms.saturating_sub(delta_ms);
        if self.remaining_ms == 0 {
            self.dismissed = true;
        }
    }

    /// Consume the Undo action if the toast has not already expired or been dismissed.
    pub fn undo(&mut self) -> bool {
        if self.dismissed {
            return false;
        }
        self.dismissed = true;
        true
    }
}

// ---------------------------------------------------------------------------
// Whole-word Devanagari-safe lyrics & solid InkRamp
// ---------------------------------------------------------------------------

/// Four-step solid 100%-opacity lyric ink ramp (zero alpha fade, zero blur).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LyricInkRamp {
    Active,
    Near,
    Middle,
    Distant,
}

impl LyricInkRamp {
    /// Map absolute line distance from the active lyric line to its solid `InkRamp` step.
    pub const fn from_line_distance(distance: usize) -> Self {
        match distance {
            0 => Self::Active,
            1 => Self::Near,
            2 => Self::Middle,
            _ => Self::Distant,
        }
    }

    pub const fn token(self) -> &'static str {
        match self {
            Self::Active => TOKEN_LYRIC_INK_ACTIVE,
            Self::Near => TOKEN_LYRIC_INK_NEAR,
            Self::Middle => TOKEN_LYRIC_INK_MIDDLE,
            Self::Distant => TOKEN_LYRIC_INK_DISTANT,
        }
    }

    pub const fn opacity(self) -> f32 {
        SOLID_INK_ALPHA
    }

    pub const fn blur_dp(self) -> f32 {
        ZERO_BLUR_DP
    }
}

/// UTF-8 byte range of a whole whitespace-delimited word inside an unmodified lyric line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WordSpan {
    pub start_byte: usize,
    pub end_byte: usize,
}

/// Compute whole-word byte ranges while preserving original line text and spacing verbatim.
pub fn word_byte_ranges(text: &str) -> Vec<WordSpan> {
    let mut ranges = Vec::new();
    let mut current_start: Option<usize> = None;

    for (idx, ch) in text.char_indices() {
        if ch.is_whitespace() {
            if let Some(start) = current_start.take() {
                ranges.push(WordSpan {
                    start_byte: start,
                    end_byte: idx,
                });
            }
        } else if current_start.is_none() {
            current_start = Some(idx);
        }
    }

    if let Some(start) = current_start {
        ranges.push(WordSpan {
            start_byte: start,
            end_byte: text.len(),
        });
    }

    ranges
}

/// Whole-word lyric line view model safe for Devanagari/Indic text shaping.
/// Preserves the original line text and byte ranges verbatim, allows `0` lit words
/// before onset, and always renders at solid 100% opacity and zero blur.
#[derive(Clone, Debug, PartialEq)]
pub struct LyricWordLine {
    pub text: String,
    pub word_ranges: Vec<WordSpan>,
    pub words: Vec<String>,
    pub lit_words: usize,
    pub active_word: Option<usize>,
    pub ink_ramp: LyricInkRamp,
    pub ink_token: &'static str,
    pub opacity: f32,
    pub blur_dp: f32,
}

impl LyricWordLine {
    /// Construct a line with an explicit count of lit words (`0..=word_count`) and
    /// solid `InkRamp` step derived from `line_distance`.
    pub fn with_lit_words(text: &str, lit_words: usize, line_distance: usize) -> Self {
        let word_ranges = word_byte_ranges(text);
        let words: Vec<String> = word_ranges
            .iter()
            .map(|span| text[span.start_byte..span.end_byte].to_string())
            .collect();
        let clamped_lit = lit_words.min(words.len());
        let active_word = clamped_lit.checked_sub(1);
        let ink_ramp = LyricInkRamp::from_line_distance(line_distance);
        Self {
            text: text.to_string(),
            word_ranges,
            words,
            lit_words: clamped_lit,
            active_word,
            ink_ramp,
            ink_token: ink_ramp.token(),
            opacity: ink_ramp.opacity(),
            blur_dp: ink_ramp.blur_dp(),
        }
    }

    /// Convenience constructor highlighting up to and including `active_word` on the active line.
    /// Empty lines always produce `lit_words == 0` and `active_word == None`.
    pub fn from_line(text: &str, active_word: usize) -> Self {
        let lit = active_word.saturating_add(1);
        Self::with_lit_words(text, lit, 0)
    }

    /// Construct a timed line allowing `0` lit words when `playback_ms` is before the first onset.
    pub fn from_timed_words(
        text: &str,
        word_start_ms: &[u32],
        playback_ms: u32,
        line_distance: usize,
    ) -> Self {
        let lit_words = word_start_ms
            .iter()
            .take_while(|&&start_ms| playback_ms >= start_ms)
            .count();
        Self::with_lit_words(text, lit_words, line_distance)
    }

    /// Return the exact original slice for word `index` without altering spacing.
    pub fn word_text(&self, index: usize) -> Option<&str> {
        let span = self.word_ranges.get(index)?;
        Some(&self.text[span.start_byte..span.end_byte])
    }
}

/// Minimum Devanagari line height in dp (`>= 1.45x` font size).
pub fn devanagari_min_line_height_dp(font_size_dp: f32) -> f32 {
    font_size_dp * LYRIC_DEVANAGARI_MIN_LINE_HEIGHT_MULT
}

/// Returns `true` when lyrics auto-scroll should jump immediately (`> 1.5H` away).
pub fn lyric_should_jump(distance_px: f32, viewport_height_px: f32) -> bool {
    viewport_height_px > 0.0
        && distance_px.abs() > viewport_height_px * LYRIC_JUMP_THRESHOLD_VIEWPORTS
}

/// Returns `true` when the `Resume sync` pill should appear (`> 12%H` offset).
pub fn lyric_should_show_resume_sync(offset_px: f32, viewport_height_px: f32) -> bool {
    viewport_height_px > 0.0
        && offset_px.abs() > viewport_height_px * LYRIC_RESUME_SYNC_OFFSET_RATIO
}

/// Under reduced motion, lyric positioning MUST happen immediately (no spring/scroll lag).
pub const fn lyric_position_immediately(reduced_motion: bool) -> bool {
    reduced_motion
}

/// Locked <=50 ms p95 anchor sync budget for full-lyrics rendering.
pub const LYRIC_ANCHOR_SYNC_P95_BUDGET_MS: u32 = 50;

/// Desktop viewport dimensions (dp).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DesktopViewport {
    pub width_dp: u32,
    pub height_dp: u32,
}

/// Resolved desktop shell geometry for 1440×900, 1024×700, and 800×600 viewports.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DesktopLayout {
    pub viewport: DesktopViewport,
    pub sidebar_width_dp: u32,
    pub sidebar_expanded: bool,
    pub content_width_dp: u32,
    pub grid_columns: usize,
    pub dock_width_dp: u32,
    pub now_playing_artwork_pct: u8,
    pub now_playing_lyrics_pct: u8,
    pub has_overflow: bool,
}

/// Compute overflow-free desktop geometry for the given viewport width and height.
pub fn compute_desktop_layout(width_dp: u32, height_dp: u32) -> DesktopLayout {
    let sidebar_expanded = width_dp >= 1200;
    let sidebar_width_dp = if sidebar_expanded {
        SIDEBAR_EXPANDED_DP as u32
    } else {
        SIDEBAR_RAIL_DP as u32
    };
    let content_width_dp = width_dp.saturating_sub(sidebar_width_dp);
    let inset = (GRID_DESKTOP_INSET_DP as u32) * 2;
    let usable = content_width_dp.saturating_sub(inset);
    let gutter = GRID_DESKTOP_GUTTER_DP as u32;
    let tile = GRID_TILE_MIN_DP as u32;
    let raw_cols = ((usable + gutter) / (tile + gutter)) as usize;
    let grid_columns = raw_cols.clamp(1, 6);
    let dock_width_dp = width_dp.saturating_sub(32).min(1120);
    DesktopLayout {
        viewport: DesktopViewport {
            width_dp,
            height_dp,
        },
        sidebar_width_dp,
        sidebar_expanded,
        content_width_dp,
        grid_columns,
        dock_width_dp,
        now_playing_artwork_pct: NOW_PLAYING_ARTWORK_SPLIT_PCT,
        now_playing_lyrics_pct: NOW_PLAYING_LYRICS_SPLIT_PCT,
        has_overflow: sidebar_width_dp + content_width_dp > width_dp || dock_width_dp > width_dp,
    }
}

/// Full-screen Lyrics view model enforcing solid 100%-opacity InkRamp and <=50ms p95 sync budget.
#[derive(Clone, Debug, PartialEq)]
pub struct FullLyricsViewModel {
    pub lines: Vec<LyricWordLine>,
    pub active_line_index: usize,
    pub viewport_anchor_ratio: f32,
    pub manual_scroll_suspend_ms: u32,
    pub show_resume_sync: bool,
    pub anchor_sync_error_ms: u32,
}

impl FullLyricsViewModel {
    pub fn new(lines: Vec<LyricWordLine>, active_line_index: usize, anchor_sync_error_ms: u32) -> Self {
        Self {
            lines,
            active_line_index,
            viewport_anchor_ratio: LYRIC_VIEWPORT_ANCHOR_RATIO,
            manual_scroll_suspend_ms: LYRIC_MANUAL_SCROLL_SUSPEND_MS,
            show_resume_sync: false,
            anchor_sync_error_ms,
        }
    }

    pub const fn within_sync_budget(&self) -> bool {
        self.anchor_sync_error_ms <= LYRIC_ANCHOR_SYNC_P95_BUDGET_MS
    }

    pub fn all_lines_solid_and_unblurred(&self) -> bool {
        self.lines
            .iter()
            .all(|l| l.opacity == SOLID_INK_ALPHA && l.blur_dp == ZERO_BLUR_DP && !l.ink_token.starts_with('#'))
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_state_defaults_routes_and_themes_via_settings() {
        let mut state = ShellState::default();
        assert_eq!(state.route, NavRoute::Home);
        assert_eq!(state.settings_section, SettingsSection::General);
        assert!(state.sidebar_open);
        assert!(state.mini_player_visible);
        assert_eq!(state.volume_pct, 100);

        for route in [
            NavRoute::Home,
            NavRoute::Explore,
            NavRoute::Search,
            NavRoute::Library,
            NavRoute::Queue,
            NavRoute::Lyrics,
            NavRoute::NowPlaying,
            NavRoute::Settings,
        ] {
            state.navigate(route);
            assert_eq!(state.route, route);
        }

        state.open_themes();
        assert_eq!(state.route, NavRoute::Settings);
        assert_eq!(state.settings_section, SettingsSection::Themes);
    }

    #[test]
    fn volume_pct_clamps_detent_and_gain_reduction_indicator() {
        let mut state = ShellState::default();
        state.set_volume_pct(0);
        assert_eq!(state.volume_pct, 0);
        assert!(!is_volume_boosted(state.volume_pct));

        state.set_volume_pct(150);
        assert_eq!(state.volume_pct, 150);
        assert!(is_volume_boosted(state.volume_pct));
        assert_eq!(volume_boost_pct(state.volume_pct), 150);

        state.set_volume_pct(250);
        assert_eq!(state.volume_pct, 200);
        assert_eq!(volume_boost_pct(u16::MAX), 200);

        // Unity gain detent snaps ±3% around 100%.
        state.set_volume_pct_with_detent(97);
        assert_eq!(state.volume_pct, 100);
        state.set_volume_pct_with_detent(103);
        assert_eq!(state.volume_pct, 100);
        state.set_volume_pct_with_detent(104);
        assert_eq!(state.volume_pct, 104);
        state.set_volume_pct_with_detent(96);
        assert_eq!(state.volume_pct, 96);

        // Gain reduction indicator sanitizes positive/NaN values and reports active limiter.
        let gr_idle = gain_reduction_indicator(120, 0.0);
        assert!(gr_idle.is_boosted);
        assert!(!gr_idle.limiter_active);
        assert_eq!(gr_idle.reduction_db, 0.0);

        let gr_active = gain_reduction_indicator(180, -3.5);
        assert!(gr_active.is_boosted);
        assert!(gr_active.limiter_active);
        assert_eq!(gr_active.reduction_db, -3.5);

        let gr_nan = gain_reduction_indicator(100, f32::NAN);
        assert!(!gr_nan.limiter_active);
        assert_eq!(gr_nan.reduction_db, 0.0);

        let gr_pos = gain_reduction_indicator(150, 2.0);
        assert!(!gr_pos.limiter_active);
        assert_eq!(gr_pos.reduction_db, 0.0);
    }

    #[test]
    fn glass_material_table_matches_studio_spec_and_fallbacks() {
        let expected = [
            (GlassLayer::TopBar, 0.64, 0.72, 16.0),
            (GlassLayer::Sidebar, 0.72, 0.80, 18.0),
            (GlassLayer::Dock, 0.68, 0.76, 24.0),
            (GlassLayer::MiniPlayer, 0.74, 0.82, 20.0),
            (GlassLayer::Queue, 0.82, 0.88, 24.0),
            (GlassLayer::Popover, 0.84, 0.90, 20.0),
            (GlassLayer::Sheet, 0.88, 0.92, 24.0),
        ];

        for (layer, dark, light, blur) in expected {
            let spec = layer.spec();
            assert_eq!(spec.dark_alpha, dark);
            assert_eq!(spec.light_alpha, light);
            assert_eq!(spec.blur_dp, blur);
            assert_eq!(spec.specular_edge_px, 1.0);

            let resolved_dark =
                resolve_glass_material(layer, ThemePolarity::Dark, true, false, true);
            assert_eq!(resolved_dark.alpha, dark);
            assert_eq!(resolved_dark.blur_dp, blur);
            assert_eq!(resolved_dark.specular_edge_px, 1.0);

            let resolved_light =
                resolve_glass_material(layer, ThemePolarity::Light, true, false, true);
            assert_eq!(resolved_light.alpha, light);
            assert_eq!(resolved_light.blur_dp, blur);
            assert_eq!(resolved_light.specular_edge_px, 1.0);

            // Paper / glass_enabled == false disables frost and falls back to 0.90..=0.98.
            let paper = resolve_glass_material(layer, ThemePolarity::Light, true, false, false);
            assert!((0.90..=0.98).contains(&paper.alpha));
            assert_eq!(paper.blur_dp, 0.0);
            assert_eq!(paper.specular_edge_px, 1.0);

            // Reduced transparency disables blur and clamps to 0.90..=0.98.
            let reduced = resolve_glass_material(layer, ThemePolarity::Dark, true, true, true);
            assert!((0.90..=0.98).contains(&reduced.alpha));
            assert_eq!(reduced.blur_dp, 0.0);
            assert_eq!(reduced.specular_edge_px, 1.0);
        }

        // Virtual rows and album tiles MUST always stay zero blur.
        for layer in [GlassLayer::VirtualRow, GlassLayer::AlbumTile] {
            let spec = layer.spec();
            assert_eq!(spec.blur_dp, 0.0);
            let resolved = resolve_glass_material(layer, ThemePolarity::Dark, true, false, true);
            assert_eq!(resolved.blur_dp, 0.0);
            assert_eq!(resolved.alpha, 1.0);
            assert_eq!(resolved.specular_edge_px, 0.0);
        }
    }

    #[test]
    fn glass_fallback_enforces_ninety_to_ninety_eight_percent() {
        assert_eq!(glass_fallback_alpha(false, false, 0.45), 0.90);
        assert_eq!(glass_fallback_alpha(false, false, 0.94), 0.94);
        assert_eq!(glass_fallback_alpha(false, false, 1.00), 0.98);
        assert_eq!(glass_fallback_alpha(false, false, f32::NAN), 0.98);

        assert_eq!(glass_fallback_alpha(true, true, 0.50), 0.90);
        assert_eq!(glass_fallback_alpha(true, true, 0.95), 0.95);
        assert_eq!(glass_fallback_alpha(true, true, 0.99), 0.98);

        assert_eq!(glass_fallback_alpha(true, false, 0.72), 0.72);
        assert_eq!(glass_fallback_alpha(true, false, -0.1), 0.0);
        assert_eq!(glass_fallback_alpha(true, false, 1.5), 1.0);
    }

    #[test]
    fn kawarp_spec_and_motion_gate() {
        assert_eq!(KawarpSpec::STUDIO_BROWSE.gradient_mix, 0.18);
        assert_eq!(KawarpSpec::STUDIO_BROWSE.crossfade_ms, 820);

        let imm = KawarpSpec::IMMERSIVE;
        assert_eq!(imm.gradient_mix, 0.80);
        assert_eq!(imm.zoom, 1.42);
        assert_eq!(imm.warp, 0.105);
        assert_eq!(imm.saturation, 1.12);
        assert!(imm.pulse_max <= 0.030);
        assert_eq!(imm.dither, 0.70);
        assert_eq!(imm.crossfade_ms, 820);

        assert!(should_animate_kawarp(true, true, false, false));
        assert!(!should_animate_kawarp(false, true, false, false)); // paused
        assert!(!should_animate_kawarp(true, false, false, false)); // hidden
        assert!(!should_animate_kawarp(true, true, true, false)); // reduced motion
        assert!(!should_animate_kawarp(true, true, false, true)); // showing video

        assert_eq!(kawarp_crossfade_weight(0), 0.0);
        assert_eq!(kawarp_crossfade_weight(410), 0.5);
        assert_eq!(kawarp_crossfade_weight(820), 1.0);
        assert_eq!(kawarp_crossfade_weight(2000), 1.0);
    }

    #[test]
    fn layout_constants_match_design_spec() {
        assert_eq!(NOW_PLAYING_ARTWORK_SPLIT_PCT, 44);
        assert_eq!(NOW_PLAYING_LYRICS_SPLIT_PCT, 56);
        assert_eq!(
            NOW_PLAYING_ARTWORK_SPLIT_PCT + NOW_PLAYING_LYRICS_SPLIT_PCT,
            100
        );
        assert_eq!(NOW_PLAYING_MARGIN_DP, 72.0);
        assert_eq!(NOW_PLAYING_GAP_DP, 72.0);
        assert_eq!(NOW_PLAYING_ARTWORK_MAX_DP, 520.0);
        assert_eq!(NOW_PLAYING_ARTWORK_RADIUS_DP, 18.0);
        assert_eq!(NOW_PLAYING_TITLE_SIZE_DP, 26.0);
        assert_eq!(NOW_PLAYING_TITLE_LINE_HEIGHT_DP, 32.0);

        assert_eq!(DOCK_HEIGHT_DP, 84.0);
        assert_eq!(DOCK_RADIUS_DP, 22.0);
        assert_eq!(DOCK_COL_LEFT_PCT + DOCK_COL_CENTER_PCT + DOCK_COL_RIGHT_PCT, 100);
        assert_eq!(MINI_PLAYER_HEIGHT_DP, 60.0);
        assert_eq!(MINI_PLAYER_RADIUS_DP, 30.0);
        assert_eq!(MINI_PLAYER_ARTWORK_DP, 44.0);
        assert_eq!(MINI_PLAYER_PROGRESS_DP, 2.0);

        assert_eq!(SIDEBAR_EXPANDED_DP, 232.0);
        assert_eq!(SIDEBAR_RAIL_DP, 72.0);
        assert_eq!(TOP_BAR_HEIGHT_DP, 64.0);
        assert_eq!(GRID_DESKTOP_INSET_DP, 32.0);
        assert_eq!(GRID_TILE_MIN_DP, 168.0);
        assert_eq!(GRID_DESKTOP_GUTTER_DP, 20.0);
        assert_eq!(GRID_SECTION_SPACING_DP, 32.0);
        assert_eq!(GRID_MOBILE_INSET_DP, 16.0);
        assert_eq!(GRID_MOBILE_GUTTER_DP, 12.0);
        assert_eq!(GRID_MOBILE_COLUMNS, 2);

        assert_eq!(SEARCH_FIELD_HEIGHT_DP, 48.0);
        assert_eq!(SEARCH_FIELD_PAD_X_DP, 16.0);
        assert_eq!(SEARCH_DEBOUNCE_MS, 180);
    }

    #[test]
    fn search_ime_composition_and_sponsorblock_toast_behavior() {
        let mut search = SearchInputState {
            query: "प्र".to_string(),
            is_composing_ime: true,
        };
        assert_eq!(search.debounce_ms(), 180);
        assert!(!search.can_dispatch_debounce());
        assert!(!search.should_submit_on_enter());

        search.is_composing_ime = false;
        assert!(search.can_dispatch_debounce());
        assert!(search.should_submit_on_enter());

        search.query = "   ".to_string();
        assert!(!search.should_submit_on_enter());

        let mut toast = SponsorBlockUndoToast::new("seg-1", "Skipped intro", false);
        assert_eq!(toast.min_height_dp, 48.0);
        assert_eq!(toast.dock_clearance_dp, 12.0);
        assert_eq!(toast.remaining_ms, 6000);
        assert_eq!(toast.entrance_ms, 140);

        toast.hovered = true;
        toast.tick(3000);
        assert_eq!(toast.remaining_ms, 6000);
        assert!(!toast.dismissed);

        toast.hovered = false;
        toast.focused = true;
        toast.tick(2000);
        assert_eq!(toast.remaining_ms, 6000);

        toast.focused = false;
        toast.tick(2500);
        assert_eq!(toast.remaining_ms, 3500);
        assert!(toast.undo());
        assert!(toast.dismissed);
        assert!(!toast.undo());

        let mut reduced = SponsorBlockUndoToast::new("seg-2", "Skipped sponsor", true);
        assert_eq!(reduced.entrance_ms, 0);
        reduced.tick(6000);
        assert!(reduced.dismissed);
        assert!(!reduced.undo());
    }

    #[test]
    fn virtual_row_and_album_tile_have_zero_blur_and_semantic_tokens() {
        let row = VirtualRowModel::new("trk-1", "प्रभात", "Preet Artist");
        assert_eq!(row.track_id, "trk-1");
        assert_eq!(row.title, "प्रभात");
        assert_eq!(row.artist, "Preet Artist");
        assert_eq!(row.blur_dp, 0.0);
        assert_eq!(row.bg_token, "surface");
        assert_eq!(row.ink_token, "foreground");
        assert!(!row.bg_token.starts_with('#'));
        assert!(!row.ink_token.starts_with('#'));

        let tile = AlbumTileModel::new("alb-1", "सुबह", "2026");
        assert_eq!(tile.blur_dp, 0.0);
        assert_eq!(tile.bg_token, "surface");
        assert_eq!(tile.ink_token, "foreground");
        assert!(!tile.bg_token.starts_with('#'));
        assert!(!tile.ink_token.starts_with('#'));
    }

    #[test]
    fn lyric_preserves_spacing_allows_zero_before_onset_and_resolves_ink_ramp() {
        let original = "  प्रभात   की किरणें  खिलती हैं ";
        let before = LyricWordLine::from_timed_words(original, &[1000, 1500, 2000, 2600, 3100], 500, 0);
        assert_eq!(before.text, original);
        assert_eq!(before.words, vec!["प्रभात", "की", "किरणें", "खिलती", "हैं"]);
        assert_eq!(before.lit_words, 0);
        assert_eq!(before.active_word, None);
        assert_eq!(before.word_text(0), Some("प्रभात"));
        assert_eq!(before.word_text(2), Some("किरणें"));
        assert_eq!(before.opacity, 1.0);
        assert_eq!(before.blur_dp, 0.0);

        let mid = LyricWordLine::from_timed_words(original, &[1000, 1500, 2000, 2600, 3100], 2100, 0);
        assert_eq!(mid.lit_words, 3);
        assert_eq!(mid.active_word, Some(2));
        assert_eq!(mid.word_text(mid.active_word.unwrap()), Some("किरणें"));

        let clamped = LyricWordLine::from_line("एक दो", 99);
        assert_eq!(clamped.lit_words, 2);
        assert_eq!(clamped.active_word, Some(1));

        let empty = LyricWordLine::from_line("   ", 5);
        assert!(empty.words.is_empty());
        assert_eq!(empty.lit_words, 0);
        assert_eq!(empty.active_word, None);
        assert_eq!(empty.opacity, 1.0);
        assert_eq!(empty.blur_dp, 0.0);

        // Verify all 4 solid 100%-opacity InkRamp tokens.
        for (dist, expected_ramp, expected_token) in [
            (0, LyricInkRamp::Active, "ink_active"),
            (1, LyricInkRamp::Near, "ink_near"),
            (2, LyricInkRamp::Middle, "ink_middle"),
            (3, LyricInkRamp::Distant, "ink_distant"),
            (9, LyricInkRamp::Distant, "ink_distant"),
        ] {
            let line = LyricWordLine::with_lit_words("एक दो", 0, dist);
            assert_eq!(line.ink_ramp, expected_ramp);
            assert_eq!(line.ink_token, expected_token);
            assert_eq!(line.opacity, 1.0);
            assert_eq!(line.blur_dp, 0.0);
            assert!(!line.ink_token.starts_with('#'));
        }
    }

    #[test]
    fn lyric_typography_and_scroll_motion_constants() {
        assert_eq!(LYRIC_FONT_LATIN, "Inter");
        assert_eq!(LYRIC_FONT_DEVANAGARI, "Noto Sans Devanagari");
        assert_eq!(LYRIC_SIZE_DESKTOP_DP, 34.0);
        assert_eq!(LYRIC_LINE_HEIGHT_DESKTOP_DP, 44.0);
        assert_eq!(LYRIC_SIZE_MOBILE_DP, 28.0);
        assert_eq!(LYRIC_LINE_HEIGHT_MOBILE_DP, 38.0);
        assert_eq!(LYRIC_TRANSLATION_SIZE_DP, 19.0);
        assert_eq!(LYRIC_TRANSLATION_LINE_HEIGHT_DP, 28.0);
        assert_eq!(LYRIC_DEVANAGARI_MIN_LINE_HEIGHT_MULT, 1.45);
        assert!(devanagari_min_line_height_dp(34.0) >= 34.0 * 1.45);
        assert_eq!(LYRIC_VIEWPORT_ANCHOR_RATIO, 0.38);
        assert_eq!(LYRIC_SCROLL_OMEGA, 14.0);
        assert_eq!(LYRIC_MANUAL_SCROLL_SUSPEND_MS, 5000);

        assert!(!lyric_should_jump(1200.0, 800.0));
        assert!(lyric_should_jump(1201.0, 800.0));
        assert!(!lyric_should_show_resume_sync(96.0, 800.0));
        assert!(lyric_should_show_resume_sync(97.0, 800.0));
        assert!(lyric_position_immediately(true));
        assert!(!lyric_position_immediately(false));
    }

    #[test]
    fn desktop_viewports_volume_reset_and_full_lyrics_view_model() {
        let l1440 = compute_desktop_layout(1440, 900);
        assert!(l1440.sidebar_expanded);
        assert_eq!(l1440.sidebar_width_dp, 232);
        assert!(l1440.grid_columns >= 5);
        assert_eq!(l1440.now_playing_artwork_pct, 44);
        assert_eq!(l1440.now_playing_lyrics_pct, 56);
        assert!(!l1440.has_overflow);

        let l1024 = compute_desktop_layout(1024, 700);
        assert!(!l1024.sidebar_expanded);
        assert_eq!(l1024.sidebar_width_dp, 72);
        assert!(l1024.grid_columns >= 4);
        assert!(!l1024.has_overflow);

        let l800 = compute_desktop_layout(800, 600);
        assert!(!l800.sidebar_expanded);
        assert_eq!(l800.sidebar_width_dp, 72);
        assert!(l800.grid_columns >= 3);
        assert!(!l800.has_overflow);

        let mut shell = ShellState::default();
        shell.set_volume_pct(175);
        assert_eq!(shell.volume_pct, 175);
        shell.reset_volume_to_unity();
        assert_eq!(shell.volume_pct, VOLUME_REFERENCE_MARK_PCT);
        assert_eq!(shell.volume_pct, 100);

        let lyrics = FullLyricsViewModel::new(
            vec![
                LyricWordLine::with_lit_words("प्रभात की किरणें", 2, 0),
                LyricWordLine::with_lit_words("सूरज उग आया", 0, 1),
            ],
            0,
            22,
        );
        assert!(lyrics.within_sync_budget());
        assert!(lyrics.all_lines_solid_and_unblurred());
        let late = FullLyricsViewModel::new(vec![], 0, 55);
        assert!(!late.within_sync_budget());
    }
}
