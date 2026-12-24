/**
 * Minimal zero-dependency native TSX VNode runtime for clients/nsh_desktop.
 * Produces deterministic, inspectable native layout trees with reactive style
 * objects and interactive handlers (works cleanly in NSH host & Bun headless tests
 * without React DOM, Vite, or any web runtime).
 */

export interface StyleObject {
  display?: "flex" | "grid" | "block" | "inline-flex" | "none";
  position?: "relative" | "absolute" | "fixed" | "sticky";
  top?: number | string;
  right?: number | string;
  bottom?: number | string;
  left?: number | string;
  zIndex?: number;
  width?: number | string;
  height?: number | string;
  minWidth?: number | string;
  minHeight?: number | string;
  maxWidth?: number | string;
  maxHeight?: number | string;
  flex?: number | string;
  flexGrow?: number;
  flexShrink?: number;
  flexDirection?: "row" | "column";
  flexWrap?: "nowrap" | "wrap";
  alignItems?: "flex-start" | "center" | "flex-end" | "stretch" | "baseline";
  justifyContent?:
    | "flex-start"
    | "center"
    | "flex-end"
    | "space-between"
    | "space-around"
    | "space-evenly";
  gap?: number;
  rowGap?: number;
  columnGap?: number;
  gridTemplateColumns?: string;
  padding?: number | string;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  margin?: number | string;
  marginTop?: number;
  marginRight?: number;
  marginBottom?: number;
  marginLeft?: number;
  backgroundColor?: string;
  background?: string;
  color?: string;
  borderColor?: string;
  borderTopColor?: string;
  borderWidth?: number;
  borderTopWidth?: number;
  borderRightWidth?: number;
  borderBottomWidth?: number;
  borderLeftWidth?: number;
  borderStyle?: "solid" | "dashed" | "none";
  borderRadius?: number;
  outlineColor?: string;
  outlineWidth?: number;
  opacity?: number;
  backdropBlurDp?: number;
  blurDp?: number;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number | string;
  fontWeight?: number | string;
  letterSpacing?: number;
  textAlign?: "left" | "center" | "right";
  whiteSpace?: "normal" | "nowrap" | "pre-wrap";
  overflow?: "visible" | "hidden" | "auto" | "scroll";
  overflowX?: "visible" | "hidden" | "auto" | "scroll";
  overflowY?: "visible" | "hidden" | "auto" | "scroll";
  boxSizing?: "border-box" | "content-box";
  cursor?: "pointer" | "default" | "text";
}

export type JSXChild =
  | VNode
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly JSXChild[];

export interface VNodeProps {
  children?: JSXChild;
  style?: StyleObject;
  testId?: string;
  role?: string;
  ariaLabel?: string;
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  onPress?: () => void;
  onClick?: () => void;
  onChangeText?: (value: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  [key: string]: unknown;
}

export type ComponentType<P extends VNodeProps = VNodeProps> = (props: P) => VNode | null;

export interface VNode {
  type: string | ComponentType<any> | typeof Fragment;
  props: VNodeProps;
  key?: string | number | null;
}

export interface RenderedNode {
  type: string;
  props: VNodeProps;
  children: Array<RenderedNode | string>;
}

export const Fragment = Symbol.for("preet.nsh.fragment");

export function jsx(
  type: VNode["type"],
  props: VNodeProps | null,
  key?: string | number,
): VNode {
  return {
    type,
    props: props ?? {},
    key: key ?? null,
  };
}

export const jsxs = jsx;
export const jsxDEV = jsx;

function flattenChildren(input: JSXChild, out: Array<RenderedNode | string>): void {
  if (input === null || input === undefined || typeof input === "boolean") {
    return;
  }
  if (typeof input === "string" || typeof input === "number") {
    out.push(String(input));
    return;
  }
  if (Array.isArray(input)) {
    for (const item of input) {
      flattenChildren(item, out);
    }
    return;
  }
  const rendered = renderVNode(input as VNode);
  if (rendered) {
    if (rendered.type === "__fragment__") {
      for (const child of rendered.children) {
        out.push(child);
      }
    } else {
      out.push(rendered);
    }
  }
}

/** Recursively resolves function components into a concrete tree of intrinsic NSH nodes. */
export function renderVNode(node: VNode | null | undefined): RenderedNode | null {
  if (!node) return null;

  if (node.type === Fragment) {
    const children: Array<RenderedNode | string> = [];
    flattenChildren(node.props.children, children);
    return { type: "__fragment__", props: {}, children };
  }

  if (typeof node.type === "function") {
    const next = node.type(node.props);
    return renderVNode(next);
  }

  const children: Array<RenderedNode | string> = [];
  flattenChildren(node.props.children, children);
  return {
    type: node.type,
    props: node.props,
    children,
  };
}

export function findNodes(
  root: RenderedNode | null,
  predicate: (node: RenderedNode) => boolean,
): RenderedNode[] {
  if (!root) return [];
  const matches: RenderedNode[] = [];
  const walk = (node: RenderedNode) => {
    if (predicate(node)) matches.push(node);
    for (const child of node.children) {
      if (typeof child !== "string") walk(child);
    }
  };
  walk(root);
  return matches;
}

export function findByTestId(
  root: RenderedNode | null,
  testId: string,
): RenderedNode | null {
  const hits = findNodes(root, (n) => n.props.testId === testId);
  return hits.length > 0 ? hits[0] : null;
}

export function collectText(node: RenderedNode | null): string {
  if (!node) return "";
  const parts: string[] = [];
  const walk = (n: RenderedNode) => {
    for (const child of n.children) {
      if (typeof child === "string") parts.push(child);
      else walk(child);
    }
  };
  walk(node);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export namespace JSX {
  export type Element = VNode;
  export interface ElementChildrenAttribute {
    children: {};
  }
  export interface IntrinsicElements {
    view: VNodeProps;
    text: VNodeProps;
    button: VNodeProps;
    input: VNodeProps;
    scroll: VNodeProps;
  }
}
