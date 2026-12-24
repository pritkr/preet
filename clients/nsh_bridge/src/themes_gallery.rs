//! Pure Aeri-inspired Themes Gallery and Theme Customizer view models.
//!
//! All card colors reference semantic token keys from `clients/nsh_bridge/theme.json`
//! exclusively (zero raw hex/RGB/HSL literals). The customizer enforces strict
//! bounds—including `pulse <= 0.030`—and works uniformly across every theme.
//! Built-in themes align 1:1 with `config/appearance/themes.json` (`studio`,
//! `paper`, `nocturne`, `sleeve`) and community presets align 1:1 with
//! `config/appearance/community_themes.json`.

/// Layout and presentation metadata constants from Astra's Themes Gallery spec.
pub const CARD_GAP_DP: u16 = 16;
pub const PREVIEW_RADIUS_DP: u16 = 18;
pub const CUSTOMIZER_DRAWER_WIDTH_DP: u16 = 360;
pub const CONTROL_ROW_HEIGHT_DP: u16 = 48;

/// Origin section of a theme in the gallery.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThemeSource {
    Builtin,
    Installed,
    Community,
}

/// Filter applied to the gallery sections.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ThemeFilter {
    #[default]
    All,
    Dark,
    Light,
    Dual,
    Installed,
}

/// Action state shown on a theme card.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThemeActionState {
    Available,
    Installed,
    Active,
}

/// Appearance preference in the customizable theme options panel.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AppearanceMode {
    #[default]
    System,
    Light,
    Dark,
}

/// Background rendering mode aligned 1:1 with `config/appearance/themes.json`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum BgMode {
    Solid,
    AccentGradient,
    CoverStatic,
    CoverFullbleed,
    #[default]
    Kawarp,
}

/// Strict bounds for [`ThemeCustomizerModel`].
pub const MIX_MIN: f32 = 0.0;
pub const MIX_MAX: f32 = 1.0;
pub const ZOOM_MIN: f32 = 1.0;
pub const ZOOM_MAX: f32 = 2.0;
pub const WARP_MIN: f32 = 0.0;
pub const WARP_MAX: f32 = 0.5;
pub const SAT_MIN: f32 = 0.0;
pub const SAT_MAX: f32 = 2.0;
pub const BLUR_SIGMA_MIN: f32 = 0.0;
pub const BLUR_SIGMA_MAX: f32 = 32.0;
pub const PULSE_MIN: f32 = 0.0;
pub const PULSE_MAX: f32 = 0.030;
pub const DITHER_MIN: f32 = 0.0;
pub const DITHER_MAX: f32 = 1.0;
pub const CROSSFADE_MS_MIN: u32 = 0;
pub const CROSSFADE_MS_MAX: u32 = 2_000;
pub const DEFAULT_CROSSFADE_MS: u32 = 820;
pub const GLASS_TINT_MIN: f32 = 0.0;
pub const GLASS_TINT_MAX: f32 = 1.0;
pub const GLASS_STRENGTH_MIN: f32 = 0.0;
pub const GLASS_STRENGTH_MAX: f32 = 1.0;
pub const PALETTE_ID_MAX_LEN: usize = 48;

/// Browse-surface background settings (kept separate from Immersive).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BrowseBgSettings {
    pub bg_mode: BgMode,
    pub mix: f32,
}

impl Default for BrowseBgSettings {
    fn default() -> Self {
        // Matches Studio preset in config/appearance/themes.json.
        Self {
            bg_mode: BgMode::AccentGradient,
            mix: 0.18,
        }
    }
}

/// Immersive-surface background settings (kept separate from Browse).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ImmersiveBgSettings {
    pub bg_mode: BgMode,
    pub mix: f32,
    pub zoom: f32,
    pub warp: f32,
    pub sat: f32,
    pub blur_sigma: f32,
    pub pulse: f32,
    pub dither: f32,
    pub crossfade_ms: u32,
}

impl Default for ImmersiveBgSettings {
    fn default() -> Self {
        // Matches Studio preset in config/appearance/themes.json.
        Self {
            bg_mode: BgMode::Kawarp,
            mix: 0.80,
            zoom: 1.42,
            warp: 0.105,
            sat: 1.12,
            blur_sigma: 0.0,
            pulse: 0.030,
            dither: 0.70,
            crossfade_ms: DEFAULT_CROSSFADE_MS,
        }
    }
}

/// Which controls are interactive for a given [`BgMode`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BgModeControlEnablement {
    pub mix: bool,
    pub zoom: bool,
    pub warp: bool,
    pub sat: bool,
    pub blur_sigma: bool,
    pub pulse: bool,
    pub dither: bool,
    pub crossfade_ms: bool,
}

/// Return the enabled/disabled control flags for a single [`BgMode`].
pub const fn control_enablement_for_bg_mode(bg_mode: BgMode) -> BgModeControlEnablement {
    match bg_mode {
        BgMode::Solid => BgModeControlEnablement {
            mix: false,
            zoom: false,
            warp: false,
            sat: false,
            blur_sigma: false,
            pulse: false,
            dither: false,
            crossfade_ms: false,
        },
        BgMode::AccentGradient => BgModeControlEnablement {
            mix: true,
            zoom: false,
            warp: false,
            sat: true,
            blur_sigma: false,
            pulse: false,
            dither: true,
            crossfade_ms: true,
        },
        BgMode::CoverStatic => BgModeControlEnablement {
            mix: true,
            zoom: false,
            warp: false,
            sat: true,
            blur_sigma: true,
            pulse: false,
            dither: true,
            crossfade_ms: true,
        },
        BgMode::CoverFullbleed => BgModeControlEnablement {
            mix: true,
            zoom: true,
            warp: false,
            sat: true,
            blur_sigma: true,
            pulse: false,
            dither: true,
            crossfade_ms: true,
        },
        BgMode::Kawarp => BgModeControlEnablement {
            mix: true,
            zoom: true,
            warp: true,
            sat: true,
            blur_sigma: true,
            pulse: true,
            dither: true,
            crossfade_ms: true,
        },
    }
}

/// Control-enablement state for the full customizer drawer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CustomizerControlEnablement {
    pub browse_mix: bool,
    pub immersive: BgModeControlEnablement,
    pub glass_tint: bool,
    pub glass_strength: bool,
}

/// View model for a single theme card in Built-in, Installed, or Community sections.
/// Uses semantic token keys only—never raw color literals.
#[derive(Clone, Debug, PartialEq)]
pub struct ThemeCardModel {
    pub id: String,
    pub name: String,
    pub author: String,
    pub downloads: u64,
    pub source: ThemeSource,
    pub has_dark: bool,
    pub has_light: bool,
    pub action: ThemeActionState,
    pub card_bg_token: &'static str,
    pub ink_token: &'static str,
    pub accent_token: &'static str,
    pub preset: ThemeCustomizerModel,
}

impl ThemeCardModel {
    /// Whether this theme supports both dark and light appearances.
    pub const fn is_dual(&self) -> bool {
        self.has_dark && self.has_light
    }

    /// Human-readable appearance badge label (`Dual`, `Dark`, or `Light`).
    pub const fn mode_badge(&self) -> &'static str {
        if self.has_dark && self.has_light {
            "Dual"
        } else if self.has_dark {
            "Dark"
        } else if self.has_light {
            "Light"
        } else {
            "None"
        }
    }

    /// Whether the card should display the active checkmark indicator.
    pub const fn has_checkmark(&self) -> bool {
        matches!(self.action, ThemeActionState::Active)
    }

    /// Returns true if this card satisfies the requested [`ThemeFilter`].
    pub const fn matches_filter(&self, filter: ThemeFilter) -> bool {
        match filter {
            ThemeFilter::All => true,
            ThemeFilter::Dark => self.has_dark,
            ThemeFilter::Light => self.has_light,
            ThemeFilter::Dual => self.has_dark && self.has_light,
            ThemeFilter::Installed => {
                matches!(self.source, ThemeSource::Builtin | ThemeSource::Installed)
            }
        }
    }
}

/// Customizable theme options shared across every theme.
/// Defaults match the canonical **Studio** preset in `config/appearance/themes.json`.
#[derive(Clone, Debug, PartialEq)]
pub struct ThemeCustomizerModel {
    pub appearance: AppearanceMode,
    pub browse: BrowseBgSettings,
    pub immersive: ImmersiveBgSettings,
    pub glass_enabled: bool,
    pub glass_tint: f32,
    pub glass_strength: f32,
    pub palette_id: Option<String>,
}

impl Default for ThemeCustomizerModel {
    fn default() -> Self {
        Self {
            appearance: AppearanceMode::System,
            browse: BrowseBgSettings::default(),
            immersive: ImmersiveBgSettings::default(),
            glass_enabled: true,
            glass_tint: 0.68,
            glass_strength: 1.0,
            palette_id: None,
        }
    }
}

fn is_valid_palette_id(id: &str) -> bool {
    (1..=PALETTE_ID_MAX_LEN).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn clamp_finite(value: f32, min: f32, max: f32, fallback: f32) -> f32 {
    if value.is_finite() {
        value.clamp(min, max)
    } else {
        fallback.clamp(min, max)
    }
}

fn check_range(value: f32, min: f32, max: f32, err: &'static str) -> Result<(), &'static str> {
    if value.is_finite() && (min..=max).contains(&value) {
        Ok(())
    } else {
        Err(err)
    }
}

impl ThemeCustomizerModel {
    /// Return which drawer controls should be enabled for the current settings.
    pub const fn control_enablement(&self) -> CustomizerControlEnablement {
        CustomizerControlEnablement {
            browse_mix: !matches!(self.browse.bg_mode, BgMode::Solid),
            immersive: control_enablement_for_bg_mode(self.immersive.bg_mode),
            glass_tint: self.glass_enabled,
            glass_strength: self.glass_enabled,
        }
    }

    /// Clamp every numeric parameter in place to its valid safe range.
    /// Non-finite values (`NaN`, `±inf`) fall back to defaults.
    pub fn clamp(&mut self) {
        let d = Self::default();
        self.browse.mix = clamp_finite(self.browse.mix, MIX_MIN, MIX_MAX, d.browse.mix);
        self.immersive.mix = clamp_finite(self.immersive.mix, MIX_MIN, MIX_MAX, d.immersive.mix);
        self.immersive.zoom =
            clamp_finite(self.immersive.zoom, ZOOM_MIN, ZOOM_MAX, d.immersive.zoom);
        self.immersive.warp =
            clamp_finite(self.immersive.warp, WARP_MIN, WARP_MAX, d.immersive.warp);
        self.immersive.sat = clamp_finite(self.immersive.sat, SAT_MIN, SAT_MAX, d.immersive.sat);
        self.immersive.blur_sigma = clamp_finite(
            self.immersive.blur_sigma,
            BLUR_SIGMA_MIN,
            BLUR_SIGMA_MAX,
            d.immersive.blur_sigma,
        );
        self.immersive.pulse = clamp_finite(
            self.immersive.pulse,
            PULSE_MIN,
            PULSE_MAX,
            d.immersive.pulse,
        );
        self.immersive.dither = clamp_finite(
            self.immersive.dither,
            DITHER_MIN,
            DITHER_MAX,
            d.immersive.dither,
        );
        self.immersive.crossfade_ms = self
            .immersive
            .crossfade_ms
            .clamp(CROSSFADE_MS_MIN, CROSSFADE_MS_MAX);
        self.glass_tint = clamp_finite(
            self.glass_tint,
            GLASS_TINT_MIN,
            GLASS_TINT_MAX,
            d.glass_tint,
        );
        self.glass_strength = clamp_finite(
            self.glass_strength,
            GLASS_STRENGTH_MIN,
            GLASS_STRENGTH_MAX,
            d.glass_strength,
        );
    }

    /// Return a clamped copy of this customizer model.
    pub fn clamped(mut self) -> Self {
        self.clamp();
        self
    }

    /// Strictly validate all numeric ranges and `palette_id`.
    pub fn validate(&self) -> Result<(), &'static str> {
        check_range(
            self.browse.mix,
            MIX_MIN,
            MIX_MAX,
            "browse.mix must be in 0.0..=1.0",
        )?;
        check_range(
            self.immersive.mix,
            MIX_MIN,
            MIX_MAX,
            "immersive.mix must be in 0.0..=1.0",
        )?;
        check_range(
            self.immersive.zoom,
            ZOOM_MIN,
            ZOOM_MAX,
            "zoom must be in 1.0..=2.0",
        )?;
        check_range(
            self.immersive.warp,
            WARP_MIN,
            WARP_MAX,
            "warp must be in 0.0..=0.5",
        )?;
        check_range(
            self.immersive.sat,
            SAT_MIN,
            SAT_MAX,
            "sat must be in 0.0..=2.0",
        )?;
        check_range(
            self.immersive.blur_sigma,
            BLUR_SIGMA_MIN,
            BLUR_SIGMA_MAX,
            "blur_sigma must be in 0.0..=32.0",
        )?;
        check_range(
            self.immersive.pulse,
            PULSE_MIN,
            PULSE_MAX,
            "pulse must be in 0.0..=0.030",
        )?;
        check_range(
            self.immersive.dither,
            DITHER_MIN,
            DITHER_MAX,
            "dither must be in 0.0..=1.0",
        )?;
        if !(CROSSFADE_MS_MIN..=CROSSFADE_MS_MAX).contains(&self.immersive.crossfade_ms) {
            return Err("crossfade_ms must be in 0..=2000");
        }
        check_range(
            self.glass_tint,
            GLASS_TINT_MIN,
            GLASS_TINT_MAX,
            "glass_tint must be in 0.0..=1.0",
        )?;
        check_range(
            self.glass_strength,
            GLASS_STRENGTH_MIN,
            GLASS_STRENGTH_MAX,
            "glass_strength must be in 0.0..=1.0",
        )?;
        if let Some(ref palette_id) = self.palette_id {
            if !is_valid_palette_id(palette_id) {
                return Err("palette_id must be 1..=48 chars of [a-z0-9_-]");
            }
        }
        Ok(())
    }
}

/// Complete Themes Gallery state (catalog + active preset + draft/applied customizer).
#[derive(Clone, Debug, PartialEq)]
pub struct ThemesGalleryModel {
    pub active_theme_id: String,
    pub themes: Vec<ThemeCardModel>,
    pub customizer: ThemeCustomizerModel,
    pub applied_customizer: ThemeCustomizerModel,
}

impl ThemesGalleryModel {
    /// Default gallery seeded with the 4 canonical built-in themes from
    /// `config/appearance/themes.json` (`studio`, `paper`, `nocturne`, `sleeve`)
    /// and the 6 community presets from `config/appearance/community_themes.json`.
    /// All color tokens come from `theme.json`.
    pub fn default_gallery() -> Self {
        let studio_preset = ThemeCustomizerModel::default();
        Self {
            active_theme_id: "studio".to_string(),
            themes: vec![
                ThemeCardModel {
                    id: "studio".to_string(),
                    name: "Studio".to_string(),
                    author: "Preet".to_string(),
                    downloads: 0,
                    source: ThemeSource::Builtin,
                    has_dark: true,
                    has_light: true,
                    action: ThemeActionState::Active,
                    card_bg_token: "card",
                    ink_token: "card-foreground",
                    accent_token: "accent_vivid",
                    preset: studio_preset.clone(),
                },
                ThemeCardModel {
                    id: "paper".to_string(),
                    name: "Paper".to_string(),
                    author: "Preet".to_string(),
                    downloads: 0,
                    source: ThemeSource::Builtin,
                    has_dark: false,
                    has_light: true,
                    action: ThemeActionState::Installed,
                    card_bg_token: "surface",
                    ink_token: "foreground",
                    accent_token: "primary",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::Light,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::Solid,
                            mix: 0.0,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::CoverStatic,
                            mix: 0.32,
                            zoom: 1.0,
                            warp: 0.0,
                            sat: 0.78,
                            blur_sigma: 7.0,
                            pulse: 0.0,
                            dither: 0.0,
                            crossfade_ms: DEFAULT_CROSSFADE_MS,
                        },
                        glass_enabled: false,
                        glass_tint: 0.96,
                        glass_strength: 0.0,
                        palette_id: None,
                    },
                },
                ThemeCardModel {
                    id: "nocturne".to_string(),
                    name: "Nocturne".to_string(),
                    author: "Preet".to_string(),
                    downloads: 0,
                    source: ThemeSource::Builtin,
                    has_dark: true,
                    has_light: false,
                    action: ThemeActionState::Installed,
                    card_bg_token: "elevated",
                    ink_token: "foreground",
                    accent_token: "focus",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::Dark,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::Solid,
                            mix: 0.0,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::AccentGradient,
                            mix: 0.38,
                            zoom: 1.0,
                            warp: 0.0,
                            sat: 1.0,
                            blur_sigma: 0.0,
                            pulse: 0.0,
                            dither: 0.0,
                            crossfade_ms: DEFAULT_CROSSFADE_MS,
                        },
                        glass_enabled: true,
                        glass_tint: 0.81,
                        glass_strength: 0.60,
                        palette_id: None,
                    },
                },
                ThemeCardModel {
                    id: "sleeve".to_string(),
                    name: "Sleeve".to_string(),
                    author: "Preet".to_string(),
                    downloads: 0,
                    source: ThemeSource::Builtin,
                    has_dark: true,
                    has_light: true,
                    action: ThemeActionState::Installed,
                    card_bg_token: "popover",
                    ink_token: "popover-foreground",
                    accent_token: "ring",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::System,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::CoverStatic,
                            mix: 0.12,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::CoverFullbleed,
                            mix: 0.66,
                            zoom: 1.08,
                            warp: 0.0,
                            sat: 1.0,
                            blur_sigma: 2.5,
                            pulse: 0.0,
                            dither: 0.0,
                            crossfade_ms: DEFAULT_CROSSFADE_MS,
                        },
                        glass_enabled: true,
                        glass_tint: 0.73,
                        glass_strength: 0.90,
                        palette_id: None,
                    },
                },
                ThemeCardModel {
                    id: "dynamic-bg".to_string(),
                    name: "Dynamic BG".to_string(),
                    author: "ytm-community".to_string(),
                    downloads: 18_420,
                    source: ThemeSource::Community,
                    has_dark: true,
                    has_light: true,
                    action: ThemeActionState::Available,
                    card_bg_token: "card",
                    ink_token: "card-foreground",
                    accent_token: "accent_vivid",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::System,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::AccentGradient,
                            mix: 0.22,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::Kawarp,
                            mix: 0.84,
                            zoom: 1.38,
                            warp: 0.12,
                            sat: 1.15,
                            blur_sigma: 0.0,
                            pulse: 0.025,
                            dither: 0.72,
                            crossfade_ms: 900,
                        },
                        glass_enabled: true,
                        glass_tint: 0.66,
                        glass_strength: 0.85,
                        palette_id: Some("cobalt".to_string()),
                    },
                },
                ThemeCardModel {
                    id: "grayspin".to_string(),
                    name: "Grayspin".to_string(),
                    author: "aeri-themes".to_string(),
                    downloads: 12_950,
                    source: ThemeSource::Community,
                    has_dark: true,
                    has_light: false,
                    action: ThemeActionState::Available,
                    card_bg_token: "surface",
                    ink_token: "foreground",
                    accent_token: "focus",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::Dark,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::Solid,
                            mix: 0.0,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::CoverStatic,
                            mix: 0.45,
                            zoom: 1.04,
                            warp: 0.0,
                            sat: 0.18,
                            blur_sigma: 12.0,
                            pulse: 0.0,
                            dither: 0.45,
                            crossfade_ms: 600,
                        },
                        glass_enabled: true,
                        glass_tint: 0.84,
                        glass_strength: 0.55,
                        palette_id: Some("graphite".to_string()),
                    },
                },
                ThemeCardModel {
                    id: "annie".to_string(),
                    name: "Annie".to_string(),
                    author: "aeri-themes".to_string(),
                    downloads: 15_310,
                    source: ThemeSource::Community,
                    has_dark: true,
                    has_light: true,
                    action: ThemeActionState::Available,
                    card_bg_token: "card",
                    ink_token: "card-foreground",
                    accent_token: "accent_vivid",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::Dark,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::CoverStatic,
                            mix: 0.14,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::CoverFullbleed,
                            mix: 0.70,
                            zoom: 1.12,
                            warp: 0.04,
                            sat: 1.08,
                            blur_sigma: 4.0,
                            pulse: 0.018,
                            dither: 0.55,
                            crossfade_ms: 750,
                        },
                        glass_enabled: true,
                        glass_tint: 0.72,
                        glass_strength: 0.78,
                        palette_id: Some("garnet".to_string()),
                    },
                },
                ThemeCardModel {
                    id: "frotia".to_string(),
                    name: "Frotia".to_string(),
                    author: "ytm-community".to_string(),
                    downloads: 9_840,
                    source: ThemeSource::Community,
                    has_dark: false,
                    has_light: true,
                    action: ThemeActionState::Available,
                    card_bg_token: "popover",
                    ink_token: "popover-foreground",
                    accent_token: "primary",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::Light,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::AccentGradient,
                            mix: 0.16,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::AccentGradient,
                            mix: 0.42,
                            zoom: 1.0,
                            warp: 0.0,
                            sat: 0.92,
                            blur_sigma: 8.0,
                            pulse: 0.0,
                            dither: 0.35,
                            crossfade_ms: 650,
                        },
                        glass_enabled: true,
                        glass_tint: 0.88,
                        glass_strength: 0.70,
                        palette_id: Some("atlantic".to_string()),
                    },
                },
                ThemeCardModel {
                    id: "everforest-dark".to_string(),
                    name: "Everforest Dark".to_string(),
                    author: "sainnhe-port".to_string(),
                    downloads: 14_180,
                    source: ThemeSource::Community,
                    has_dark: true,
                    has_light: false,
                    action: ThemeActionState::Available,
                    card_bg_token: "surface",
                    ink_token: "foreground",
                    accent_token: "focus",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::Dark,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::Solid,
                            mix: 0.0,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::Kawarp,
                            mix: 0.56,
                            zoom: 1.24,
                            warp: 0.075,
                            sat: 0.88,
                            blur_sigma: 2.0,
                            pulse: 0.012,
                            dither: 0.60,
                            crossfade_ms: 800,
                        },
                        glass_enabled: true,
                        glass_tint: 0.82,
                        glass_strength: 0.62,
                        palette_id: Some("olive".to_string()),
                    },
                },
                ThemeCardModel {
                    id: "daylight-paper".to_string(),
                    name: "Daylight Paper".to_string(),
                    author: "preet-community".to_string(),
                    downloads: 7_630,
                    source: ThemeSource::Community,
                    has_dark: false,
                    has_light: true,
                    action: ThemeActionState::Available,
                    card_bg_token: "popover",
                    ink_token: "popover-foreground",
                    accent_token: "primary",
                    preset: ThemeCustomizerModel {
                        appearance: AppearanceMode::Light,
                        browse: BrowseBgSettings {
                            bg_mode: BgMode::Solid,
                            mix: 0.0,
                        },
                        immersive: ImmersiveBgSettings {
                            bg_mode: BgMode::CoverStatic,
                            mix: 0.28,
                            zoom: 1.0,
                            warp: 0.0,
                            sat: 0.80,
                            blur_sigma: 6.0,
                            pulse: 0.0,
                            dither: 0.25,
                            crossfade_ms: 500,
                        },
                        glass_enabled: false,
                        glass_tint: 0.96,
                        glass_strength: 0.0,
                        palette_id: Some("terracotta".to_string()),
                    },
                },
            ],
            customizer: studio_preset.clone(),
            applied_customizer: studio_preset,
        }
    }

    /// Return `(builtin, installed, community)` sections filtered by `filter`,
    /// with card action states resolved against `active_id`.
    pub fn sections(
        &self,
        active_id: &str,
        filter: ThemeFilter,
    ) -> (
        Vec<ThemeCardModel>,
        Vec<ThemeCardModel>,
        Vec<ThemeCardModel>,
    ) {
        let mut builtin = Vec::new();
        let mut installed = Vec::new();
        let mut community = Vec::new();

        for theme in &self.themes {
            if !theme.matches_filter(filter) {
                continue;
            }
            let mut card = theme.clone();
            card.action = if card.id == active_id {
                ThemeActionState::Active
            } else {
                match card.source {
                    ThemeSource::Builtin | ThemeSource::Installed => ThemeActionState::Installed,
                    ThemeSource::Community => ThemeActionState::Available,
                }
            };

            match card.source {
                ThemeSource::Builtin => builtin.push(card),
                ThemeSource::Installed => installed.push(card),
                ThemeSource::Community => community.push(card),
            }
        }

        (builtin, installed, community)
    }

    /// Install a community theme into the Installed section.
    pub fn install(&mut self, theme_id: &str) -> Result<(), &'static str> {
        let theme = self
            .themes
            .iter_mut()
            .find(|t| t.id == theme_id)
            .ok_or("theme not found")?;

        if theme.source == ThemeSource::Community {
            theme.source = ThemeSource::Installed;
            if theme.action != ThemeActionState::Active {
                theme.action = ThemeActionState::Installed;
            }
        }
        Ok(())
    }

    /// Activate an already installed or built-in theme and synchronize the
    /// customizer controls from that preset's Browse and Immersive settings.
    pub fn activate(&mut self, theme_id: &str) -> Result<(), &'static str> {
        let target_idx = self
            .themes
            .iter()
            .position(|t| t.id == theme_id)
            .ok_or("theme not found")?;

        if self.themes[target_idx].source == ThemeSource::Community {
            return Err("theme must be installed before activating");
        }

        for (idx, theme) in self.themes.iter_mut().enumerate() {
            if idx == target_idx {
                theme.action = ThemeActionState::Active;
            } else {
                theme.action = match theme.source {
                    ThemeSource::Builtin | ThemeSource::Installed => ThemeActionState::Installed,
                    ThemeSource::Community => ThemeActionState::Available,
                };
            }
        }

        let preset = self.themes[target_idx].preset.clone().clamped();
        self.active_theme_id = self.themes[target_idx].id.clone();
        self.customizer = preset.clone();
        self.applied_customizer = preset;
        Ok(())
    }

    /// Reset draft customizer controls to the active theme's canonical preset.
    pub fn reset_to_active_preset(&mut self) -> Result<(), &'static str> {
        let active = self
            .themes
            .iter()
            .find(|t| t.id == self.active_theme_id)
            .ok_or("active theme not found")?;
        self.customizer = active.preset.clone().clamped();
        Ok(())
    }

    /// Validate and commit the current draft customizer settings.
    pub fn apply(&mut self) -> Result<ThemeCustomizerModel, &'static str> {
        self.customizer.validate()?;
        self.applied_customizer = self.customizer.clone();
        Ok(self.applied_customizer.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn is_raw_color_literal(token: &str) -> bool {
        let lower = token.to_ascii_lowercase();
        lower.starts_with('#')
            || lower.contains("rgb(")
            || lower.contains("rgba(")
            || lower.contains("hsl(")
            || lower.contains("oklch(")
    }

    #[test]
    fn layout_constants_match_astra_spec() {
        assert_eq!(CARD_GAP_DP, 16);
        assert_eq!(PREVIEW_RADIUS_DP, 18);
        assert_eq!(CUSTOMIZER_DRAWER_WIDTH_DP, 360);
        assert_eq!(CONTROL_ROW_HEIGHT_DP, 48);
        assert_eq!(PULSE_MAX, 0.030);
    }

    #[test]
    fn builtin_themes_match_themes_json_canonically() {
        let gallery = ThemesGalleryModel::default_gallery();
        let (builtin, installed, community) = gallery.sections("studio", ThemeFilter::All);

        assert_eq!(builtin.len(), 4);
        assert!(installed.is_empty());
        assert_eq!(community.len(), 6);

        let studio = &builtin[0];
        assert_eq!(studio.id, "studio");
        assert_eq!(studio.name, "Studio");
        assert_eq!(studio.action, ThemeActionState::Active);
        assert!(studio.has_checkmark());
        assert_eq!(studio.preset.appearance, AppearanceMode::System);
        assert_eq!(studio.preset.browse.bg_mode, BgMode::AccentGradient);
        assert_eq!(studio.preset.browse.mix, 0.18);
        assert_eq!(studio.preset.immersive.bg_mode, BgMode::Kawarp);
        assert_eq!(studio.preset.immersive.mix, 0.80);
        assert_eq!(studio.preset.immersive.zoom, 1.42);
        assert_eq!(studio.preset.immersive.warp, 0.105);
        assert_eq!(studio.preset.immersive.sat, 1.12);
        assert_eq!(studio.preset.immersive.pulse, 0.030);
        assert_eq!(studio.preset.immersive.dither, 0.70);
        assert_eq!(studio.preset.immersive.crossfade_ms, 820);
        assert!(studio.preset.glass_enabled);
        assert_eq!(studio.preset.glass_tint, 0.68);

        let paper = &builtin[1];
        assert_eq!(paper.id, "paper");
        assert_eq!(paper.name, "Paper");
        assert_eq!(paper.preset.appearance, AppearanceMode::Light);
        assert_eq!(paper.preset.browse.bg_mode, BgMode::Solid);
        assert_eq!(paper.preset.immersive.bg_mode, BgMode::CoverStatic);
        assert_eq!(paper.preset.immersive.mix, 0.32);
        assert_eq!(paper.preset.immersive.blur_sigma, 7.0);
        assert_eq!(paper.preset.immersive.sat, 0.78);
        assert!(!paper.preset.glass_enabled);
        assert_eq!(paper.preset.glass_tint, 0.96);

        let nocturne = &builtin[2];
        assert_eq!(nocturne.id, "nocturne");
        assert_eq!(nocturne.name, "Nocturne");
        assert_eq!(nocturne.preset.appearance, AppearanceMode::Dark);
        assert_eq!(nocturne.preset.browse.bg_mode, BgMode::Solid);
        assert_eq!(nocturne.preset.immersive.bg_mode, BgMode::AccentGradient);
        assert_eq!(nocturne.preset.immersive.mix, 0.38);
        assert!(nocturne.preset.glass_enabled);
        assert_eq!(nocturne.preset.glass_strength, 0.60);
        assert_eq!(nocturne.preset.glass_tint, 0.81);

        let sleeve = &builtin[3];
        assert_eq!(sleeve.id, "sleeve");
        assert_eq!(sleeve.name, "Sleeve");
        assert_eq!(sleeve.preset.appearance, AppearanceMode::System);
        assert_eq!(sleeve.preset.browse.bg_mode, BgMode::CoverStatic);
        assert_eq!(sleeve.preset.browse.mix, 0.12);
        assert_eq!(sleeve.preset.immersive.bg_mode, BgMode::CoverFullbleed);
        assert_eq!(sleeve.preset.immersive.mix, 0.66);
        assert_eq!(sleeve.preset.immersive.blur_sigma, 2.5);
        assert_eq!(sleeve.preset.immersive.zoom, 1.08);
        assert!(sleeve.preset.glass_enabled);
        assert_eq!(sleeve.preset.glass_strength, 0.90);
        assert_eq!(sleeve.preset.glass_tint, 0.73);
    }

    #[test]
    fn filters_dark_light_dual_and_installed() {
        let gallery = ThemesGalleryModel::default_gallery();

        let (b_dark, i_dark, c_dark) = gallery.sections("studio", ThemeFilter::Dark);
        assert!(b_dark
            .iter()
            .chain(i_dark.iter())
            .chain(c_dark.iter())
            .all(|c| c.has_dark));
        assert_eq!(b_dark.len(), 3);
        assert!(i_dark.is_empty());
        assert_eq!(c_dark.len(), 4);

        let (b_light, i_light, c_light) = gallery.sections("studio", ThemeFilter::Light);
        assert!(b_light
            .iter()
            .chain(i_light.iter())
            .chain(c_light.iter())
            .all(|c| c.has_light));
        assert_eq!(b_light.len(), 3);
        assert!(i_light.is_empty());
        assert_eq!(c_light.len(), 4);

        let (b_dual, i_dual, c_dual) = gallery.sections("studio", ThemeFilter::Dual);
        assert!(b_dual
            .iter()
            .chain(i_dual.iter())
            .chain(c_dual.iter())
            .all(ThemeCardModel::is_dual));
        assert_eq!(b_dual.len(), 2);
        assert!(i_dual.is_empty());
        assert_eq!(c_dual.len(), 2);

        let (b_inst, i_inst, c_inst) = gallery.sections("studio", ThemeFilter::Installed);
        assert_eq!(b_inst.len(), 4);
        assert!(i_inst.is_empty());
        assert!(c_inst.is_empty());
    }

    #[test]
    fn install_then_activate_syncs_customizer_from_preset() {
        let mut gallery = ThemesGalleryModel::default_gallery();

        assert_eq!(
            gallery.activate("dynamic-bg"),
            Err("theme must be installed before activating")
        );
        assert_eq!(gallery.install("missing-theme"), Err("theme not found"));

        gallery.install("dynamic-bg").expect("install succeeds");
        let (_, installed, community) = gallery.sections("studio", ThemeFilter::All);
        assert!(installed
            .iter()
            .any(|c| c.id == "dynamic-bg" && c.action == ThemeActionState::Installed));
        assert!(community.iter().all(|c| c.id != "dynamic-bg"));

        gallery.activate("dynamic-bg").expect("activate succeeds");
        assert_eq!(gallery.active_theme_id, "dynamic-bg");
        assert_eq!(gallery.customizer.browse.bg_mode, BgMode::AccentGradient);
        assert_eq!(gallery.customizer.browse.mix, 0.22);
        assert_eq!(gallery.customizer.immersive.bg_mode, BgMode::Kawarp);
        assert_eq!(gallery.customizer.immersive.mix, 0.84);
        assert_eq!(gallery.customizer.immersive.zoom, 1.38);
        assert_eq!(gallery.customizer.immersive.warp, 0.12);
        assert_eq!(gallery.customizer.immersive.sat, 1.15);
        assert_eq!(gallery.customizer.immersive.pulse, 0.025);
        assert_eq!(gallery.customizer.immersive.dither, 0.72);
        assert_eq!(gallery.customizer.immersive.crossfade_ms, 900);
        assert_eq!(gallery.customizer.palette_id.as_deref(), Some("cobalt"));
        assert_eq!(gallery.applied_customizer, gallery.customizer);

        let (builtin, installed, _) = gallery.sections("dynamic-bg", ThemeFilter::All);
        assert!(builtin
            .iter()
            .all(|c| c.action == ThemeActionState::Installed));
        let dynamic_bg = installed
            .iter()
            .find(|c| c.id == "dynamic-bg")
            .expect("dynamic-bg present");
        assert_eq!(dynamic_bg.action, ThemeActionState::Active);
        assert!(dynamic_bg.has_checkmark());
    }

    #[test]
    fn activate_replaces_stale_values_and_reset_apply_work() {
        let mut gallery = ThemesGalleryModel::default_gallery();

        // Dirty draft customizer on Studio.
        gallery.customizer.browse.mix = 0.99;
        gallery.customizer.immersive.warp = 0.45;
        gallery.customizer.immersive.pulse = 0.011;
        gallery.customizer.glass_tint = 0.20;

        // Apply commits valid draft.
        let applied = gallery.apply().expect("valid draft applies");
        assert_eq!(applied.browse.mix, 0.99);
        assert_eq!(gallery.applied_customizer.immersive.warp, 0.45);

        // Invalid draft cannot be applied.
        gallery.customizer.immersive.pulse = 0.031;
        assert_eq!(gallery.apply(), Err("pulse must be in 0.0..=0.030"));
        assert_eq!(gallery.applied_customizer.immersive.warp, 0.45);

        // Reset restores Studio preset.
        gallery
            .reset_to_active_preset()
            .expect("reset succeeds");
        assert_eq!(gallery.customizer, ThemeCustomizerModel::default());

        // Switching to Paper overwrites both Browse and Immersive with Paper's settings.
        gallery.activate("paper").expect("activate paper");
        assert_eq!(gallery.active_theme_id, "paper");
        assert_eq!(gallery.customizer.appearance, AppearanceMode::Light);
        assert_eq!(gallery.customizer.browse.bg_mode, BgMode::Solid);
        assert_eq!(gallery.customizer.browse.mix, 0.0);
        assert_eq!(gallery.customizer.immersive.bg_mode, BgMode::CoverStatic);
        assert_eq!(gallery.customizer.immersive.mix, 0.32);
        assert_eq!(gallery.customizer.immersive.blur_sigma, 7.0);
        assert_eq!(gallery.customizer.immersive.sat, 0.78);
        assert_eq!(gallery.customizer.immersive.warp, 0.0);
        assert_eq!(gallery.customizer.immersive.pulse, 0.0);
        assert!(!gallery.customizer.glass_enabled);
        assert_eq!(gallery.applied_customizer, gallery.customizer);
    }

    #[test]
    fn control_enablement_disables_irrelevant_controls_by_bg_mode() {
        let solid = control_enablement_for_bg_mode(BgMode::Solid);
        assert!(!solid.mix);
        assert!(!solid.zoom);
        assert!(!solid.warp);
        assert!(!solid.sat);
        assert!(!solid.blur_sigma);
        assert!(!solid.pulse);
        assert!(!solid.dither);
        assert!(!solid.crossfade_ms);

        let accent = control_enablement_for_bg_mode(BgMode::AccentGradient);
        assert!(accent.mix);
        assert!(!accent.zoom);
        assert!(!accent.warp);
        assert!(accent.sat);
        assert!(!accent.blur_sigma);
        assert!(!accent.pulse);
        assert!(accent.dither);
        assert!(accent.crossfade_ms);

        let cover_static = control_enablement_for_bg_mode(BgMode::CoverStatic);
        assert!(cover_static.mix);
        assert!(!cover_static.zoom);
        assert!(!cover_static.warp);
        assert!(cover_static.sat);
        assert!(cover_static.blur_sigma);
        assert!(!cover_static.pulse);
        assert!(cover_static.dither);
        assert!(cover_static.crossfade_ms);

        let fullbleed = control_enablement_for_bg_mode(BgMode::CoverFullbleed);
        assert!(fullbleed.mix);
        assert!(fullbleed.zoom);
        assert!(!fullbleed.warp);
        assert!(fullbleed.sat);
        assert!(fullbleed.blur_sigma);
        assert!(!fullbleed.pulse);
        assert!(fullbleed.dither);
        assert!(fullbleed.crossfade_ms);

        let kawarp = control_enablement_for_bg_mode(BgMode::Kawarp);
        assert!(kawarp.mix);
        assert!(kawarp.zoom);
        assert!(kawarp.warp);
        assert!(kawarp.sat);
        assert!(kawarp.blur_sigma);
        assert!(kawarp.pulse);
        assert!(kawarp.dither);
        assert!(kawarp.crossfade_ms);

        let mut gallery = ThemesGalleryModel::default_gallery();
        let studio_en = gallery.customizer.control_enablement();
        assert!(studio_en.browse_mix);
        assert!(studio_en.immersive.warp);
        assert!(studio_en.glass_tint);
        assert!(studio_en.glass_strength);

        gallery.activate("paper").expect("activate paper");
        let paper_en = gallery.customizer.control_enablement();
        assert!(!paper_en.browse_mix);
        assert!(!paper_en.immersive.zoom);
        assert!(!paper_en.immersive.warp);
        assert!(!paper_en.immersive.pulse);
        assert!(paper_en.immersive.blur_sigma);
        assert!(!paper_en.glass_tint);
        assert!(!paper_en.glass_strength);
    }

    #[test]
    fn customizer_defaults_match_studio_and_validate_bounds_including_pulse() {
        let default_model = ThemeCustomizerModel::default();
        assert_eq!(default_model.appearance, AppearanceMode::System);
        assert_eq!(default_model.browse.bg_mode, BgMode::AccentGradient);
        assert_eq!(default_model.browse.mix, 0.18);
        assert_eq!(default_model.immersive.bg_mode, BgMode::Kawarp);
        assert_eq!(default_model.immersive.mix, 0.80);
        assert_eq!(default_model.immersive.zoom, 1.42);
        assert_eq!(default_model.immersive.warp, 0.105);
        assert_eq!(default_model.immersive.sat, 1.12);
        assert_eq!(default_model.immersive.pulse, 0.030);
        assert_eq!(default_model.immersive.dither, 0.70);
        assert_eq!(default_model.immersive.crossfade_ms, 820);
        assert!(default_model.palette_id.is_none());
        assert!(default_model.validate().is_ok());

        let mut extreme = ThemeCustomizerModel {
            appearance: AppearanceMode::Dark,
            browse: BrowseBgSettings {
                bg_mode: BgMode::CoverStatic,
                mix: -0.2,
            },
            immersive: ImmersiveBgSettings {
                bg_mode: BgMode::Kawarp,
                mix: 2.5,
                zoom: 0.4,
                warp: 1.2,
                sat: -0.5,
                blur_sigma: 99.0,
                pulse: 0.25,
                dither: 1.5,
                crossfade_ms: 9_999,
            },
            glass_enabled: true,
            glass_tint: f32::NAN,
            glass_strength: f32::INFINITY,
            palette_id: Some("editorial_midnight-1".to_string()),
        };
        assert!(extreme.validate().is_err());

        extreme.clamp();
        assert_eq!(extreme.browse.mix, 0.0);
        assert_eq!(extreme.immersive.mix, 1.0);
        assert_eq!(extreme.immersive.zoom, 1.0);
        assert_eq!(extreme.immersive.warp, 0.5);
        assert_eq!(extreme.immersive.sat, 0.0);
        assert_eq!(extreme.immersive.blur_sigma, 32.0);
        assert_eq!(extreme.immersive.pulse, PULSE_MAX);
        assert_eq!(extreme.immersive.pulse, 0.030);
        assert_eq!(extreme.immersive.dither, 1.0);
        assert_eq!(extreme.immersive.crossfade_ms, CROSSFADE_MS_MAX);
        assert_eq!(
            extreme.glass_tint,
            ThemeCustomizerModel::default().glass_tint
        );
        assert_eq!(
            extreme.glass_strength,
            ThemeCustomizerModel::default().glass_strength
        );
        assert!(extreme.validate().is_ok());

        let mut bad_pulse = ThemeCustomizerModel::default();
        bad_pulse.immersive.pulse = 0.031;
        assert_eq!(bad_pulse.validate(), Err("pulse must be in 0.0..=0.030"));

        for invalid in [
            "",
            "   ",
            "#fff",
            "rgb(1,2,3)",
            "UpperCase",
            "has space",
            "a".repeat(PALETTE_ID_MAX_LEN + 1).as_str(),
        ] {
            let mut bad_palette = ThemeCustomizerModel::default();
            bad_palette.palette_id = Some(invalid.to_string());
            assert_eq!(
                bad_palette.validate(),
                Err("palette_id must be 1..=48 chars of [a-z0-9_-]"),
                "expected invalid palette_id for {invalid:?}"
            );
        }

        let mut max_len_palette = ThemeCustomizerModel::default();
        max_len_palette.palette_id = Some("a".repeat(PALETTE_ID_MAX_LEN));
        assert!(max_len_palette.validate().is_ok());
    }

    #[test]
    fn community_presets_match_canonical_catalog() {
        let gallery = ThemesGalleryModel::default_gallery();
        let (_, _, community) = gallery.sections("studio", ThemeFilter::All);
        let canonical = [
            (
                "dynamic-bg",
                "Dynamic BG",
                "ytm-community",
                18_420,
                true,
                true,
            ),
            ("grayspin", "Grayspin", "aeri-themes", 12_950, true, false),
            ("annie", "Annie", "aeri-themes", 15_310, true, true),
            ("frotia", "Frotia", "ytm-community", 9_840, false, true),
            (
                "everforest-dark",
                "Everforest Dark",
                "sainnhe-port",
                14_180,
                true,
                false,
            ),
            (
                "daylight-paper",
                "Daylight Paper",
                "preet-community",
                7_630,
                false,
                true,
            ),
        ];

        assert_eq!(community.len(), canonical.len());
        for (card, (id, name, author, downloads, has_dark, has_light)) in
            community.iter().zip(canonical.iter())
        {
            assert_eq!(card.id, *id);
            assert_eq!(card.name, *name);
            assert_eq!(card.author, *author);
            assert_eq!(card.downloads, *downloads);
            assert_eq!(card.has_dark, *has_dark);
            assert_eq!(card.has_light, *has_light);
        }
    }

    #[test]
    fn gallery_cards_use_only_semantic_tokens_and_valid_badges() {
        let gallery = ThemesGalleryModel::default_gallery();
        for card in &gallery.themes {
            assert!(!is_raw_color_literal(card.card_bg_token));
            assert!(!is_raw_color_literal(card.ink_token));
            assert!(!is_raw_color_literal(card.accent_token));
            assert!(!card.card_bg_token.is_empty());
            assert!(!card.ink_token.is_empty());
            assert!(!card.accent_token.is_empty());
            assert!(matches!(card.mode_badge(), "Dual" | "Dark" | "Light"));
        }
    }
}
