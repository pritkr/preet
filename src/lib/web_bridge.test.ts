import test from "node:test";
import assert from "node:assert/strict";
import {
  computeLyricView,
  createInitialState,
  getActiveTrack,
  reduceState,
  resolveAppTheme,
} from "../../clients/nsh_desktop/src/state";
import { verifySolidInkContrast } from "../../clients/nsh_desktop/src/themes";
import {
  buildArtworkGradient,
  buildThemeCssVariables,
  countOfflineStorage,
  filterLocalLibrary,
} from "./web_bridge";

test("theme CSS variable mapping preserves zero blur for Paper matte and opaque fallback", () => {
  const initial = createInitialState();
  const studioTheme = resolveAppTheme(initial);
  const studioVars = buildThemeCssVariables(studioTheme);
  assert.equal(studioVars["--preet-glass-dock-blur"], "24px");
  assert.equal(verifySolidInkContrast(studioTheme.tokens).ok, true);

  const paperState = reduceState(initial, { type: "SELECT_THEME", themeId: "paper" });
  const paperTheme = resolveAppTheme(paperState);
  const paperVars = buildThemeCssVariables(paperTheme);
  assert.equal(paperVars["--preet-glass-dock-blur"], "0px");
  assert.equal(paperVars["--preet-glass-sidebar-blur"], "0px");
  assert.equal(verifySolidInkContrast(paperTheme.tokens).ok, true);

  const opaqueState = reduceState(initial, { type: "TOGGLE_OPAQUE_FALLBACK", value: true });
  const opaqueTheme = resolveAppTheme(opaqueState);
  const opaqueVars = buildThemeCssVariables(opaqueTheme);
  assert.equal(opaqueVars["--preet-glass-dock-blur"], "0px");
});

test("0-200% boost safety modal gates crossing 150% and clamps on device switch", () => {
  let state = createInitialState();
  // Crossing >150% opens safety modal without committing yet
  state = reduceState(state, { type: "SET_VOLUME", pct: 175 });
  assert.equal(state.safetyWarningOpen, true);
  assert.equal(state.volumePct, 100);

  // Confirming safety commits 175% and activates limiter GR
  state = reduceState(state, { type: "CONFIRM_BOOST_SAFETY" });
  assert.equal(state.safetyWarningOpen, false);
  assert.equal(state.volumePct, 175);
  assert.equal(state.limiterGrDb > 1.0, true);

  // Switching audio device clamps boost back to 100%
  state = reduceState(state, { type: "SWITCH_AUDIO_DEVICE", deviceId: "dev-speakers" });
  assert.equal(state.volumePct, 100);
  assert.ok(state.deviceSwitchNotice?.includes("clamped to 100%"));
});

test("whole-word Devanagari lyrics never split words into characters", () => {
  const state = createInitialState();
  const track = getActiveTrack(state);
  const view = computeLyricView(track, 14_200, 0, 0);
  const active = view.lines[view.activeLineIndex];
  assert.ok(active);
  assert.equal(active.inkRole, "active");
  assert.equal(active.line.text, "दिल से रे सुन ले यह राग नया");
  assert.equal(active.line.words[0].text, "दिल");
  assert.ok(active.litWords.length >= 1);
});

test("local library search matches Devanagari lyrics and artists", () => {
  const state = createInitialState();
  const devanagariHits = filterLocalLibrary(state, "किताबें", "lyrics");
  assert.equal(devanagariHits.lyricHits.length, 1);
  assert.equal(devanagariHits.lyricHits[0].track.id, "trk-prabhat");

  const artistHits = filterLocalLibrary(state, "Meera", "all");
  assert.equal(artistHits.tracks.length, 1);
  assert.equal(artistHits.artists[0], "Meera Deshmukh");
});

test("artwork gradient and offline storage summary calculate cleanly", () => {
  const grad = buildArtworkGradient("terracotta", "dark");
  assert.ok(grad.background.startsWith("linear-gradient"));

  const state = createInitialState();
  const storage = countOfflineStorage(state.downloads, state.quotaLimitBytes);
  assert.ok(storage.retainedBytes > 0);
  assert.ok(storage.ephemeralBytes > 0);
  assert.equal(storage.usedBytes, storage.retainedBytes + storage.ephemeralBytes);
});
