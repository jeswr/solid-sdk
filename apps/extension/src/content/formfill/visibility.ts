// AUTHORED-BY Claude Fable 5.2
/**
 * The visibility rule: a field the person cannot see is not filled.
 *
 * `fieldRefusalReason` refuses `hidden`, `inert`, `display:none` and `visibility:hidden`.
 * This module adds what those leave out: full transparency, a box too small to see, a box
 * clipped away (`overflow`, `clip-path`, `clip`, paint containment) and a box placed where
 * no scrolling can bring it into view. It reads layout only through `layout`, so tests in
 * an engine without layout can supply one.
 *
 * Not judged here: an element painted over the field (an overlay), `mask`, and colours.
 * `elementsFromPoint` cannot answer for an overlay reliably: it skips `pointer-events:
 * none` elements, so an opaque overlay can opt out of it while an ordinary transparent
 * click target over a field cannot, and it sees nothing below the fold.
 */
import { call, flatStep, prop } from './dom';

/** Viewport coordinates, as `getBoundingClientRect` reports them. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Scroll offset and scrollable size, in the element's own CSS pixels. */
export interface ScrollState {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface Layout {
  /** The browser's own answer for the rendered flat tree; undefined where it has none. */
  rendered(element: Element): boolean | undefined;
  box(element: Element): Box;
  /** Viewport pixels per CSS pixel of the element (its transform scale), per axis. */
  scale(element: Element, box: Box): { readonly x: number; readonly y: number };
  scroll(element: Element): ScrollState;
  /** The viewport's size, and the document's scroll offset and scrollable size. */
  viewport(view: Window): ScrollState & { readonly box: Box };
}

export const browserLayout: Layout = {
  rendered(element) {
    const check = prop(element, 'checkVisibility');
    return typeof check === 'function'
      ? check.call(element, {
          checkVisibilityCSS: true,
          opacityProperty: true,
          visibilityProperty: true,
          contentVisibilityAuto: true,
        })
      : undefined;
  },
  box(element) {
    const { left, top, right, bottom } = call(element, 'getBoundingClientRect');
    return { left, top, right, bottom };
  },
  scale(element, box) {
    // SVG elements have no offset size; they are taken as unscaled.
    const width = prop(element as HTMLElement, 'offsetWidth');
    const height = prop(element as HTMLElement, 'offsetHeight');
    return {
      x: width > 0 ? (box.right - box.left) / width : 1,
      y: height > 0 ? (box.bottom - box.top) / height : 1,
    };
  },
  scroll(element) {
    return {
      left: prop(element, 'scrollLeft'),
      top: prop(element, 'scrollTop'),
      width: prop(element, 'scrollWidth'),
      height: prop(element, 'scrollHeight'),
    };
  },
  viewport(view) {
    const document = view.document;
    const root = prop(document, 'scrollingElement') ?? prop(document, 'documentElement');
    return {
      box: { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight },
      left: view.scrollX,
      top: view.scrollY,
      width: root ? prop(root, 'scrollWidth') : 0,
      height: root ? prop(root, 'scrollHeight') : 0,
    };
  },
};

/** The seam: replace `layout.current` to supply geometry where the engine has none. */
export const layout: { current: Layout } = { current: browserLayout };

/** A field needs this much of each side showing, in viewport pixels. */
export const MIN_VISIBLE_SIDE = 8;
/** Below this combined opacity of the field and its ancestors, it is taken as unseen. */
export const MIN_OPACITY = 0.1;

type Range = readonly [start: number, end: number];

const tooSmall = (box: Box): boolean =>
  !(box.right - box.left >= MIN_VISIBLE_SIDE && box.bottom - box.top >= MIN_VISIBLE_SIDE);

function intersect(a: Box, b: Box): Box {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

/** A computed value that is set to something other than its `none`/`normal` default. */
const active = (value: string | undefined): boolean =>
  !!value && value !== 'none' && value !== 'normal' && value !== 'auto';

/** Opacity of one element: the `opacity` property times any `filter: opacity()`. */
function opacityOf(style: CSSStyleDeclaration): number {
  const own = Number.parseFloat(style.opacity);
  let opacity = Number.isNaN(own) ? 1 : own;
  for (const [, amount, percent] of style.filter.matchAll(/opacity\(([\d.]+)(%?)\)/g)) {
    opacity *= Number.parseFloat(amount) / (percent ? 100 : 1);
  }
  return opacity;
}

/**
 * The part of `box` left by the `clip-path` and `clip` of an element whose border box is
 * `own`. Only `inset()` and `rect()` in pixels and percentages are evaluated; any other
 * clip is unknown, and null is returned so that the field is refused.
 */
function clipped(
  style: CSSStyleDeclaration,
  box: Box,
  own: Box,
  scale: { readonly x: number; readonly y: number },
): Box | null {
  const width = own.right - own.left;
  const height = own.bottom - own.top;
  if (active(style.clipPath)) {
    const inset = /^inset\(([^()]*?)(?: round [^()]*)?\)$/.exec(style.clipPath);
    const values = inset?.[1].split(' ').map((value) => /^(-?[\d.]+)(px|%)$/.exec(value));
    if (!values || values.length > 4 || values.some((value) => !value)) return null;
    // Shorthand order: top, right, bottom, left.
    const side = (index: number, extent: number, factor: number): number => {
      const [, amount, unit] = values[index] ?? values[index - 2] ?? values[0]!;
      return Number.parseFloat(amount) * (unit === '%' ? extent / 100 : factor);
    };
    box = intersect(box, {
      left: own.left + side(3, width, scale.x),
      top: own.top + side(0, height, scale.y),
      right: own.right - side(1, width, scale.x),
      bottom: own.bottom - side(2, height, scale.y),
    });
  }
  // The legacy `clip` applies to absolutely positioned boxes only.
  if (active(style.clip) && (style.position === 'absolute' || style.position === 'fixed')) {
    const rect = /^rect\(([^()]*)\)$/.exec(style.clip);
    const edges = rect?.[1].split(/[\s,]+/).map((value) => /^(?:auto|(-?[\d.]+)px)$/.exec(value));
    if (edges?.length !== 4 || edges.some((edge) => !edge)) return null;
    const edge = (index: number, origin: number, fallback: number, factor: number): number =>
      edges[index]![1] === undefined
        ? fallback
        : origin + Number.parseFloat(edges[index]![1]) * factor;
    box = intersect(box, {
      top: edge(0, own.top, own.top, scale.y),
      right: edge(1, own.left, own.right, scale.x),
      bottom: edge(2, own.top, own.bottom, scale.y),
      left: edge(3, own.left, own.left, scale.x),
    });
  }
  return box;
}

/** Whether a box with this `position` takes the element with `style` as containing block. */
function contains(position: string, style: CSSStyleDeclaration): boolean {
  if (position !== 'absolute' && position !== 'fixed') return true;
  if (
    active(style.transform) ||
    active(style.perspective) ||
    active(style.filter) ||
    active(style.backdropFilter) ||
    active(style.containerType) ||
    /paint|layout|strict|content/.test(style.contain) ||
    /transform|perspective|filter/.test(style.willChange)
  )
    return true;
  return position === 'absolute' && active(style.position) && style.position !== 'static';
}

/**
 * What one axis of a clipping box leaves of `range`, or null when that is too little.
 * A box that does not scroll (`hidden`, `clip`) leaves the part inside it. A box the
 * person can scroll leaves its whole client range, provided `range` lies in the area its
 * scrolling can reach: a field below the fold of a scroller is still fillable.
 */
function through(
  overflow: string,
  range: Range,
  client: Range,
  offset: number,
  size: number,
  reversed: boolean,
): Range | null {
  if (!overflow || overflow === 'visible') return range;
  const overlap = (other: Range): number =>
    Math.min(range[1], other[1]) - Math.max(range[0], other[0]);
  if (overflow === 'hidden' || overflow === 'clip') {
    return overlap(client) >= MIN_VISIBLE_SIDE
      ? [Math.max(range[0], client[0]), Math.min(range[1], client[1])]
      : null;
  }
  // A negative offset means content runs towards the start (right-to-left, reversed flex).
  const reachable: Range =
    offset < 0 || (offset === 0 && reversed)
      ? [client[1] - offset - size, client[1] - offset]
      : [client[0] - offset, client[0] - offset + size];
  return client[1] - client[0] >= MIN_VISIBLE_SIDE &&
    Math.max(overlap(reachable), overlap(client)) >= MIN_VISIBLE_SIDE
    ? client
    : null;
}

/** Both axes of `through`, for a clipping box with the given overflow values. */
function clip(
  box: Box,
  client: Box,
  overflow: readonly [x: string, y: string],
  scroll: ScrollState,
  scale: { readonly x: number; readonly y: number },
  reversed: { readonly x: boolean; readonly y: boolean },
): Box | null {
  const x = through(
    overflow[0],
    [box.left, box.right],
    [client.left, client.right],
    scroll.left * scale.x,
    scroll.width * scale.x,
    reversed.x,
  );
  const y = through(
    overflow[1],
    [box.top, box.bottom],
    [client.top, client.bottom],
    scroll.top * scale.y,
    scroll.height * scale.y,
    reversed.y,
  );
  return x && y && { left: x[0], right: x[1], top: y[0], bottom: y[1] };
}

/**
 * Null when the control can be seen, or can be scrolled into view; otherwise the reason.
 * Evaluated on the live element each time, so the writer's recheck covers a field hidden
 * after it was detected.
 */
export function visibilityRefusal(control: Element): string | null {
  const { current } = layout;
  if (current.rendered(control) === false) return 'hidden-field';
  const document = prop(control, 'ownerDocument');
  const view = prop(document, 'defaultView');
  // A document without a window has no layout to judge. It is never the page's own
  // document, and the writer refuses it.
  if (!view) return null;
  const root = prop(document, 'documentElement');
  const body = prop(document, 'body');

  let box = current.box(control);
  if (tooSmall(box)) return 'invisible-field';
  let opacity = 1;
  // `position` of the box whose containing block the walk is looking for.
  let position = '';
  for (let node: Element | null = control; node; node = flatStep(node).next) {
    const style = view.getComputedStyle(node);
    // No box: nothing of its own to clip with or fade.
    if (style.display === 'contents') continue;
    opacity *= opacityOf(style);
    if (!(opacity >= MIN_OPACITY)) return 'invisible-field';

    const overflowX = style.overflowX;
    const overflowY = style.overflowY;
    const painted = /paint|strict|content/.test(style.contain);
    const clips =
      active(style.clipPath) ||
      active(style.clip) ||
      painted ||
      (!!overflowX && overflowX !== 'visible') ||
      (!!overflowY && overflowY !== 'visible');
    const holds = node !== control && contains(position, style);
    if (node === control || holds) position = style.position;
    if (!clips) continue;

    const own = node === control ? box : current.box(node);
    const scale = current.scale(node, own);
    // `clip-path` and `clip` cut every descendant, whatever its containing block.
    const cut = clipped(style, box, own, scale);
    if (!cut || tooSmall(cut)) return 'invisible-field';
    box = cut;

    // Overflow clips only the boxes this one contains, and not through an inline box.
    // On the root, and on a body whose overflow the root takes over, it belongs to the
    // viewport, which is handled below.
    if (!holds || style.display === 'inline' || node === root) continue;
    if (node === body && root) {
      const rootStyle = view.getComputedStyle(root);
      if (!rootStyle.overflowX || rootStyle.overflowX === 'visible') continue;
    }
    const flex = /flex/.test(style.display);
    // Paint containment clips like `overflow: clip` where overflow itself would not.
    const axis = (value: string): string =>
      painted && (!value || value === 'visible') ? 'clip' : value;
    const next = clip(
      box,
      own,
      [axis(overflowX), axis(overflowY)],
      current.scroll(node),
      scale,
      // Where an unscrolled box keeps its content: towards the start in right-to-left
      // text and in a reversed flex container.
      {
        x: (style.direction === 'rtl') !== (flex && style.flexDirection === 'row-reverse'),
        y: flex && style.flexDirection === 'column-reverse',
      },
    );
    if (!next) return 'invisible-field';
    box = next;
  }

  // A box fixed to the viewport does not scroll with the document; any other must lie in
  // the document's scrollable area.
  const viewport = current.viewport(view);
  const rtl = !!root && view.getComputedStyle(root).direction === 'rtl';
  const mode = position === 'fixed' ? 'clip' : 'auto';
  return clip(box, viewport.box, [mode, mode], viewport, { x: 1, y: 1 }, { x: rtl, y: false })
    ? null
    : 'invisible-field';
}
