import { beforeEach, describe, expect, it, mock } from "bun:test";

// --- Minimal headless NSH JSX/signal mock so AccountView & PersonalizationStatusCard
// execute end-to-end under Bun without a native host or React runtime. ---

interface MockVNode {
  readonly type: string | Function;
  readonly props: Record<string, unknown>;
  readonly children: MockChild[];
}

type MockChild = MockVNode | string | number | boolean | null | undefined | MockChild[];

let signalCursor = 0;
let activeSignals: Array<{ value: unknown }> = [];

function resetMountSignals() {
  signalCursor = 0;
  activeSignals = [];
}

function beginRenderPass() {
  signalCursor = 0;
}

function mockSignal<T>(initial: T) {
  const index = signalCursor++;
  if (index >= activeSignals.length) {
    activeSignals.push({ value: initial });
  }
  const slot = activeSignals[index]!;
  const read = (() => slot.value as T) as (() => T) & { set: (next: T) => void };
  read.set = (next: T) => {
    slot.value = next;
  };
  return read;
}

function mockEffect(_fn: () => void | (() => void)) {
  // No-op in headless unit/e2e render checks.
}

const mockClipboard = {
  readText: async () => "",
  writeText: async (_text: string) => {},
};

class MockPath2D {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  quadraticCurveTo() {}
  arc() {}
  closePath() {}
}

function mockIf(props: { when: boolean; else?: MockChild; children?: MockChild }) {
  return props.when ? (props.children ?? null) : (props.else ?? null);
}

function mockEach<T>(props: {
  of: readonly T[];
  key?: (item: T) => string | number;
  children: ((item: () => T, index: number) => MockChild) | MockChild;
}) {
  if (typeof props.children !== "function") return null;
  return props.of.map((item, index) =>
    (props.children as (item: () => T, index: number) => MockChild)(() => item, index),
  );
}

// Install global <If> and <Each> expected by NSH JSX compilation.
(globalThis as Record<string, unknown>).If = mockIf;
(globalThis as Record<string, unknown>).Each = mockEach;

mock.module("nsh/base", () => ({
  Input: "Input",
}));

const mockWebView = Object.assign(() => null, {
  available: async () => false,
  evaluateAvailable: async () => false,
});

mock.module("nsh", () => ({
  View: "View",
  Text: "Text",
  Image: "Image",
  Scroll: "Scroll",
  Canvas: "Canvas",
  WebView: mockWebView,
  TextInput: "TextInput",
  Path2D: MockPath2D,
  Clipboard: mockClipboard,
  signal: mockSignal,
  effect: mockEffect,
}));

function flattenChildren(raw: unknown): MockChild[] {
  if (raw === null || raw === undefined || raw === false || raw === true) return [];
  if (Array.isArray(raw)) {
    const out: MockChild[] = [];
    for (const item of raw) out.push(...flattenChildren(item));
    return out;
  }
  return [raw as MockChild];
}

function createElement(
  type: string | Function,
  props: Record<string, unknown> | null,
  ...rest: unknown[]
): MockVNode {
  const normalizedProps = props ? { ...props } : {};
  const rawChildren =
    rest.length > 0 ? rest : normalizedProps.children !== undefined ? normalizedProps.children : [];
  return {
    type,
    props: normalizedProps,
    children: flattenChildren(rawChildren),
  };
}

const mockJsxRuntime = {
  Fragment: "Fragment",
  jsx: (type: string | Function, props: Record<string, unknown>) => createElement(type, props),
  jsxs: (type: string | Function, props: Record<string, unknown>) => createElement(type, props),
};

const mockJsxDevRuntime = {
  Fragment: "Fragment",
  jsxDEV: (type: string | Function, props: Record<string, unknown>) => createElement(type, props),
};

mock.module("nsh/jsx-runtime", () => mockJsxRuntime);
mock.module("nsh/jsx-dev-runtime", () => mockJsxDevRuntime);
mock.module("react/jsx-runtime", () => mockJsxRuntime);
mock.module("react/jsx-dev-runtime", () => mockJsxDevRuntime);

const { findThemeById, resolveTheme } = await import("../../themes");
const {
  applyImportSuccess,
  applySignOut,
  initialAccountSnapshot,
} = await import("./account_model");
const { AccountView } = await import("./AccountView");
const { PersonalizationStatusCard } = await import("./PersonalizationStatusCard");

import type { ResolvedTheme } from "../../themes";
import type {
  PersonalizedFeedKey,
  PersonalizedFeedStatus,
  PersonalizedSyncSnapshot,
} from "../../ytmusic_live";
import type { AccountSnapshot } from "./account_model";
import type { AccountViewProps } from "./AccountView";

const ALL_FEED_KEYS: readonly PersonalizedFeedKey[] = [
  "home",
  "subscriptions",
  "history",
  "likes",
  "watch_later",
  "playlists",
];

const EXPECTED_FEED_LABELS: Readonly<Record<PersonalizedFeedKey, string>> = {
  home: "Home",
  subscriptions: "Subscriptions",
  history: "History",
  likes: "Likes",
  watch_later: "Watch Later",
  playlists: "Playlists",
};

function makeTheme(): ResolvedTheme {
  const def = findThemeById("paper");
  return resolveTheme({
    themeId: "paper",
    appearanceMode: "light",
    systemPolarity: "light",
    customizer: {
      ...def.preset,
      immersive: { ...def.preset.immersive, bg_mode: "Solid" },
    },
    artworkPaletteId: null,
    preferredRenderTier: "TierA:KawarpMesh",
    opaqueFallback: false,
    reducedMotion: false,
  });
}

function makeSignedInSnapshot(
  overrides?: Partial<AccountSnapshot>,
): AccountSnapshot {
  const now = Date.now();
  const base = applyImportSuccess(initialAccountSnapshot(), {
    mode: "authenticated",
    health: "ok",
    accountName: "Aashish Pandey",
    handle: "@aashish",
    avatarUrl: "https://lh3.googleusercontent.com/a/preet-avatar-ok",
    lastVerifiedMs: now - 2 * 60_000,
    channels: [
      {
        name: "Aashish Pandey",
        handle: "@aashish",
        avatarUrl: "https://lh3.googleusercontent.com/a/preet-avatar-ok",
        dataSyncId: "chan_primary",
        active: true,
      },
      {
        name: "Preet Mixes",
        handle: "@preetmixes",
        dataSyncId: "chan_brand",
        active: false,
      },
    ],
  });
  return { ...base, ...overrides };
}

function makeSyncSnapshot(
  liveKeys: readonly PersonalizedFeedKey[],
  lastSyncMs: number | null,
  channelId = "chan_primary",
): PersonalizedSyncSnapshot {
  const liveSet = new Set(liveKeys);
  const feeds = {} as Record<PersonalizedFeedKey, PersonalizedFeedStatus>;
  for (const key of ALL_FEED_KEYS) {
    const live = liveSet.has(key);
    feeds[key] = {
      key,
      live,
      lastSyncMs: live ? lastSyncMs : null,
      itemCount: live ? 12 : 0,
    };
  }
  return {
    channelId,
    lastSyncMs,
    feeds,
  };
}

function renderTree(node: MockChild): MockVNode[] {
  if (node === null || node === undefined || typeof node !== "object") return [];
  if (Array.isArray(node)) {
    const out: MockVNode[] = [];
    for (const item of node) out.push(...renderTree(item));
    return out;
  }
  if (typeof node.type === "function") {
    const rendered = (node.type as (p: Record<string, unknown>) => MockChild)(node.props);
    return renderTree(rendered);
  }
  const expandedChildren: MockChild[] = [];
  for (const child of node.children) {
    if (child !== null && child !== undefined && typeof child === "object" && !Array.isArray(child)) {
      if (typeof child.type === "function") {
        const res = renderTree(child);
        expandedChildren.push(...res);
      } else {
        const expanded = renderTree(child);
        expandedChildren.push(...expanded);
      }
    } else {
      expandedChildren.push(child);
    }
  }
  return [
    {
      type: node.type,
      props: node.props,
      children: expandedChildren,
    },
  ];
}

function collectNodes(roots: MockVNode[]): MockVNode[] {
  const all: MockVNode[] = [];
  const visit = (node: MockVNode) => {
    all.push(node);
    for (const child of node.children) {
      if (child && typeof child === "object" && !Array.isArray(child) && "type" in child) {
        visit(child as MockVNode);
      }
    }
  };
  for (const r of roots) visit(r);
  return all;
}

function findByTestID(nodes: MockVNode[], testID: string): MockVNode | undefined {
  return nodes.find((n) => n.props.testID === testID);
}

function collectText(node: MockVNode): string {
  const parts: string[] = [];
  const visit = (child: MockChild) => {
    if (typeof child === "string" || typeof child === "number") {
      parts.push(String(child));
    } else if (Array.isArray(child)) {
      for (const c of child) visit(c);
    } else if (child && typeof child === "object" && "children" in child) {
      for (const c of (child as MockVNode).children) visit(c);
    }
  };
  visit(node);
  return parts.join("");
}

function mountAccountView(props: AccountViewProps): {
  render: (nextProps?: AccountViewProps) => MockVNode[];
} {
  resetMountSignals();
  let currentProps = props;
  const render = (nextProps?: AccountViewProps): MockVNode[] => {
    if (nextProps) currentProps = nextProps;
    beginRenderPass();
    const root = AccountView(currentProps) as unknown as MockChild;
    return collectNodes(renderTree(root));
  };
  return { render };
}

function mountStatusCard(
  props: Parameters<typeof PersonalizationStatusCard>[0],
): MockVNode[] {
  resetMountSignals();
  beginRenderPass();
  const root = PersonalizationStatusCard(props) as unknown as MockChild;
  return collectNodes(renderTree(root));
}

describe("AccountView + PersonalizationStatusCard e2e mocked flows", () => {
  const theme = makeTheme();

  beforeEach(() => {
    resetMountSignals();
  });

  it("renders all 6 personalized feeds with live/local state and summary inside AccountView", () => {
    const nowMs = Date.now();
    const syncSnapshot = makeSyncSnapshot(
      ["home", "subscriptions", "likes", "playlists"],
      nowMs - 5 * 60_000,
    );

    const view = mountAccountView({
      theme,
      snapshot: makeSignedInSnapshot(),
      authMethod: "browser",
      personalizationSync: syncSnapshot,
      onRefreshHealth: () => {},
      onRefreshPersonalizedFeeds: () => {},
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      testID: "acct",
    });

    const nodes = view.render();
    const card = findByTestID(nodes, "acct-personalization");
    expect(card).toBeDefined();

    const summary = findByTestID(nodes, "acct-personalization-summary");
    expect(summary).toBeDefined();
    expect(collectText(summary!)).toBe("4/6 live");

    const lastSync = findByTestID(nodes, "acct-personalization-last-sync");
    expect(lastSync).toBeDefined();
    expect(collectText(lastSync!)).toContain("Last synced");

    for (const key of ALL_FEED_KEYS) {
      const chip = findByTestID(nodes, `acct-personalization-feed-${key}`);
      expect(chip).toBeDefined();
      const expectedLabel = EXPECTED_FEED_LABELS[key];
      const expectedLive =
        key === "home" || key === "subscriptions" || key === "likes" || key === "playlists";
      expect(collectText(chip!)).toBe(expectedLabel);
      expect(chip!.props.accessibilityLabel).toBe(
        `${expectedLabel}: ${expectedLive ? "Live" : "Local"}`,
      );
    }
  });

  it("hides PersonalizationStatusCard when signed out or session expired", () => {
    const anonView = mountAccountView({
      theme,
      snapshot: applySignOut(),
      personalizationSync: makeSyncSnapshot(ALL_FEED_KEYS, Date.now()),
      onRefreshHealth: () => {},
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      testID: "acct",
    });
    expect(findByTestID(anonView.render(), "acct-personalization")).toBeUndefined();

    const expiredView = mountAccountView({
      theme,
      snapshot: makeSignedInSnapshot({ health: "expired" }),
      personalizationSync: makeSyncSnapshot(ALL_FEED_KEYS, Date.now()),
      onRefreshHealth: () => {},
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      testID: "acct",
    });
    expect(findByTestID(expiredView.render(), "acct-personalization")).toBeUndefined();
  });

  it("shows deterministic last-sync formatting and 0/6 -> 6/6 transitions on PersonalizationStatusCard", () => {
    const emptyNodes = mountStatusCard({
      theme,
      syncSnapshot: undefined,
      nowMs: 1_700_000_000_000,
      onRefresh: () => {},
      testID: "card",
    });
    expect(collectText(findByTestID(emptyNodes, "card-summary")!)).toBe("0/6 live");
    expect(collectText(findByTestID(emptyNodes, "card-last-sync")!)).toBe("Not synced yet");

    const nowMs = 1_700_000_600_000;
    const allLiveNodes = mountStatusCard({
      theme,
      syncSnapshot: makeSyncSnapshot(ALL_FEED_KEYS, nowMs - 5 * 60_000),
      nowMs,
      onRefresh: () => {},
      testID: "card",
    });
    expect(collectText(findByTestID(allLiveNodes, "card-summary")!)).toBe("6/6 live");
    expect(collectText(findByTestID(allLiveNodes, "card-last-sync")!)).toBe("Last synced 5m ago");
  });

  it("triggers one-tap refresh end-to-end, falls back to onRefreshHealth, and blocks presses while busy", () => {
    let personalizedRefreshCalls = 0;
    let healthRefreshCalls = 0;
    const nowMs = Date.now();

    const baseProps: AccountViewProps = {
      theme,
      snapshot: makeSignedInSnapshot({ busy: false }),
      personalizationSync: makeSyncSnapshot(["home", "likes"], nowMs - 60_000),
      onRefreshHealth: () => {
        healthRefreshCalls += 1;
      },
      onRefreshPersonalizedFeeds: () => {
        personalizedRefreshCalls += 1;
      },
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      testID: "acct",
    };

    const view = mountAccountView(baseProps);
    const firstNodes = view.render();
    const refreshBtn = findByTestID(firstNodes, "acct-personalization-refresh");
    expect(refreshBtn).toBeDefined();
    expect(typeof refreshBtn!.props.onPress).toBe("function");

    (refreshBtn!.props.onPress as () => void)();
    expect(personalizedRefreshCalls).toBe(1);
    expect(healthRefreshCalls).toBe(0);

    // Simulate refreshed snapshot with all 6 feeds live.
    const refreshedNodes = view.render({
      ...baseProps,
      personalizationSync: makeSyncSnapshot(ALL_FEED_KEYS, nowMs),
    });
    expect(collectText(findByTestID(refreshedNodes, "acct-personalization-summary")!)).toBe("6/6 live");

    // Busy state must disable refresh and ignore taps.
    const busyNodes = view.render({
      ...baseProps,
      snapshot: makeSignedInSnapshot({ busy: true }),
    });
    const busyRefreshBtn = findByTestID(busyNodes, "acct-personalization-refresh")!;
    expect(busyRefreshBtn.props.disabled).toBe(true);
    expect(busyRefreshBtn.props.accessibilityState).toEqual({ disabled: true, busy: true });
    (busyRefreshBtn.props.onPress as () => void)();
    expect(personalizedRefreshCalls).toBe(1);

    // When onRefreshPersonalizedFeeds is omitted, falls back cleanly to onRefreshHealth.
    const fallbackView = mountAccountView({
      ...baseProps,
      onRefreshPersonalizedFeeds: undefined,
    });
    const fallbackBtn = findByTestID(fallbackView.render(), "acct-personalization-refresh")!;
    (fallbackBtn.props.onPress as () => void)();
    expect(healthRefreshCalls).toBe(1);
  });

  it("switches live avatar to initials/icon fallback on image error and rejects non-http(s) URLs", () => {
    const view = mountAccountView({
      theme,
      snapshot: makeSignedInSnapshot({
        accountName: "Aashish Pandey",
        avatarUrl: "https://lh3.googleusercontent.com/a/broken-avatar",
      }),
      onRefreshHealth: () => {},
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      testID: "acct",
    });

    const initialNodes = view.render();
    const img = findByTestID(initialNodes, "acct-avatar");
    expect(img).toBeDefined();
    expect(findByTestID(initialNodes, "acct-avatar-fallback")).toBeUndefined();

    // Simulate network/decode error on the live Image node.
    (img!.props.onError as () => void)();
    const afterErrorNodes = view.render();
    expect(findByTestID(afterErrorNodes, "acct-avatar")).toBeUndefined();
    const fallback = findByTestID(afterErrorNodes, "acct-avatar-fallback");
    expect(fallback).toBeDefined();
    expect(collectText(fallback!)).toBe("AP");

    // A new valid URL should retry rendering the Image.
    const retriedNodes = view.render({
      theme,
      snapshot: makeSignedInSnapshot({
        accountName: "Aashish Pandey",
        avatarUrl: "https://lh3.googleusercontent.com/a/new-valid-avatar",
      }),
      onRefreshHealth: () => {},
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      testID: "acct",
    });
    expect(findByTestID(retriedNodes, "acct-avatar")).toBeDefined();

    // Non-http(s) URL must fall back immediately without rendering Image.
    const unsafeView = mountAccountView({
      theme,
      snapshot: makeSignedInSnapshot({
        accountName: "",
        handle: "",
        avatarUrl: "javascript:alert(1)",
      }),
      onRefreshHealth: () => {},
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      testID: "acct",
    });
    const unsafeNodes = unsafeView.render();
    expect(findByTestID(unsafeNodes, "acct-avatar")).toBeUndefined();
    expect(findByTestID(unsafeNodes, "acct-avatar-fallback")).toBeDefined();
  });

  it("enforces zero React key props, zero blur in rows, and >=44pt button hit targets at runtime", () => {
    const view = mountAccountView({
      theme,
      snapshot: makeSignedInSnapshot(),
      personalizationSync: makeSyncSnapshot(ALL_FEED_KEYS, Date.now()),
      onRefreshHealth: () => {},
      onRefreshPersonalizedFeeds: () => {},
      onSwitchChannel: () => {},
      onImportCookies: () => {},
      onStartDeviceCode: () => {},
      onSignOut: () => {},
      onClose: () => {},
      testID: "acct",
    });

    const nodes = view.render();
    const accountButtons = nodes.filter(
      (n) =>
        n.props.role === "button" &&
        !(typeof n.props.testID === "string" && n.props.testID.startsWith("acct-health")),
    );
    expect(accountButtons.length).toBeGreaterThanOrEqual(5);

    for (const node of nodes) {
      expect("key" in node.props).toBe(false);
      const style = (node.props.style ?? {}) as Record<string, unknown>;
      expect(style.backdropFilter).toBeUndefined();
      expect(style.backdropBlurDp).toBeUndefined();
      expect(style.blurDp).toBeUndefined();
      if (typeof style.filter === "string") {
        expect(style.filter.toLowerCase()).not.toContain("blur");
      }
    }

    for (const btn of accountButtons) {
      const style = (btn.props.style ?? {}) as Record<string, unknown>;
      expect(typeof style.minWidth).toBe("number");
      expect(typeof style.minHeight).toBe("number");
      expect(style.minWidth as number).toBeGreaterThanOrEqual(44);
      expect(style.minHeight as number).toBeGreaterThanOrEqual(44);
      expect(typeof btn.props.accessibilityLabel).toBe("string");
      expect((btn.props.accessibilityLabel as string).length).toBeGreaterThan(0);
    }
  });
});
