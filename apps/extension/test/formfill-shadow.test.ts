// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectFields,
  type FormFillElement,
  fieldRefusalReason,
  SHADOW_LIMITS,
  scanOpenShadowRoots,
} from '../src/content/formfill/detect';
import { browserLayout, layout } from '../src/content/formfill/visibility';
import { writeValue } from '../src/content/formfill/write';
import { attachShadowTemplates, shadowForms } from './fixtures/forms/corpus';
import { fakeLayout } from './fixtures/layout';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/** Mount declarative shadow DOM; returns the closed roots (unreachable from the page). */
function mount(html: string): ShadowRoot[] {
  document.body.innerHTML = html;
  return attachShadowTemplates(document.body);
}

/** Test-side lookup through open roots only, independent of the code under test. */
function deep(selector: string, root: ParentNode = document): FormFillElement | null {
  const direct = root.querySelector<FormFillElement>(selector);
  if (direct) return direct;
  for (const element of Array.from(root.querySelectorAll('*'))) {
    const found = element.shadowRoot && deep(selector, element.shadowRoot);
    if (found) return found;
  }
  return null;
}

const ids = (root: Document | HTMLFormElement) =>
  detectFields(root).map(({ element }) => element.id);

/** The control is refused for `reason` at detection and, independently, at write time. */
function expectRefused(control: FormFillElement, reason: string): void {
  expect(fieldRefusalReason(control)).toBe(reason);
  expect(detectFields(document).map(({ element }) => element)).not.toContain(control);
  const event = vi.fn();
  control.addEventListener('input', event);
  expect(writeValue(control, 'alex@example.test', { overwrite: true })).toBe(false);
  expect(control.value).toBe('');
  expect(event).not.toHaveBeenCalled();
}

describe('shadow fixture corpus', () => {
  it.each(shadowForms)('$name', ({ html, expected, confidence, group }) => {
    mount(html);
    const fields = detectFields(document);
    expect(
      Object.fromEntries(fields.map(({ element, field }) => [element.id, field]).sort()),
    ).toEqual(expected);
    for (const field of fields) expect(field.confidence).toBe(confidence);
    const form = document.querySelector('form');
    if (form) expect(ids(form).sort()).toEqual([...(group ?? Object.keys(expected))].sort());
  });
});

describe('open shadow roots: reach', () => {
  it('lists light controls first, then shadow controls in tree order, without touching the DOM', () => {
    mount(`<x-a><template shadowrootmode="open"><input id="s1" autocomplete="email">
        <x-b><template shadowrootmode="open"><input id="s2" autocomplete="tel"></template></x-b>
        <input id="s3" autocomplete="name"></template></x-a><input id="l1" autocomplete="organization">`);
    const before = document.body.innerHTML;
    expect(ids(document)).toEqual(['l1', 's1', 's2', 's3']);
    expect(document.body.innerHTML).toBe(before);
  });

  it('never enters a closed root, and reports only the open roots and shadow forms it entered', () => {
    const [closed] =
      mount(`<x-c><template shadowrootmode="closed"><form><input id="c" autocomplete="email"></form>
        <x-d><template shadowrootmode="open"><input id="inner" autocomplete="email"></template></x-d></template></x-c>
      <x-o><template shadowrootmode="open"><form id="f"><input id="o" autocomplete="email"></form></template></x-o>
      <form id="light"></form>`);
    const control = closed.querySelector('input')!;
    // The field itself is fillable; only its reachability keeps it out.
    expect(fieldRefusalReason(control)).toBeNull();
    const scan = scanOpenShadowRoots(document);
    expect(scan.controls.map(({ id }) => id)).toEqual(['o']);
    expect(scan.forms.map(({ id }) => id)).toEqual(['f']);
    expect(scan.roots).toEqual([deep('#o')!.getRootNode()]);
    expect(scan.roots).not.toContain(closed);
    expect(ids(document)).toEqual(['o']);
  });

  it('skips the extension icon host even if a page gives a look-alike an open root', () => {
    mount(
      `<span data-solid-formfill><template shadowrootmode="open"><input autocomplete="email"></template></span>`,
    );
    expect(scanOpenShadowRoots(document)).toEqual({ controls: [], forms: [], roots: [] });
  });

  it(`stops at ${SHADOW_LIMITS.depth} nested roots`, () => {
    let html = '';
    for (let depth = SHADOW_LIMITS.depth + 1; depth >= 1; depth--) {
      html = `<x-n><template shadowrootmode="open"><input id="d${depth}" autocomplete="email">${html}</template></x-n>`;
    }
    mount(html);
    expect(ids(document)).toEqual(
      Array.from({ length: SHADOW_LIMITS.depth }, (_, index) => `d${index + 1}`),
    );
    expect(scanOpenShadowRoots(document).roots).toHaveLength(SHADOW_LIMITS.depth);
  });

  it('stops once the element budget is spent, in the light tree or inside a root', () => {
    // jsdom's TreeWalker is too slow for the production budget; the bound is a parameter.
    const limits = { depth: SHADOW_LIMITS.depth, nodes: 50 };
    const scanned = () => scanOpenShadowRoots(document, limits).controls.map(({ id }) => id);
    const filler = '<i></i>'.repeat(limits.nodes - 2);
    // 50 elements are examined: the first host, its input, then 48 fillers.
    mount(`<x-a><template shadowrootmode="open"><input id="first" autocomplete="email"></template></x-a>${filler}
      <x-b><template shadowrootmode="open"><input id="late" autocomplete="email"></template></x-b>`);
    expect(scanned()).toEqual(['first']);
    expect(scanOpenShadowRoots(document).controls).toHaveLength(2);
    mount(
      `<x-a><template shadowrootmode="open">${filler}<i></i><input id="deep" autocomplete="email"></template></x-a>`,
    );
    expect(scanned()).toEqual([]);
    expect(SHADOW_LIMITS).toEqual({ depth: 8, nodes: 20_000 });
  });

  it('finds light controls as before on a page larger than the budget', () => {
    mount(`${'<i></i>'.repeat(200)}<input id="light" autocomplete="email">`);
    const walker = vi.spyOn(Document.prototype, 'createTreeWalker');
    expect(ids(document)).toEqual(['light']);
    expect(walker).toHaveBeenCalledTimes(1);
  });

  it('ignores same-named elements from other namespaces, in the document and in a root', () => {
    mount(
      `<x-a><template shadowrootmode="open"><input id="real" autocomplete="email"></template></x-a>`,
    );
    const svg = 'http://www.w3.org/2000/svg';
    for (const parent of [document.body, deep('#real')!.parentNode!]) {
      parent.append(document.createElementNS(svg, 'input'), document.createElementNS(svg, 'form'));
    }
    expect(ids(document)).toEqual(['real']);
    expect(scanOpenShadowRoots(document).forms).toEqual([]);
  });

  it('groups ownerless shadow controls with the light form around their hosts', () => {
    mount(`<form id="a"><x-f><template shadowrootmode="open"><input id="a1" autocomplete="email"></template></x-f></form>
      <form id="b"><x-f><template shadowrootmode="open"><input id="b1" autocomplete="email"></template></x-f>
        <input id="b2" autocomplete="name"></form>
      <x-f><template shadowrootmode="open"><input id="loose" autocomplete="email"></template></x-f>`);
    expect(deep('#a1')!.form).toBeNull();
    expect(ids(document.querySelector<HTMLFormElement>('#a')!)).toEqual(['a1']);
    expect(ids(document.querySelector<HTMLFormElement>('#b')!)).toEqual(['b2', 'b1']);
    expect(ids(document)).toEqual(['b2', 'a1', 'b1', 'loose']);
  });

  it('writes a shadow control with a composed input event and a scoped change event', () => {
    mount(
      `<x-f><template shadowrootmode="open"><input id="s" autocomplete="email"></template></x-f>`,
    );
    const control = deep('#s')!;
    const seen: string[] = [];
    for (const type of ['input', 'change']) {
      document.addEventListener(type, () => seen.push(`document:${type}`));
      control.getRootNode().addEventListener(type, () => seen.push(`root:${type}`));
    }
    expect(writeValue(control, 'alex@example.test')).toBe(true);
    expect(control.value).toBe('alex@example.test');
    expect(seen).toEqual(['root:input', 'document:input', 'root:change']);
  });
});

describe('open shadow roots: every refusal rule holds across the boundary', () => {
  it.each([
    ['password type', '<input id="t" type="password" autocomplete="email">', 'password-field'],
    ['password token', '<input id="t" autocomplete="current-password">', 'password-field'],
    ['payment token', '<input id="t" autocomplete="cc-number">', 'payment-field'],
    ['one-time code', '<input id="t" autocomplete="one-time-code">', 'one-time-code-field'],
    ['autocomplete off', '<input id="t" autocomplete="off" name="email">', 'autocomplete-off'],
    [
      'own form off',
      '<form autocomplete="off"><input id="t" autocomplete="email"></form>',
      'autocomplete-off',
    ],
    ['hidden type', '<input id="t" type="hidden" autocomplete="email">', 'unsupported-input-type'],
    ['file type', '<input id="t" type="file" name="email">', 'unsupported-input-type'],
    ['disabled', '<input id="t" disabled autocomplete="email">', 'uneditable-field'],
    [
      'disabled fieldset',
      '<fieldset disabled><input id="t" autocomplete="email"></fieldset>',
      'uneditable-field',
    ],
    ['read-only', '<input id="t" readonly autocomplete="email">', 'uneditable-field'],
    ['hidden attribute', '<div hidden><input id="t" autocomplete="email"></div>', 'hidden-field'],
    ['inert', '<div inert><input id="t" autocomplete="email"></div>', 'hidden-field'],
    [
      'display none',
      '<div style="display:none"><input id="t" autocomplete="email"></div>',
      'hidden-field',
    ],
    [
      'visibility hidden',
      '<input id="t" style="visibility:hidden" autocomplete="email">',
      'hidden-field',
    ],
    [
      'visibility collapse',
      '<p style="visibility:collapse"><input id="t" autocomplete="email"></p>',
      'hidden-field',
    ],
  ])('inside a visible decoy host: %s', (_name, inner, reason) => {
    mount(
      `<form><x-decoy><template shadowrootmode="open"><span>Email</span>${inner}</template></x-decoy></form>`,
    );
    expectRefused(deep('#t')!, reason);
  });

  it.each([
    ['host hidden', '<x-h hidden>', 'hidden-field'],
    ['host inert', '<x-h inert>', 'hidden-field'],
    ['host display none', '<x-h style="display:none">', 'hidden-field'],
    ['host visibility hidden', '<x-h style="visibility:hidden">', 'hidden-field'],
    ['ancestor of host hidden', '<div hidden><x-h>', 'hidden-field'],
    ['ancestor of host display none', '<section style="display:none"><x-h>', 'hidden-field'],
    ['light form off around host', '<form autocomplete=" OFF "><x-h>', 'autocomplete-off'],
    ['disabled fieldset around host', '<fieldset disabled><x-h>', 'uneditable-field'],
    ['host marked disabled', '<x-h disabled>', 'uneditable-field'],
    ['host marked read-only', '<x-h readonly>', 'uneditable-field'],
  ])('outside the root, on the composed path: %s', (_name, open, reason) => {
    mount(`${open}<template shadowrootmode="open"><input id="t" autocomplete="email"></template>`);
    expectRefused(deep('#t')!, reason);
  });

  it('applies outer rules through nested roots, and inner hidden wrappers to deeper roots', () => {
    mount(`<fieldset disabled><x-a><template shadowrootmode="open"><x-b><template shadowrootmode="open">
        <input id="t" autocomplete="email"></template></x-b></template></x-a></fieldset>`);
    expectRefused(deep('#t')!, 'uneditable-field');
    mount(`<x-a><template shadowrootmode="open"><div style="display:none"><x-b><template shadowrootmode="open">
        <input id="t" autocomplete="email"></template></x-b></div></template></x-a>`);
    expectRefused(deep('#t')!, 'hidden-field');
  });

  it('does not let the light form or fieldset rules leak onto ordinary light controls', () => {
    // Unchanged light-DOM behaviour: ownership decides, not ancestry.
    mount(`<form id="other"></form><form autocomplete="off"><input id="t" form="other" autocomplete="email"></form>
      <fieldset disabled><legend><input id="l" autocomplete="name"></legend></fieldset>`);
    expect(ids(document)).toEqual(['t', 'l']);
  });
});

describe('slots', () => {
  it('refuses a light control that no slot takes: it is not rendered', () => {
    mount(`<x-h><template shadowrootmode="open"><p>Decoy</p></template>
      <input id="t" autocomplete="email"><div><input id="n" autocomplete="name"></div></x-h>`);
    expectRefused(deep('#t')!, 'hidden-field');
    expectRefused(deep('#n')!, 'hidden-field');
  });

  it.each([
    ['slot inside a display:none wrapper', '<div style="display:none"><slot></slot></div>'],
    ['hidden slot', '<slot hidden></slot>'],
    ['slot inside an inert wrapper', '<div inert><slot></slot></div>'],
    [
      'slot nested in a hidden deeper root',
      '<x-in hidden><template shadowrootmode="open"><slot></slot></template><slot></slot></x-in>',
    ],
  ])('refuses a slotted light control hidden by its slot: %s', (_name, shadow) => {
    mount(
      `<x-h><template shadowrootmode="open">${shadow}</template><input id="t" autocomplete="email"></x-h>`,
    );
    expectRefused(deep('#t')!, 'hidden-field');
  });

  it('applies the rules of the shadow tree around the slot to a slotted control', () => {
    mount(`<x-h><template shadowrootmode="open"><form autocomplete="off"><slot></slot></form></template>
      <input id="t" autocomplete="email"></x-h>`);
    expectRefused(deep('#t')!, 'autocomplete-off');
    mount(`<x-h><template shadowrootmode="open"><fieldset disabled><slot></slot></fieldset></template>
      <input id="t" autocomplete="email"></x-h>`);
    expectRefused(deep('#t')!, 'uneditable-field');
  });

  it('treats slot fallback content as rendered only while nothing is assigned', () => {
    mount(
      `<x-h><template shadowrootmode="open"><slot><input id="t" autocomplete="email"></slot></template></x-h>`,
    );
    expect(ids(document)).toEqual(['t']);
    document.querySelector('x-h')!.append('assigned text');
    expectRefused(deep('#t')!, 'hidden-field');
  });

  it('does not mistake a light-DOM or foreign slot element for a slot with assignments', () => {
    mount('<slot><input id="a" autocomplete="email"></slot>');
    const foreign = document.createElementNS('http://www.w3.org/2000/svg', 'slot');
    foreign.append(Object.assign(document.createElement('input'), { id: 'b', name: 'email' }));
    document.body.append(foreign);
    expect(ids(document)).toEqual(['a', 'b']);
  });
});

describe('the tree changes between detection and writing', () => {
  const html = `<form><x-h><template shadowrootmode="open"><div id="wrap"><input id="t" autocomplete="email"></div></template></x-h>
    <div id="plain"><input id="l" autocomplete="email"></div></form>`;
  const mutations: [string, (control: FormFillElement) => void, string][] = [
    [
      'the shadow wrapper is hidden',
      // jsdom caches computed style inside shadow trees, so a style change made after the
      // first check is not seen here; the e2e suite covers that in Chromium.
      (c) => c.parentElement!.toggleAttribute('hidden'),
      'hidden-field',
    ],
    [
      'the host is hidden',
      () => document.querySelector('x-h')!.toggleAttribute('hidden'),
      'hidden-field',
    ],
    [
      'the host is made inert',
      () => document.querySelector('x-h')!.toggleAttribute('inert'),
      'hidden-field',
    ],
    ['the control becomes a password', (c) => c.setAttribute('type', 'password'), 'password-field'],
    [
      'the control becomes a card field',
      (c) => c.setAttribute('autocomplete', 'cc-csc'),
      'payment-field',
    ],
    ['the control becomes read-only', (c) => c.toggleAttribute('readonly'), 'uneditable-field'],
    [
      'the light form turns autocomplete off',
      () => document.querySelector('form')!.setAttribute('autocomplete', 'off'),
      'autocomplete-off',
    ],
    [
      'the control moves into a hidden nested root',
      (c) => {
        const host = document.createElement('x-late');
        host.hidden = true;
        c.parentElement!.append(host);
        host.attachShadow({ mode: 'open' }).append(c);
      },
      'hidden-field',
    ],
  ];
  it.each(mutations)('refuses the write when %s', (_name, mutate, reason) => {
    mount(html);
    const field = detectFields(document).find(({ element }) => element.id === 't')!;
    expect(field).toBeDefined();
    mutate(field.element);
    expectRefused(field.element, reason);
  });

  it('refuses a detected light control once a shadow root is attached over it', () => {
    mount(html);
    const control = deep('#l')!;
    expect(ids(document)).toContain('l');
    const root = document.querySelector('#plain')!.attachShadow({ mode: 'open' });
    expectRefused(control, 'hidden-field');
    // A slot that takes it renders it again; hiding that slot does not.
    root.innerHTML = '<slot></slot>';
    expect(fieldRefusalReason(control)).toBeNull();
    root.querySelector('slot')!.hidden = true;
    expectRefused(control, 'hidden-field');
  });

  it('writes a detected shadow control when nothing changed', () => {
    mount(html);
    const field = detectFields(document).find(({ element }) => element.id === 't')!;
    expect(writeValue(field.element, 'alex@example.test')).toBe(true);
  });
});

describe('browser visibility answer', () => {
  it.each([
    [false, []],
    [true, ['t']],
  ])('follows checkVisibility where the browser has it: %s', (visible, expected) => {
    mount(
      `<x-h><template shadowrootmode="open"><input id="t" autocomplete="email"></template></x-h>`,
    );
    const control = deep('#t')!;
    // The answer is read from the prototype, where a page cannot shadow it (see dom.ts).
    const checkVisibility = vi.fn(() => visible);
    Object.assign(Element.prototype, { checkVisibility });
    layout.current = { ...fakeLayout, rendered: browserLayout.rendered };
    try {
      expect(ids(document)).toEqual(expected);
      expect(checkVisibility.mock.contexts).toContain(control);
      expect(checkVisibility).toHaveBeenCalledWith({
        checkVisibilityCSS: true,
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      });
      expect(writeValue(control, 'alex@example.test')).toBe(visible);
    } finally {
      delete (Element.prototype as Partial<Element>).checkVisibility;
    }
  });
});
