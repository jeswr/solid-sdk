// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectFields,
  type FormFillElement,
  fieldRefusalReason,
  scanOpenShadowRoots,
} from '../src/content/formfill/detect';
import { call, flatStep, prop, reader, remembered, scanPass } from '../src/content/formfill/dom';
import {
  browserLayout,
  layout,
  MIN_OPACITY,
  MIN_VISIBLE_SIDE,
  visibilityRefusal,
} from '../src/content/formfill/visibility';
import { writeValue } from '../src/content/formfill/write';
import { attachShadowTemplates } from './fixtures/forms/corpus';
import { fakeLayout, fakeViewport, type Placement, place } from './fixtures/layout';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  document.body.removeAttribute('style');
});

const trees = ['light', 'shadow'] as const;
type Tree = (typeof trees)[number];

/** Mount `html` in the light DOM, or inside an open shadow root. */
function mount(html: string, tree: Tree = 'light'): void {
  document.body.innerHTML =
    tree === 'light' ? html : `<x-h><template shadowrootmode="open">${html}</template></x-h>`;
  attachShadowTemplates(document.body);
}

function find<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const direct = root.querySelector<T>(selector);
  if (direct) return direct;
  for (const element of Array.from(root.querySelectorAll('*'))) {
    if (element.shadowRoot?.querySelector(selector)) return find<T>(selector, element.shadowRoot);
  }
  throw new Error(`no ${selector}`);
}
const field = () => find<HTMLInputElement>('#t');

/** Computed style jsdom cannot produce (it has no `clip: rect(auto …)`, for one). */
function compute(overrides: Map<Element, Record<string, string>>): void {
  // The window the code under test reaches: jsdom's own, not vitest's patched global.
  const view = prop(document, 'defaultView')!;
  const real = view.getComputedStyle.bind(view);
  vi.spyOn(view, 'getComputedStyle').mockImplementation((element: Element) => {
    const extra = overrides.get(element);
    return extra
      ? ({ ...styleOf(real(element)), ...extra } as unknown as CSSStyleDeclaration)
      : real(element);
  });
}
const STYLE_KEYS = [
  'display',
  'visibility',
  'opacity',
  'filter',
  'position',
  'overflowX',
  'overflowY',
  'clip',
  'clipPath',
  'contain',
  'direction',
  'flexDirection',
  'transform',
  'perspective',
  'willChange',
  'containerType',
] as const;
const styleOf = (style: CSSStyleDeclaration) =>
  Object.fromEntries(STYLE_KEYS.map((key) => [key, style[key as keyof CSSStyleDeclaration]]));

/** Refused at detection and, independently, when the writer rechecks the same element. */
function expectRefused(control: FormFillElement, reason = 'invisible-field'): void {
  expect(fieldRefusalReason(control)).toBe(reason);
  expect(detectFields(document).map(({ element }) => element)).not.toContain(control);
  const event = vi.fn();
  control.addEventListener('input', event);
  expect(writeValue(control, 'alex@example.test', { overwrite: true })).toBe(false);
  expect(control.value).toBe('');
  expect(event).not.toHaveBeenCalled();
}
function expectFilled(control: FormFillElement): void {
  expect(fieldRefusalReason(control)).toBeNull();
  expect(detectFields(document).map(({ element }) => element)).toContain(control);
  expect(writeValue(control, 'alex@example.test')).toBe(true);
  expect(control.value).toBe('alex@example.test');
}

const F = '<input id="t" autocomplete="email">';
const styled = (style: string) => `<input id="t" autocomplete="email" style="${style}">`;
const within = (style: string, inner = F) => `<div id="w" style="${style}">${inner}</div>`;
const CLIP = 'overflow-x:hidden;overflow-y:hidden';
const SCROLL = 'overflow-x:auto;overflow-y:auto';

interface Case {
  readonly html: string;
  /** Boxes and scroll state by selector; unplaced elements are 200 by 20 at (10, 10). */
  readonly at?: Readonly<Record<string, Placement>>;
  readonly viewport?: Partial<typeof fakeViewport>;
  /** Computed style by selector, for values jsdom's own cascade cannot give. */
  readonly computed?: Readonly<Record<string, Record<string, string>>>;
}

function arrange({ html, at = {}, viewport = {}, computed }: Case, tree: Tree): HTMLInputElement {
  mount(html, tree);
  for (const [selector, placement] of Object.entries(at)) place(find(selector), placement);
  Object.assign(fakeViewport, viewport);
  if (computed)
    compute(new Map(Object.entries(computed).map(([selector, style]) => [find(selector), style])));
  return field();
}

const hidden: Record<string, Case> = {
  'opacity 0 on the field': { html: styled('opacity:0') },
  'opacity 0 on an ancestor': { html: within('opacity:0') },
  'opacity multiplied down through ancestors': {
    html: within('opacity:0.3', within('opacity:0.3')),
  },
  'filter: opacity(0) on an ancestor': { html: within('filter:opacity(0)') },
  'filter: opacity(5%) on the field': { html: styled('filter:blur(1px) opacity(5%)') },
  'a browser answer of not rendered': { html: F, at: { '#t': { rendered: false } } },
  'zero width and height': { html: F, at: { '#t': { box: [10, 10, 0, 0] } } },
  'a sliver of height': { html: F, at: { '#t': { box: [10, 10, 200, MIN_VISIBLE_SIDE - 1] } } },
  'a sliver of width': { html: F, at: { '#t': { box: [10, 10, MIN_VISIBLE_SIDE - 1, 20] } } },
  'transform: scale(0), which leaves an empty box': {
    html: within('transform:scale(0)'),
    at: { '#t': { box: [110, 20, 0, 0] } },
  },
  'a box that is not a number': { html: F, at: { '#t': { box: [Number.NaN, 10, 200, 20] } } },
  'a zero-size ancestor that clips': {
    html: within(CLIP),
    at: { '#w': { box: [10, 10, 0, 0] } },
  },
  'max-height: 0 on a clipping ancestor': {
    html: within(`max-height:0;${CLIP}`),
    at: { '#w': { box: [10, 10, 200, 0] } },
  },
  'a clipping ancestor too narrow to show the field': {
    html: within(CLIP),
    at: { '#w': { box: [10, 10, 4, 20] } },
  },
  'below the edge of an ancestor that clips and cannot be scrolled': {
    html: within(CLIP),
    at: { '#w': { box: [10, 10, 200, 20] }, '#t': { box: [10, 30, 200, 20] } },
  },
  'overflow: clip on one axis only': {
    html: within('overflow-x:clip;overflow-y:visible'),
    at: { '#w': { box: [10, 10, 200, 20] }, '#t': { box: [400, 10, 200, 20] } },
  },
  'overflow: clip on the vertical axis only': {
    html: within('overflow-x:visible;overflow-y:clip'),
    at: { '#w': { box: [10, 10, 200, 20] }, '#t': { box: [10, 400, 200, 20] } },
  },
  'paint containment around a zero box': {
    html: within('contain:paint'),
    at: { '#w': { box: [10, 10, 0, 0] } },
  },
  'paint containment with one axis scrolling': {
    html: within('contain:paint;overflow-x:auto;overflow-y:visible'),
    at: { '#w': { box: [10, 10, 200, 20] }, '#t': { box: [10, 60, 200, 20] } },
  },
  'clip-path: inset(100%) on an ancestor': { html: within('clip-path:inset(100%)') },
  'clip-path: inset(50%) on the field': { html: styled('clip-path:inset(50%)') },
  'clip-path with four pixel insets': {
    html: within('clip-path:inset(0px 100px 0px 96px)'),
  },
  'clip-path with pixel insets under a transform scale': {
    html: within('clip-path:inset(0px 50px)'),
    at: { '#w': { scale: { x: 2, y: 2 } } },
  },
  'a clip-path this rule cannot evaluate': { html: within('clip-path:circle(0)') },
  'a clip-path inset in units it cannot evaluate': { html: within('clip-path:inset(calc(1em))') },
  'a clip-path inset with too many values': {
    html: within('clip-path:inset(0px 0px 0px 0px 0px)'),
  },
  'clip: rect(0 0 0 0) on an absolutely positioned field': {
    html: styled('position:absolute;clip:rect(0px, 0px, 0px, 0px)'),
  },
  'clip: rect with automatic edges that still leaves a sliver': {
    html: F,
    computed: { '#t': { position: 'fixed', clip: 'rect(auto 3px auto auto)' } },
  },
  'a clip this rule cannot evaluate': {
    html: F,
    computed: { '#t': { position: 'absolute', clip: 'rect(1em, 2em, 3em, 4em)' } },
  },
  'a clip with the wrong number of edges': {
    html: F,
    computed: { '#t': { position: 'absolute', clip: 'rect(0px, 0px)' } },
  },
  'positioned off-screen to the left': {
    html: styled('position:absolute;left:-9999px'),
    at: { '#t': { box: [-9999, 10, 200, 20] } },
  },
  'positioned off-screen above': {
    html: styled('position:absolute;top:-9999px'),
    at: { '#t': { box: [10, -9999, 200, 20] } },
  },
  'positioned past the end of the document': {
    html: F,
    at: { '#t': { box: [10, 6000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
  },
  'fixed outside the viewport, however far the document scrolls': {
    html: styled('position:fixed;top:-9999px'),
    at: { '#t': { box: [10, -9999, 200, 20] } },
    viewport: { scroll: [0, 9999, 1024, 20000] },
  },
  'fixed below the viewport': {
    html: styled('position:fixed'),
    at: { '#t': { box: [10, 2000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
  },
  'before the start of a scroller, where scrolling cannot reach': {
    html: within(`position:relative;${SCROLL}`, styled('position:absolute;top:-500px')),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [0, 0, 200, 1000] },
      '#t': { box: [10, -490, 200, 20] },
    },
  },
  'past the end of a right-to-left scroller': {
    html: within(`direction:rtl;${SCROLL}`),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [0, 0, 1000, 100] },
      '#t': { box: [400, 10, 200, 20] },
    },
  },
  'a scroller with no room to show anything': {
    html: within(SCROLL),
    at: { '#w': { box: [10, 10, 200, 4], scroll: [0, 0, 200, 1000] } },
  },
  'absolutely positioned inside a positioned zero box that clips': {
    html: within(`position:relative;${CLIP}`, styled('position:absolute')),
    at: { '#w': { box: [10, 10, 0, 0] } },
  },
  'fixed inside a transformed zero box that clips': {
    html: within(`transform:translateX(1px);${CLIP}`, styled('position:fixed')),
    at: { '#w': { box: [10, 10, 0, 0] } },
  },
  // Chromium serialises `opacity(0.0000001)` in exponent form.
  'filter: opacity() in exponent notation': {
    html: within(''),
    computed: { '#w': { filter: 'opacity(1e-07)' } },
  },
  'filter: opacity() with a bare decimal point': {
    html: F,
    computed: { '#t': { filter: 'blur(1px) opacity(.05)' } },
  },
  'filter: opacity() above 100%, which cannot undo a transparent ancestor': {
    html: within('opacity:0.05'),
    computed: { '#t': { filter: 'opacity(300%)' } },
  },
  'filter: opacity() with an argument it cannot evaluate': {
    html: within(''),
    computed: { '#w': { filter: 'opacity(calc(1 / 3))' } },
  },
  'filter: url(), an SVG filter that can paint nothing': {
    html: within(''),
    computed: { '#w': { filter: 'url("#flood")' } },
  },
  'a filter function it does not know': {
    html: F,
    computed: { '#t': { filter: 'blur(1px) vanish(1)' } },
  },
  'a filter value it cannot read as a list of functions': {
    html: F,
    computed: { '#t': { filter: 'drop-shadow(color-mix(in srgb, rgb(0, 0, 0), red) 1px 1px)' } },
  },
  'mask-image on an ancestor': {
    html: within(''),
    computed: { '#w': { maskImage: 'linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0))' } },
  },
  'mask-image on the field': {
    html: F,
    computed: { '#t': { maskImage: 'url("mask.png")' } },
  },
  '-webkit-mask-image on an ancestor': {
    html: within(''),
    computed: { '#w': { webkitMaskImage: 'linear-gradient(transparent, transparent)' } },
  },
  'an SVG mask on an ancestor': {
    html: within(''),
    computed: { '#w': { mask: 'url("#m")' } },
  },
  '-webkit-mask-box-image on an ancestor': {
    html: within(''),
    computed: { '#w': { webkitMaskBoxImageSource: 'url("m.png")' } },
  },
  'backface-visibility: hidden on a field turned in 3D': {
    html: F,
    computed: {
      '#t': {
        backfaceVisibility: 'hidden',
        transform: 'matrix3d(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1)',
      },
    },
  },
  'backface-visibility: hidden on a field under an ancestor turned in 3D': {
    html: within(''),
    computed: { '#t': { backfaceVisibility: 'hidden' }, '#w': { rotate: 'y 180deg' } },
  },
  'backface-visibility: hidden on an ancestor, with the field flipped by `scale`': {
    html: within(''),
    computed: { '#w': { backfaceVisibility: 'hidden' }, '#t': { scale: '1 1 -1' } },
  },
  'backface-visibility: hidden on an ancestor moved in depth by `translate`': {
    html: within(''),
    computed: { '#w': { backfaceVisibility: 'hidden', translate: '0px 0px 10px' } },
  },
  'backface-visibility: hidden with a transform that is not a flat matrix': {
    html: within(''),
    computed: { '#w': { backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' } },
  },
  'content-visibility: auto around a zero box, which contains paint': {
    html: within(''),
    at: { '#w': { box: [10, 10, 0, 0] } },
    computed: { '#w': { contentVisibility: 'auto' } },
  },
  'inside a zero-size <svg>, which clips though it is inline': {
    html: `<svg id="w" width="0" height="0"><foreignObject width="200" height="40">${F}</foreignObject></svg>`,
    at: { '#w': { box: [10, 10, 0, 0] } },
    computed: { '#w': { display: 'inline', overflowX: 'hidden', overflowY: 'hidden' } },
  },
  'absolutely positioned inside a foreignObject of a zero-size <svg>': {
    html: `<svg id="w" width="0" height="0"><foreignObject width="200" height="40">${styled('position:absolute')}</foreignObject></svg>`,
    at: { '#w': { box: [10, 10, 0, 0] } },
    computed: { '#w': { display: 'inline', overflowX: 'hidden', overflowY: 'hidden' } },
  },
  'far down a page whose root cannot be scrolled': {
    html: F,
    at: { '#t': { box: [10, 3000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
    computed: { html: { overflowX: 'hidden', overflowY: 'hidden' } },
  },
  'far down a page whose body makes the viewport unscrollable': {
    html: F,
    at: { body: { box: [0, 0, 1024, 100] }, '#t': { box: [10, 3000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
    computed: { body: { overflowX: 'hidden', overflowY: 'hidden' } },
  },
  'far to the right of a page that cannot be scrolled sideways': {
    html: F,
    at: { '#t': { box: [2560, 10, 200, 20] } },
    viewport: { scroll: [0, 0, 5000, 768] },
    computed: { html: { overflowX: 'hidden', overflowY: 'auto' } },
  },
  'far down a page whose root clips on the vertical axis only': {
    html: F,
    at: { '#t': { box: [10, 6000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 9000] },
    computed: { html: { overflowX: 'visible', overflowY: 'clip' } },
  },
  'a body that scrolls on its own, with the field before its start': {
    html: F,
    at: {
      body: { box: [0, 0, 1024, 768], scroll: [0, 0, 1024, 3000] },
      '#t': { box: [10, -500, 200, 20] },
    },
    computed: {
      html: { overflowX: 'hidden', overflowY: 'hidden' },
      body: { overflowX: 'auto', overflowY: 'auto' },
    },
  },
};

const visible: Record<string, Case> = {
  'an ordinary field': { html: F },
  'a field at the smallest size that counts': {
    html: F,
    at: { '#t': { box: [10, 10, MIN_VISIBLE_SIDE, MIN_VISIBLE_SIDE] } },
  },
  'opacity at the threshold': { html: within(`opacity:${MIN_OPACITY}`) },
  'half transparent, with a filter that also fades': {
    html: within('opacity:0.5;filter:opacity(50%)'),
  },
  'a label and an icon layered over the field': {
    html: `<div style="position:relative"><label for="t" style="position:absolute">Email</label>
      <span style="position:absolute">@</span>${F}</div>`,
  },
  'below the fold of the document': {
    html: F,
    at: { '#t': { box: [10, 3000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
  },
  'above the viewport of a scrolled document': {
    html: F,
    at: { '#t': { box: [10, -1500, 200, 20] } },
    viewport: { scroll: [0, 2000, 1024, 5000] },
  },
  'at the far side of a right-to-left document': {
    html: F,
    at: { '#t': { box: [-800, 10, 200, 20] } },
    viewport: { scroll: [0, 0, 2000, 768] },
    computed: { html: { direction: 'rtl' } },
  },
  'below the fold of a scrolled container': {
    html: within(SCROLL),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [0, 0, 200, 1000] },
      '#t': { box: [10, 900, 200, 20] },
    },
  },
  'scrolled past, above a scrolled container': {
    html: within(SCROLL),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [0, 500, 200, 1000] },
      '#t': { box: [10, -400, 200, 20] },
    },
  },
  'below the fold of a container inside a page whose body clips': {
    html: within(SCROLL),
    at: {
      body: { box: [0, 0, 1024, 768] },
      '#w': { box: [0, 0, 1024, 768], scroll: [0, 0, 1024, 4000] },
      '#t': { box: [10, 3000, 200, 20] },
    },
    computed: {
      html: { overflowX: 'hidden', overflowY: 'hidden' },
      body: { overflowX: 'hidden', overflowY: 'hidden' },
    },
  },
  // The body's own box clips nothing: its overflow belongs to the viewport, which here
  // scrolls down. (With `hidden` on both axes the viewport cannot scroll: see above.)
  'far down a page whose body takes the viewport scrolling': {
    html: F,
    at: { body: { box: [0, 0, 1024, 100] }, '#t': { box: [10, 3000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
    computed: { body: { overflowX: 'hidden', overflowY: 'auto' } },
  },
  'in view on a page that cannot be scrolled': {
    html: F,
    viewport: { scroll: [0, 0, 1024, 5000] },
    computed: { html: { overflowX: 'hidden', overflowY: 'hidden' } },
  },
  'fixed in view on a page whose body makes the viewport unscrollable': {
    html: styled('position:fixed'),
    at: { body: { box: [0, 0, 1024, 0] } },
    computed: { body: { overflowX: 'hidden', overflowY: 'hidden' } },
  },
  'filters that leave the field to be seen': {
    html: within(''),
    computed: {
      '#w': { filter: 'blur(1px) drop-shadow(rgb(0, 0, 0) 1px 1px 2px) opacity(0.5)' },
      '#t': { filter: 'grayscale(1) opacity(1E+0) opacity(50%)' },
    },
  },
  'mask properties that are set to no mask': {
    html: within(''),
    computed: {
      '#w': {
        maskImage: 'none',
        webkitMaskImage: 'none',
        mask: 'none repeat',
        webkitMaskBoxImageSource: 'none',
      },
    },
  },
  'backface-visibility: hidden with flat transforms only': {
    html: within(''),
    computed: {
      '#w': {
        backfaceVisibility: 'hidden',
        transform: 'matrix(1, 0, 0, 1, 0, 0)',
        rotate: '45deg',
      },
      '#t': { backfaceVisibility: 'hidden', scale: '-1 1', translate: '10px 2px' },
    },
  },
  'turned in 3D, with both faces showing': {
    html: within(''),
    computed: { '#w': { rotate: 'x 10deg' }, '#t': { scale: '1 1 2' } },
  },
  'inside an <svg> it fits in': {
    html: `<svg id="w" width="300" height="60"><foreignObject width="200" height="40">${F}</foreignObject></svg>`,
    at: { '#w': { box: [0, 0, 300, 60] } },
    computed: { '#w': { display: 'inline', overflowX: 'hidden', overflowY: 'hidden' } },
  },
  'content-visibility: auto around a box the field fits in': {
    html: within(''),
    computed: { '#w': { contentVisibility: 'auto' } },
  },
  'far down a page whose root element has overflow set': {
    html: F,
    at: { html: { box: [0, 0, 1024, 100] }, '#t': { box: [10, 3000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
    computed: { html: { overflowX: 'hidden', overflowY: 'auto' } },
  },
  'at the far end of a right-to-left scroller': {
    html: within(`direction:rtl;${SCROLL}`),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [0, 0, 1000, 100] },
      '#t': { box: [-700, 10, 200, 20] },
    },
  },
  'in a scroller already scrolled towards its start': {
    html: within(SCROLL),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [-300, 0, 1000, 100] },
      '#t': { box: [-400, 10, 200, 20] },
    },
  },
  'above the view of a reversed flex scroller': {
    html: within(`display:flex;flex-direction:column-reverse;${SCROLL}`),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [0, 0, 200, 1000] },
      '#t': { box: [10, -800, 200, 20] },
    },
  },
  'at the far end of a row-reversed flex scroller': {
    html: within(`display:flex;flex-direction:row-reverse;${SCROLL}`),
    at: {
      '#w': { box: [10, 10, 200, 100], scroll: [0, 0, 1000, 100] },
      '#t': { box: [-700, 10, 200, 20] },
    },
  },
  'in a scaled scroller, measured in its own pixels': {
    html: within(SCROLL),
    at: {
      '#w': { box: [10, 10, 400, 200], scroll: [0, 0, 200, 1000], scale: { x: 2, y: 2 } },
      '#t': { box: [10, 1900, 400, 40] },
    },
  },
  'inside a clipping ancestor it fits in': { html: within(CLIP) },
  'partly cut by a clipping ancestor, with enough left': {
    html: within(CLIP),
    at: { '#w': { box: [10, 10, 200, 20] }, '#t': { box: [100, 15, 200, 20] } },
  },
  'absolutely positioned out of a static ancestor that clips': {
    html: `<div style="position:relative">${within(CLIP, styled('position:absolute'))}</div>`,
    at: { '#w': { box: [10, 10, 200, 0] } },
  },
  'fixed in view, inside a positioned zero box that clips': {
    html: within(`position:relative;${CLIP}`, styled('position:fixed')),
    at: { '#w': { box: [10, 10, 0, 0] } },
    viewport: { scroll: [0, 4000, 1024, 5000] },
  },
  'inside a display: contents wrapper, whose clip and opacity do not apply': {
    html: within(`display:contents;opacity:0;clip-path:inset(100%);${CLIP}`),
    at: { '#w': { box: [0, 0, 0, 0] } },
  },
  'inside an inline wrapper, which overflow does not apply to': {
    html: `<span id="w" style="display:inline;${CLIP}">${F}</span>`,
    at: { '#w': { box: [10, 10, 0, 0] } },
  },
  'clip-path: inset(0) with rounded corners': { html: within('clip-path:inset(0% round 8px)') },
  'clip-path with three values that leave the field': {
    html: within('clip-path:inset(2px 10px 2px)'),
  },
  'a clip on a box that is not absolutely positioned': {
    html: within('clip:rect(0px, 0px, 0px, 0px)'),
  },
  'a clip with automatic edges that leaves the field': {
    html: F,
    computed: { '#t': { position: 'absolute', clip: 'rect(auto, auto, auto, 2px)' } },
  },
  'paint containment around a box the field fits in': { html: within('contain:paint') },
};

describe.each(trees)('visibility rule, %s DOM', (tree) => {
  it.each(Object.entries(hidden))('refuses %s', (_, hiding) => {
    const control = arrange(hiding, tree);
    const reason = hiding.at?.['#t']?.rendered === false ? 'hidden-field' : 'invisible-field';
    expectRefused(control, reason);
  });

  it.each(Object.entries(visible))('fills %s', (_, shown) => {
    expectFilled(arrange(shown, tree));
  });

  it.each([
    ['will-change', { willChange: 'transform' }],
    ['perspective', { perspective: '100px' }],
    ['filter', { filter: 'blur(1px)' }],
    ['backdrop-filter', { backdropFilter: 'blur(1px)' }],
    ['container-type', { containerType: 'size' }],
    ['layout containment', { contain: 'layout' }],
    ['translate', { translate: '0px 0.001px' }],
    ['rotate', { rotate: '1deg' }],
    ['scale', { scale: '1.01' }],
    ['transform-style: preserve-3d', { transformStyle: 'preserve-3d' }],
    ['offset-path', { offsetPath: 'path("M 0 0 L 1 1")' }],
    ['offset-position', { offsetPosition: '10px 10px' }],
    ['content-visibility: auto', { contentVisibility: 'auto' }],
    ['will-change: translate', { willChange: 'translate' }],
    ['will-change: rotate', { willChange: 'rotate' }],
    ['will-change: scale', { willChange: 'scale' }],
    ['will-change: offset-path', { willChange: 'offset-path' }],
    ['will-change: contain', { willChange: 'contain' }],
    ['will-change: backdrop-filter', { willChange: 'backdrop-filter' }],
    ['will-change: transform-style', { willChange: 'transform-style' }],
  ])('takes an ancestor with %s as the containing block of a fixed field', (_, style) => {
    const control = arrange(
      {
        html: within(CLIP, styled('position:fixed')),
        at: { '#w': { box: [10, 10, 0, 0] } },
        computed: { '#w': style },
      },
      tree,
    );
    expectRefused(control);
  });

  it('rechecks at write time: a field hidden after detection is not written', () => {
    const control = arrange({ html: within('') }, tree);
    const [detected] = detectFields(document);
    expect(detected.element).toBe(control);
    // jsdom caches computed styles and misses an inline change inside a shadow root;
    // a mutation in the document clears the cache.
    const restyle = (opacity: string) => {
      find('#w').style.opacity = opacity;
      document.body.toggleAttribute('data-restyled');
    };
    restyle('0');
    expect(writeValue(control, 'alex@example.test')).toBe(false);
    restyle('');
    place(control, { box: [-9999, 10, 200, 20] });
    expect(writeValue(control, 'alex@example.test')).toBe(false);
    place(control, { box: [10, 10, 200, 20] });
    expect(writeValue(control, 'alex@example.test')).toBe(true);
  });

  it('lists only the fields that will be filled', () => {
    mount(
      `<form><input id="shown" autocomplete="name">
        <input id="faded" autocomplete="tel" style="opacity:0">
        <div style="${CLIP}" id="w"><input id="boxed" autocomplete="street-address"></div>
        <input id="away" autocomplete="postal-code"></form>`,
      tree,
    );
    place(find('#w'), { box: [10, 10, 0, 0] });
    place(find('#away'), { box: [-9999, 10, 200, 20] });
    expect(detectFields(document).map(({ field }) => field)).toEqual(['name']);
    expect(detectFields(find<HTMLFormElement>('form')).map(({ field }) => field)).toEqual(['name']);
  });
});

describe('visibility rule edges', () => {
  it('does not judge a document without a window', () => {
    const detached = new DOMParser().parseFromString(F, 'text/html');
    expect(visibilityRefusal(detached.querySelector('input')!)).toBeNull();
  });

  it('judges a document that has no root element left', () => {
    mount(F);
    const control = field();
    vi.spyOn(Document.prototype, 'documentElement', 'get').mockReturnValue(
      null as unknown as HTMLElement,
    );
    expect(visibilityRefusal(control)).toBeNull();
  });

  it('judges a field in a document that has no body', () => {
    mount(F);
    const control = field();
    document.documentElement.append(control);
    const body = document.body;
    body.remove();
    try {
      expect(visibilityRefusal(control)).toBeNull();
      place(control, { box: [10, 6000, 200, 20] });
      expect(visibilityRefusal(control)).toBe('invisible-field');
    } finally {
      control.remove();
      document.documentElement.append(body);
    }
  });

  it('refuses a field when layout cannot be read at all', () => {
    mount(F);
    layout.current = {
      ...fakeLayout,
      box() {
        throw new TypeError('not a function');
      },
    };
    expectRefused(field(), 'unreadable-field');
  });
});

describe('browser layout', () => {
  it('asks checkVisibility for opacity, visibility and skipped content', () => {
    mount(F);
    expect(browserLayout.rendered(field())).toBeUndefined();
    const checkVisibility = vi.fn(() => false);
    Object.assign(Element.prototype, { checkVisibility });
    try {
      // An own property, as a page's named element would be, is not consulted.
      Object.defineProperty(field(), 'checkVisibility', { value: () => true });
      expect(browserLayout.rendered(field())).toBe(false);
      expect(checkVisibility).toHaveBeenCalledWith({
        checkVisibilityCSS: true,
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      });
    } finally {
      delete (Element.prototype as Partial<Element>).checkVisibility;
    }
  });

  it('reads boxes, scale and scroll state from the prototypes', () => {
    mount(within('', F));
    const wrapper = find('#w');
    const get = (value: number) => ({ configurable: true, get: () => value });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 1,
      top: 2,
      right: 401,
      bottom: 42,
    } as DOMRect);
    Object.defineProperties(HTMLElement.prototype, {
      offsetWidth: get(200),
      offsetHeight: get(20),
    });
    Object.defineProperties(Element.prototype, {
      scrollLeft: get(3),
      scrollTop: get(4),
      scrollWidth: get(500),
      scrollHeight: get(600),
    });
    // Named-element shadows on the instance change nothing.
    for (const name of ['getBoundingClientRect', 'offsetWidth', 'scrollTop', 'scrollHeight'])
      Object.defineProperty(wrapper, name, { value: field() });
    const box = browserLayout.box(wrapper);
    expect(box).toEqual({ left: 1, top: 2, right: 401, bottom: 42 });
    expect(browserLayout.scale(wrapper, box)).toEqual({ x: 2, y: 2 });
    expect(browserLayout.scroll(wrapper)).toEqual({ left: 3, top: 4, width: 500, height: 600 });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    expect(browserLayout.scale(svg, box)).toEqual({ x: 1, y: 1 });
    expect(browserLayout.viewport(window)).toEqual({
      box: { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
      left: 0,
      top: 0,
      width: 500,
      height: 600,
    });
    vi.spyOn(Document.prototype, 'documentElement', 'get').mockReturnValue(
      null as unknown as HTMLElement,
    );
    expect(browserLayout.viewport(window)).toMatchObject({ width: 0, height: 0 });
  });

  it('is the layout in use unless a test supplies another', async () => {
    vi.resetModules();
    const fresh = await import('../src/content/formfill/visibility');
    expect(fresh.layout.current).toBe(fresh.browserLayout);
    // jsdom lays nothing out: with the browser's layout every box is empty, and refused.
    mount(F);
    expect(fresh.visibilityRefusal(field())).toBe('invisible-field');
  });
});

/**
 * A form exposes its named controls as properties that shadow the built-in ones. jsdom
 * does not implement that, so each test defines the shadowing property on the form, as
 * the browser would for `<input name="…" form="f">`. e2e/tests/formfill-visibility.spec.ts
 * runs these names as real markup in Chromium, and four more that cannot be run here:
 * `parentElement`, `getAttribute`, `hasAttribute` and `ownerDocument`. jsdom's own selector
 * engine (nwsapi) reads those off the instance while it matches `:disabled` or resolves a
 * computed style, so shadowing them breaks jsdom itself before this code is reached.
 */
const FORM_NAMES = [
  'assignedSlot',
  'parentNode',
  'host',
  'getRootNode',
  'matches',
  'closest',
  'namespaceURI',
  'nodeType',
  'isConnected',
  'elements',
  'shadowRoot',
  'getBoundingClientRect',
  'tagName',
] as const;

function shadowProperty(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { configurable: true, value });
}

describe.each(trees)('named controls that shadow built-in properties, %s DOM', (tree) => {
  it.each(FORM_NAMES)('still refuses a field under an inert ancestor: %s', (name) => {
    mount(
      `<input id="named" type="hidden" name="${name}" form="f">
       <div inert><form id="f"><input id="t" autocomplete="email"></form></div>`,
      tree,
    );
    const form = find<HTMLFormElement>('#f');
    shadowProperty(form, name, find('#named'));
    expectRefused(field(), 'hidden-field');
    expect(detectFields(form)).toEqual([]);
  });

  it.each(FORM_NAMES)('still finds and fills a visible field: %s', (name) => {
    mount(
      `<form id="f"><input id="named" type="hidden" name="${name}">
       <input id="t" autocomplete="email"></form>`,
      tree,
    );
    const form = find<HTMLFormElement>('#f');
    shadowProperty(form, name, find('#named'));
    expect(detectFields(form).map(({ element }) => element.id)).toEqual(['t']);
    expectFilled(field());
  });

  it.each(FORM_NAMES)('still applies a clipping form to its field: %s', (name) => {
    mount(
      `<form id="f" style="${CLIP}"><input id="named" type="hidden" name="${name}">
       <input id="t" autocomplete="email"></form>`,
      tree,
    );
    const form = find<HTMLFormElement>('#f');
    place(form, { box: [10, 10, 0, 0] });
    shadowProperty(form, name, find('#named'));
    expectRefused(field());
  });
});

describe('named elements that shadow the document', () => {
  const names = [
    'defaultView',
    'createTreeWalker',
    'querySelectorAll',
    'nodeType',
    'documentElement',
    'body',
    'scrollingElement',
    'forms',
  ];
  afterEach(() => {
    for (const name of names) delete (document as unknown as Record<string, unknown>)[name];
  });

  it.each(names)('scans and judges as before: %s', (name) => {
    mount(
      `<img name="${name}" alt=""><form><input id="t" autocomplete="email"></form>
       <div inert><input id="gone" autocomplete="name"></div>
       <x-h><template shadowrootmode="open"><input id="deep" autocomplete="tel"></template></x-h>`,
    );
    shadowProperty(document, name, find('img'));
    expect(detectFields(document).map(({ element }) => element.id)).toEqual(['t', 'deep']);
    expect(scanOpenShadowRoots(document).controls.map(({ id }) => id)).toEqual(['deep']);
    expect(fieldRefusalReason(find<HTMLInputElement>('#gone'))).toBe('hidden-field');
    expect(writeValue(field(), 'alex@example.test')).toBe(true);
  });
});

describe('prototype reads', () => {
  it('reads accessors, data properties and methods from the prototype chain', () => {
    mount('<form id="f" class="a"><input name="id"></form>');
    const form = find<HTMLFormElement>('#f');
    shadowProperty(form, 'id', 'shadowed');
    shadowProperty(form, 'getAttribute', 'shadowed');
    expect(prop(form, 'id')).toBe('f');
    expect(call(form, 'getAttribute', 'class')).toBe('a');
    class Plain {
      constant = 1;
    }
    Object.defineProperty(Plain.prototype, 'shared', { value: 2 });
    expect(prop(new Plain() as Plain & { shared: number }, 'shared')).toBe(2);
    // An own property is exactly what a page can plant, so it is never read.
    expect(prop(new Plain(), 'constant')).toBeUndefined();
    expect(prop(Object.create(null) as { missing?: number }, 'missing')).toBeUndefined();
    expect(() => call(form as unknown as { missing(): void }, 'missing')).toThrow(TypeError);
  });

  it('steps up the flat tree through slots, parents and hosts', () => {
    mount(
      `<x-h id="host"><template shadowrootmode="open"><div id="inner"><slot></slot></div></template><b id="slotted"></b></x-h>`,
    );
    const host = find('#host');
    const inner = host.shadowRoot!.querySelector('#inner')!;
    expect(flatStep(find('#slotted'))).toEqual({ next: inner.firstElementChild, crossed: true });
    expect(flatStep(inner.firstElementChild!)).toEqual({ next: inner, crossed: false });
    expect(flatStep(inner)).toEqual({ next: host, crossed: true });
    expect(flatStep(document.documentElement)).toEqual({ next: null, crossed: true });
    expect(flatStep(document.createElement('p'))).toEqual({ next: null, crossed: true });
    const fragment = document.createDocumentFragment();
    const orphan = fragment.appendChild(document.createElement('p'));
    expect(flatStep(orphan)).toEqual({ next: null, crossed: true });
  });
});

describe('fields inside same-origin frames', () => {
  /** A frame in `#w`, holding one field. `depth` 2 puts that frame inside another. */
  function framed(depth = 1): { frames: HTMLIFrameElement[]; control: HTMLInputElement } {
    document.body.innerHTML = '<div id="w"><iframe></iframe></div>';
    const frames = [find<HTMLIFrameElement>('iframe')];
    for (let level = 1; level < depth; level++) {
      const inner = frames[level - 1].contentDocument!;
      inner.body.innerHTML = '<iframe></iframe>';
      frames.push(inner.querySelector('iframe')!);
    }
    const last = frames[depth - 1].contentDocument!;
    last.body.innerHTML = `${F}<input id="second" autocomplete="name">`;
    return { frames, control: last.querySelector<HTMLInputElement>('#t')! };
  }

  it('fills a field in a frame the person can see', () => {
    const { control } = framed();
    expect(fieldRefusalReason(control)).toBeNull();
    expect(writeValue(control, 'alex@example.test')).toBe(true);
  });

  it.each([
    ['transparent', (frame: HTMLIFrameElement) => frame.setAttribute('style', 'opacity:0')],
    ['with the hidden attribute', (frame: HTMLIFrameElement) => frame.toggleAttribute('hidden')],
    ['under an inert ancestor', () => find('#w').toggleAttribute('inert')],
    [
      'placed off-screen',
      (frame: HTMLIFrameElement) => place(frame, { box: [-9999, 10, 300, 150] }),
    ],
    [
      'inside a zero-size box that clips',
      () => {
        find('#w').setAttribute('style', CLIP);
        place(find('#w'), { box: [10, 10, 0, 0] });
      },
    ],
    ['not rendered', (frame: HTMLIFrameElement) => place(frame, { rendered: false })],
  ])('refuses a field in a frame that is %s', (_, hide) => {
    const { frames, control } = framed();
    hide(frames[0]);
    expect(fieldRefusalReason(control)).toBe('hidden-frame');
    expect(detectFields(control.ownerDocument).map(({ element }) => element)).toEqual([]);
    expect(writeValue(control, 'alex@example.test', { overwrite: true })).toBe(false);
    expect(control.value).toBe('');
  });

  it('walks the whole chain: a visible frame inside a hidden one is refused', () => {
    const { frames, control } = framed(2);
    expect(fieldRefusalReason(control)).toBeNull();
    frames[0].setAttribute('style', 'opacity:0');
    expect(fieldRefusalReason(control)).toBe('hidden-frame');
    frames[0].removeAttribute('style');
    place(frames[1], { box: [10, 10, 2, 2] });
    expect(fieldRefusalReason(control)).toBe('hidden-frame');
  });

  it('refuses an unreadable intermediate frame', () => {
    const { frames, control } = framed();
    frames[0].setAttribute('style', 'opacity:0');
    // What a frame under a parent of another origin sees.
    Object.defineProperty(control.ownerDocument.defaultView, 'frameElement', { value: null });
    expect(fieldRefusalReason(control)).toBe('hidden-frame');
    expect(writeValue(control, 'alex@example.test')).toBe(false);
    expect(control.value).toBe('');
  });

  it('refuses a frame element that has no window of its own', () => {
    const { frames, control } = framed();
    const detached = new DOMParser().parseFromString('<iframe></iframe>', 'text/html');
    Object.defineProperty(control.ownerDocument.defaultView, 'frameElement', {
      value: detached.querySelector('iframe'),
    });
    frames[0].setAttribute('style', 'opacity:0');
    expect(fieldRefusalReason(control)).toBe('hidden-frame');
    expect(writeValue(control, 'alex@example.test')).toBe(false);
    expect(control.value).toBe('');
  });

  it('judges the frame once for every field in it during a pass', () => {
    const { frames, control } = framed();
    frames[0].setAttribute('style', 'opacity:0');
    const second = control.ownerDocument.querySelector<HTMLInputElement>('#second')!;
    const box = vi.spyOn(layout.current, 'box');
    scanPass(() => {
      expect(fieldRefusalReason(control)).toBe('hidden-frame');
      expect(fieldRefusalReason(second)).toBe('hidden-frame');
    });
    expect(box.mock.calls.filter(([element]) => element === frames[0])).toHaveLength(1);
  });
});

describe('a pass over the page', () => {
  it('reads each ancestor once, however many fields lie under it', () => {
    mount(
      `<div id="w" style="${CLIP}"><p><input id="t" autocomplete="email"></p>
        <p><input id="u" autocomplete="name"></p><p><input id="v" autocomplete="tel"></p></div>`,
    );
    const view = prop(document, 'defaultView')!;
    const styles = vi.spyOn(view, 'getComputedStyle');
    const boxes = vi.spyOn(layout.current, 'box');
    const wrapper = find('#w');
    const reads = () => styles.mock.calls.filter(([element]) => element === wrapper).length;
    expect(scanPass(() => detectFields(document).map(({ field }) => field))).toEqual([
      'email',
      'name',
      'tel',
    ]);
    // Once for the hidden walk and once for the visibility walk; its box once.
    expect(reads()).toBe(2);
    expect(boxes.mock.calls.filter(([element]) => element === wrapper)).toHaveLength(1);
    // Outside a pass nothing is remembered: every field reads its ancestors again.
    styles.mockClear();
    detectFields(document);
    expect(reads()).toBe(6);
  });

  it('gives the same answers as judging each field alone', () => {
    mount(
      `<div style="opacity:0.2"><input id="a" autocomplete="name">
        <div style="opacity:0.2"><input id="b" autocomplete="email"></div>
        <div style="position:relative;${CLIP}" id="w">
          <input id="c" autocomplete="tel"><input id="d" autocomplete="postal-code" style="position:fixed">
          <input id="e" autocomplete="street-address" style="position:absolute">
        </div></div>`,
    );
    place(find('#w'), { box: [10, 10, 0, 0] });
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const alone = ids.map((id) => fieldRefusalReason(find<HTMLInputElement>(`#${id}`)));
    expect(alone).toEqual([null, 'invisible-field', 'invisible-field', null, 'invisible-field']);
    for (const order of [ids, [...ids].reverse()]) {
      const together = scanPass(() =>
        Object.fromEntries(
          order.map((id) => [id, fieldRefusalReason(find<HTMLInputElement>(`#${id}`))]),
        ),
      );
      expect(ids.map((id) => together[id])).toEqual(alone);
    }
  });

  it('remembers a verdict only until the pass ends', () => {
    mount(within(''));
    const control = field();
    scanPass(() => {
      expect(fieldRefusalReason(control)).toBeNull();
      // Inside a pass the caller changes nothing; a change made anyway is not seen.
      place(control, { box: [-9999, 10, 200, 20] });
      expect(fieldRefusalReason(control)).toBeNull();
      // A pass begun inside another is the same pass.
      expect(scanPass(() => fieldRefusalReason(control))).toBeNull();
    });
    expect(fieldRefusalReason(control)).toBe('invisible-field');
  });

  it('ends when its work throws', () => {
    expect(() =>
      scanPass(() => {
        throw new Error('stop');
      }),
    ).toThrow('stop');
    const table = remembered<object, number>('t');
    expect(remembered<object, number>('t')).not.toBe(table);
    scanPass(() => expect(remembered('t')).toBe(remembered('t')));
  });

  it('reads one built-in property from many nodes after a single lookup', () => {
    mount('<form id="f"><input name="id"></form><p id="p"></p>');
    const form = find<HTMLFormElement>('#f');
    shadowProperty(form, 'id', 'shadowed');
    const id = reader(form as Element, 'id');
    expect(id(form)).toBe('f');
    expect(id(find('#p'))).toBe('p');
    class Plain {}
    Object.defineProperty(Plain.prototype, 'shared', { value: 2 });
    expect(reader(new Plain() as { shared: number }, 'shared')(new Plain() as never)).toBe(2);
    expect(reader({} as { missing?: number }, 'missing')({})).toBeUndefined();
  });
});
