// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectFields,
  type FormFillElement,
  fieldRefusalReason,
  scanOpenShadowRoots,
} from '../src/content/formfill/detect';
import { call, flatStep, prop } from '../src/content/formfill/dom';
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
  'far down a page whose body takes the viewport scrolling': {
    html: F,
    at: { body: { box: [0, 0, 1024, 100] }, '#t': { box: [10, 3000, 200, 20] } },
    viewport: { scroll: [0, 0, 1024, 5000] },
    computed: { body: { overflowX: 'hidden', overflowY: 'hidden' } },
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
