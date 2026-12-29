// AUTHORED-BY Claude Fable 5.2
/**
 * The visibility rule: a field the person cannot see is not filled.
 *
 * `fieldRefusalReason` refuses `hidden`, `inert`, `display:none` and `visibility:hidden`.
 * This module adds what those leave out: full transparency (`opacity`, `filter`), a mask,
 * a box turned to show its hidden back face, a box too small to see, a box clipped away
 * (`overflow`, `clip-path`, `clip`, paint containment) and a box placed where no scrolling
 * can bring it into view. Whatever it cannot evaluate it refuses. It reads layout only
 * through `layout`, so tests in an engine without layout can supply one.
 *
 * Not judged here: an element painted over the field (an overlay), and colours, blur
 * included. `elementsFromPoint` cannot answer for an overlay reliably: it skips
 * `pointer-events: none` elements, so an opaque overlay can opt out of it while an
 * ordinary transparent click target over a field cannot, and it sees nothing below the
 * fold.
 *
 * Cost: within a `scanPass` each element's style is read once, and what the ancestors of
 * an element do to a field below them is worked out once per ancestor, not once per field.
 */
import { call, flatStep, prop, remembered } from './dom';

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

/** A computed `overflow` value that clips. */
const cuts = (value: string | undefined): boolean => !!value && value !== 'visible';

/** `filter` functions that leave the element to be seen. Colours are not judged. */
const HARMLESS_FILTERS = new Set([
  'blur',
  'brightness',
  'contrast',
  'drop-shadow',
  'grayscale',
  'hue-rotate',
  'invert',
  'saturate',
  'sepia',
]);
/** One filter function; its argument may hold one level of brackets (a colour). */
const FILTER_FUNCTION = /\s*([a-z-]+)\(((?:[^()]|\([^()]*\))*)\)\s*/y;
/** A number in any notation a computed value uses (`0.5`, `.5`, `1e-07`), or a percentage. */
const AMOUNT = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%?)$/i;

/**
 * The opacity a computed `filter` leaves: the product of its `opacity()` functions. NaN,
 * which the caller refuses, for a filter that is not wholly a list of functions known to
 * leave the element visible: `url()` runs an SVG filter that can paint nothing at all.
 */
function filterOpacity(filter: string | undefined): number {
  if (!active(filter)) return 1;
  let opacity = 1;
  let index = 0;
  while (index < filter!.length) {
    FILTER_FUNCTION.lastIndex = index;
    const found = FILTER_FUNCTION.exec(filter!);
    if (!found) return Number.NaN;
    index = FILTER_FUNCTION.lastIndex;
    const [, name, argument] = found;
    if (name === 'opacity') {
      const amount = AMOUNT.exec(argument.trim());
      if (!amount) return Number.NaN;
      opacity *= Math.min(1, Number(amount[1]) / (amount[2] ? 100 : 1));
    } else if (!HARMLESS_FILTERS.has(name)) return Number.NaN;
  }
  return opacity;
}

/** Opacity of one element: the `opacity` property times any `filter: opacity()`. */
function opacityOf(style: CSSStyleDeclaration): number {
  const own = Number.parseFloat(style.opacity);
  return (Number.isNaN(own) ? 1 : own) * filterOpacity(style.filter);
}

/** A mask property that is set: what it leaves of the element is not evaluated. */
const masks = (value: string | undefined): boolean => active(value) && !/^none\b/.test(value!);

/**
 * Whether the element's transforms may turn it out of the plane of the page. A computed
 * `transform` is `matrix()` when it is flat; `rotate` is a lone angle when it is about the
 * z axis; `translate` and `scale` have a third component only when they use depth.
 */
function spatial({
  transform,
  rotate,
  scale,
  translate,
}: Pick<CSSStyleDeclaration, 'transform' | 'rotate' | 'scale' | 'translate'>): boolean {
  return (
    (active(transform) && !/^matrix\(/.test(transform)) ||
    (active(rotate) && !/^[-+\d.e]+[a-z]+$/i.test(rotate)) ||
    (active(scale) && scale.trim().split(/\s+/).length > 2) ||
    (active(translate) && translate.trim().split(/\s+/).length > 2)
  );
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** What the style of an element does to how it and what it holds are seen. */
interface Look {
  /** False for `display: contents`: no box, so nothing of its own to clip with or fade. */
  readonly boxed: boolean;
  readonly opacity: number;
  readonly masked: boolean;
  readonly backface: boolean;
  readonly position: string;
  readonly clipPath: string;
  readonly clip: string;
}

function lookOf(style: CSSStyleDeclaration): Look {
  return {
    boxed: style.display !== 'contents',
    opacity: opacityOf(style),
    masked:
      masks(style.maskImage) ||
      masks(style.webkitMaskImage) ||
      masks(style.mask) ||
      masks(style.webkitMaskBoxImageSource),
    backface: style.backfaceVisibility === 'hidden',
    position: style.position,
    clipPath: style.clipPath,
    clip: style.clip,
  };
}

/** What the style of an ancestor means for a field below it. Read once per pass. */
interface Facts extends Look {
  readonly spatial: boolean;
  /** Takes every positioned descendant, fixed ones included, as containing block. */
  readonly holdsAll: boolean;
  readonly overflowX: string;
  readonly overflowY: string;
  /** Paint containment: clips like `overflow: clip` where overflow itself would not. */
  readonly painted: boolean;
  readonly clips: boolean;
  /** An inline box, which overflow does not apply to. */
  readonly inline: boolean;
  /** Where an unscrolled box keeps its content: towards the start, per axis. */
  readonly reversed: { readonly x: boolean; readonly y: boolean };
}

function factsOf(node: Element, view: Window, known: WeakMap<Element, Facts>): Facts {
  let facts = known.get(node);
  if (facts) return facts;
  const style = view.getComputedStyle(node);
  // An `<svg>` clips what it holds whatever its `display`, and it and a `foreignObject`
  // hold every box inside them.
  const svg = prop(node, 'namespaceURI') === SVG_NAMESPACE;
  const display = style.display;
  const flex = /flex/.test(display);
  // `content-visibility: auto` applies layout and paint containment.
  const contained = style.contentVisibility === 'auto';
  const { transform, translate, rotate, scale, contain, overflowX, overflowY } = style;
  const look = lookOf(style);
  const painted = contained || /paint|strict|content/.test(contain);
  facts = {
    ...look,
    spatial: spatial({ transform, rotate, scale, translate }),
    holdsAll:
      svg ||
      contained ||
      active(transform) ||
      active(translate) ||
      active(rotate) ||
      active(scale) ||
      active(style.offsetPath) ||
      active(style.offsetPosition) ||
      style.transformStyle === 'preserve-3d' ||
      active(style.perspective) ||
      active(style.filter) ||
      active(style.backdropFilter) ||
      active(style.containerType) ||
      /paint|layout|strict|content/.test(contain) ||
      /transform|perspective|filter|translate|rotate|scale|offset|contain/.test(style.willChange),
    overflowX,
    overflowY,
    painted,
    clips:
      active(look.clipPath) || active(look.clip) || painted || cuts(overflowX) || cuts(overflowY),
    inline: display === 'inline' && !svg,
    reversed: {
      x: (style.direction === 'rtl') !== (flex && style.flexDirection === 'row-reverse'),
      y: flex && style.flexDirection === 'column-reverse',
    },
  };
  known.set(node, facts);
  return facts;
}

/**
 * The part of `box` left by the `clip-path` and `clip` of an element whose border box is
 * `own`. Only `inset()` and `rect()` in pixels and percentages are evaluated; any other
 * clip is unknown, and null is returned so that the field is refused.
 */
function clipped(
  style: Pick<Look, 'clipPath' | 'clip' | 'position'>,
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

/** Whether a box with this `position` takes the element with these facts as containing block. */
function contains(position: string, facts: Facts): boolean {
  if (position !== 'absolute' && position !== 'fixed') return true;
  if (facts.holdsAll) return true;
  return position === 'absolute' && active(facts.position) && facts.position !== 'static';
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

/** An ancestor that clips, with the ones above it. */
interface Clipper {
  readonly node: Element;
  readonly facts: Facts;
  /** Whether it is, or lies outside, the containing block of the field's box. */
  readonly holds: boolean;
  readonly above: Clipper | null;
}

/**
 * What an element and everything above it do to a box below, for one `position` of that
 * box. It is the same for every field under the element, so a pass works it out once.
 */
interface Above {
  readonly opacity: number;
  readonly masked: boolean;
  readonly backface: boolean;
  readonly spatial: boolean;
  /** Nearest first. */
  readonly clippers: Clipper | null;
  /** `position` of the outermost box reached: `fixed` when that box stays in the viewport. */
  readonly position: string;
}

/** Positions differ only in which ancestors hold the box: fixed, absolute, any other. */
const slot = (position: string): 0 | 1 | 2 =>
  position === 'fixed' ? 2 : position === 'absolute' ? 1 : 0;

interface Pass {
  readonly view: Window;
  readonly facts: WeakMap<Element, Facts>;
  readonly above: readonly [
    WeakMap<Element, Above>,
    WeakMap<Element, Above>,
    WeakMap<Element, Above>,
  ];
}

/** Walks up the flat tree from `start`, for a box below it with the given `position`. */
function aboveFrom(start: Element | null, position: string, pass: Pass): Above {
  const pending: { node: Element; from: 0 | 1 | 2; facts: Facts; holds: boolean }[] = [];
  let above: Above | undefined;
  for (let node = start; node; node = flatStep(node).next) {
    above = pass.above[slot(position)].get(node);
    if (above) break;
    const facts = factsOf(node, pass.view, pass.facts);
    const holds = facts.boxed && contains(position, facts);
    pending.push({ node, from: slot(position), facts, holds });
    if (holds) position = facts.position;
  }
  above ??= {
    opacity: 1,
    masked: false,
    backface: false,
    spatial: false,
    clippers: null,
    position,
  };
  for (let index = pending.length - 1; index >= 0; index--) {
    const { node, from, facts, holds } = pending[index];
    if (facts.boxed) {
      above = {
        opacity: above.opacity * facts.opacity,
        masked: above.masked || facts.masked,
        backface: above.backface || facts.backface,
        spatial: above.spatial || facts.spatial,
        clippers: facts.clips ? { node, facts, holds, above: above.clippers } : above.clippers,
        position: above.position,
      };
    }
    pass.above[from].set(node, above);
  }
  return above;
}

/** Geometry of a clipping ancestor: the same for every field below it. */
interface Frame {
  readonly box: Box;
  readonly scale: { readonly x: number; readonly y: number };
  readonly scroll: ScrollState;
}

/** The viewport, and the overflow that applies to it. */
interface Port {
  readonly state: ReturnType<Layout['viewport']>;
  /** The element whose overflow the viewport takes: the root's, or else the body's. */
  readonly from: Element | null;
  readonly x: string | undefined;
  readonly y: string | undefined;
  readonly rtl: boolean;
}

function portOf(view: Window, root: Element | null, body: Element | null): Port {
  const rootStyle = root && view.getComputedStyle(root);
  const own = !!rootStyle && (cuts(rootStyle.overflowX) || cuts(rootStyle.overflowY));
  const from = own ? root : body;
  const style = own ? rootStyle : body && view.getComputedStyle(body);
  return {
    state: layout.current.viewport(view),
    from,
    x: style?.overflowX,
    y: style?.overflowY,
    rtl: rootStyle?.direction === 'rtl',
  };
}

/**
 * Null when the control can be seen, or can be scrolled into view; otherwise the reason.
 * Evaluated on the live element each time, so the writer's recheck covers a field hidden
 * after it was detected. `control` may be any element: a frame is judged the same way.
 */
export function visibilityRefusal(control: Element): string | null {
  const { current } = layout;
  // The browser's own answer comes first: it costs no style walk.
  if (current.rendered(control) === false) return 'hidden-field';
  const document = prop(control, 'ownerDocument');
  const view = prop(document, 'defaultView');
  // A document without a window has no layout to judge. It is never the page's own
  // document, and the writer refuses it.
  if (!view) return null;

  let box = current.box(control);
  if (tooSmall(box)) return 'invisible-field';
  const pass: Pass = {
    view,
    facts: remembered('facts'),
    above: [remembered('above:0'), remembered('above:1'), remembered('above:2')],
  };
  // The control's own style is read for this control only: no more of it than is used.
  // (A control with `display: contents` has no box, and was refused above for its size.)
  const style = view.getComputedStyle(control);
  const own = lookOf(style);
  const above = aboveFrom(flatStep(control).next, own.position, pass);
  if (!(own.opacity * above.opacity >= MIN_OPACITY)) return 'invisible-field';
  if (own.masked || above.masked) return 'invisible-field';
  // With `backface-visibility: hidden`, a box turned away from the viewer is not painted.
  // Which way it faces is not worked out: any turn out of the plane refuses.
  if ((own.backface || above.backface) && (spatial(style) || above.spatial))
    return 'invisible-field';

  if (active(own.clipPath) || active(own.clip)) {
    const cut = clipped(own, box, box, current.scale(control, box));
    if (!cut || tooSmall(cut)) return 'invisible-field';
    box = cut;
  }
  const frames = remembered<Element, Frame>('frame');
  const ports = remembered<Document, Port>('port');
  let port = ports.get(document);
  if (!port) {
    port = portOf(view, prop(document, 'documentElement'), prop(document, 'body'));
    ports.set(document, port);
  }
  const root = prop(document, 'documentElement');
  for (let clipper = above.clippers; clipper; clipper = clipper.above) {
    const { node, facts, holds } = clipper;
    let frame = frames.get(node);
    if (!frame) {
      const bounds = current.box(node);
      frame = { box: bounds, scale: current.scale(node, bounds), scroll: current.scroll(node) };
      frames.set(node, frame);
    }
    // `clip-path` and `clip` cut every descendant, whatever its containing block.
    const cut = clipped(facts, box, frame.box, frame.scale);
    if (!cut || tooSmall(cut)) return 'invisible-field';
    box = cut;

    // Overflow clips only the boxes this one contains, and not through an inline box.
    // On the root, and on a body whose overflow the viewport takes, it belongs to the
    // viewport, which is handled below.
    if (!holds || facts.inline || node === root || node === port.from) continue;
    const axis = (value: string): string => (facts.painted && !cuts(value) ? 'clip' : value);
    const next = clip(
      box,
      frame.box,
      [axis(facts.overflowX), axis(facts.overflowY)],
      frame.scroll,
      frame.scale,
      facts.reversed,
    );
    if (!next) return 'invisible-field';
    box = next;
  }

  // A box fixed to the viewport does not scroll with the document, and no box does on an
  // axis where the viewport cannot be scrolled; any other must lie in the document's
  // scrollable area.
  const mode = (overflow: string | undefined): string =>
    above.position === 'fixed' || overflow === 'hidden' || overflow === 'clip' ? 'clip' : 'auto';
  return clip(
    box,
    port.state.box,
    [mode(port.x), mode(port.y)],
    port.state,
    { x: 1, y: 1 },
    { x: port.rtl, y: false },
  )
    ? null
    : 'invisible-field';
}
