// AUTHORED-BY Codex GPT-6.1-Sol
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { layout } from '../src/content/formfill/visibility';
import {
  ICON_PLACEMENTS,
  ICON_WINDOW_MS,
  installFormFill,
  SCAN_REST_MAX_MS,
} from '../src/content/formfill-controller';
import type { FormFillResponse } from '../src/shared/messages';
import { attachShadowTemplates } from './fixtures/forms/corpus';

/**
 * Scans rest between runs, for up to `SCAN_REST_MAX_MS`, and a scan of jsdom on a busy machine is
 * slow. Vitest's own second is shorter than that rest.
 */
const waitFor = (passes: () => void) => vi.waitFor(passes, { timeout: 5 * SCAN_REST_MAX_MS });

let dom: JSDOM;
let cleanup: () => void;
let receive: (message: unknown, sender: unknown, reply?: (nonce: string | null) => void) => void;
let onWindow: Map<string, (event: object) => void>;
let roots: ShadowRoot[];
let send: ReturnType<typeof vi.fn>;
let response: FormFillResponse;
/** The page's own attachShadow, for roots a test attaches after the controller starts. */
let pageAttachShadow: Element['attachShadow'];
let closedPageRoots: ShadowRoot[];
const html = `<form><label>Name<input id="name" autocomplete="name"></label><label>Address<input id="address" autocomplete="street-address"></label><input id="password" type="password"><button type="submit">Submit</button></form>`;
function mount(content = html, url = 'https://shop.example/checkout') {
  dom = new JSDOM(content, { url });
  // Declarative shadow DOM in the fixture becomes the page's own roots, before the spy.
  closedPageRoots = attachShadowTemplates(dom.window.document);
  const original = dom.window.Element.prototype.attachShadow;
  pageAttachShadow = original;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (
    this: Element,
    init: ShadowRootInit,
  ) {
    expect(init.mode).toBe('closed');
    const root = original.call(this, init);
    roots.push(root);
    return root;
  });
  installListening(dom.window);
}
// jsdom has no trusted menu gesture. Retain the handler and deliver the browser's metadata.
function installListening(view: typeof dom.window) {
  onWindow = new Map();
  const onIcon = new Map<string, (event: object) => void>();
  const add = view.EventTarget.prototype.addEventListener;
  vi.spyOn(view.EventTarget.prototype, 'addEventListener').mockImplementation(function (
    this: EventTarget,
    type: string,
    fn: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (this === view) onWindow.set(type, fn as (event: object) => void);
    if (this instanceof view.HTMLButtonElement) onIcon.set(type, fn as (event: object) => void);
    add.call(this, type, fn, options);
  });
  cleanup = installFormFill(view as unknown as Window & typeof globalThis);
  return { onWindow, onIcon, now: () => view.performance.now() };
}
function openMenu(control: Element) {
  onWindow.get('contextmenu')!({
    isTrusted: true,
    timeStamp: dom.window.performance.now(),
    composedPath: () => [control],
    target: control.ownerDocument.activeElement,
  });
}
function trigger(control = deep('name')!) {
  control.focus();
  openMenu(control);
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
}
beforeEach(() => {
  roots = [];
  response = {
    origin: 'https://shop.example',
    values: [{ field: 'name', category: 'contact', value: 'Alex' }],
  };
  send = vi.fn(async (message: { type: string }) =>
    message.type === 'SOLID_FORMFILL_REQUEST' ? response : { ok: true },
  );
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ours',
      sendMessage: send,
      onMessage: {
        addListener: (fn: typeof receive) => {
          receive = fn;
        },
        removeListener: vi.fn(),
      },
    },
  });
});
afterEach(() => {
  cleanup?.();
  dom.window.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('renders one closed-shadow button by the first recognised field, with accessible label and no automatic request', () => {
  mount();
  const hosts = dom.window.document.querySelectorAll('[data-solid-formfill]');
  expect(hosts).toHaveLength(1);
  expect(hosts[0].shadowRoot).toBeNull();
  expect(hosts[0].previousElementSibling?.id).toBe('name');
  expect(roots[0].querySelector('button')?.getAttribute('aria-label')).toBe('Fill from pod');
  expect(send).not.toHaveBeenCalled();
  const button = roots[0].querySelector('button')!;
  button.click();
  button.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter' }));
  button.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: ' ' }));
  expect(send).not.toHaveBeenCalled();
});
// jsdom has no trusted input source; invoke captured listeners with browser metadata.
it('accepts only trusted click and Enter/Space activation', async () => {
  const handlers = new Map<string, EventListener>();
  dom = new JSDOM(html, { url: 'https://shop.example/checkout' });
  const add = dom.window.HTMLButtonElement.prototype.addEventListener;
  vi.spyOn(dom.window.HTMLButtonElement.prototype, 'addEventListener').mockImplementation(function (
    this: HTMLButtonElement,
    type: string,
    fn: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) {
    handlers.set(type, fn as EventListener);
    add.call(this, type, fn, options);
  });
  cleanup = installFormFill(dom.window as unknown as Window & typeof globalThis);
  const click = handlers.get('click')!;
  const keydown = handlers.get('keydown')!;
  for (const trusted of [false, true]) {
    const before = send.mock.calls.length;
    click({ isTrusted: trusted, timeStamp: dom.window.performance.now() } as Event);
    await waitFor(() => expect(send.mock.calls.length).toBe(before + (trusted ? 2 : 0)));
  }
  for (const key of ['a', 'Enter', ' ']) {
    const before = send.mock.calls.length;
    keydown({
      isTrusted: true,
      key,
      repeat: false,
      preventDefault: vi.fn(),
      timeStamp: dom.window.performance.now(),
    } as unknown as Event);
    await waitFor(() => expect(send.mock.calls.length).toBe(before + (key === 'a' ? 0 : 2)));
  }
  expect(send.mock.calls.filter(([m]) => m.type === 'SOLID_FORMFILL_REQUEST')).toHaveLength(3);
});
it.each([
  ['<form autocomplete="off"><input autocomplete="name"></form>', 'https://shop.example'],
  [
    '<form><input autocomplete="cc-number"><input autocomplete="one-time-code"><input type="password"></form>',
    'https://shop.example',
  ],
  [html, 'http://remote.example'],
])('renders no icon for refused forms or insecure pages', (content, url) => {
  mount(content, url);
  expect(roots).toHaveLength(0);
  expect(send).not.toHaveBeenCalled();
});
it('adds icons for late forms and removes them when the form becomes refused', async () => {
  mount('<main></main>');
  dom.window.document.body.insertAdjacentHTML('beforeend', html);
  await waitFor(() => expect(roots).toHaveLength(1));
  dom.window.document.querySelector('form')!.setAttribute('autocomplete', 'off');
  await waitFor(() =>
    expect(dom.window.document.querySelector('[data-solid-formfill]')).toBeNull(),
  );
});
it('sends only a nonce and field metadata and writes approved values without overwriting or submitting', async () => {
  mount();
  const submit = vi.fn();
  dom.window.document.querySelector('form')!.addEventListener('submit', submit);
  trigger();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][0]).toEqual({
    type: 'SOLID_FORMFILL_REQUEST',
    nonce: expect.any(String),
    fields: [
      { field: 'name', category: 'contact' },
      { field: 'street-address', category: 'address' },
    ],
  });
  expect((dom.window.document.getElementById('name') as HTMLInputElement).value).toBe('Alex');
  expect((dom.window.document.getElementById('address') as HTMLInputElement).value).toBe('');
  trigger();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(4));
  expect(send.mock.calls.at(-1)![0]).toEqual({
    type: 'SOLID_FORMFILL_REPORT',
    filled: 0,
    skipped: 2,
  });
  expect(submit).not.toHaveBeenCalled();
});
it('rechecks field refusal and classification after the preview, preserving newly entered data', async () => {
  mount();
  let release!: (value: FormFillResponse) => void;
  send.mockImplementation((message: { type: string }) =>
    message.type === 'SOLID_FORMFILL_REQUEST'
      ? new Promise<FormFillResponse>((resolve) => {
          release = resolve;
        })
      : Promise.resolve(),
  );
  trigger();
  const name = dom.window.document.getElementById('name') as HTMLInputElement;
  const address = dom.window.document.getElementById('address') as HTMLInputElement;
  name.type = 'password';
  address.value = 'Typed while reviewing';
  release({
    origin: 'https://shop.example',
    values: [
      ...response.values,
      { field: 'street-address', category: 'address', value: '42 Sample Street' },
    ],
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(name.value).toBe('');
  expect(address.value).toBe('Typed while reviewing');
});
it('drops another-origin replies, page messages and forged worker triggers', async () => {
  mount();
  response = { ...response, origin: 'https://elsewhere.example' };
  openMenu(deep('name')!);
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'foreign' });
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours', tab: { id: 3 } });
  expect(send).not.toHaveBeenCalled();
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect((dom.window.document.getElementById('name') as HTMLInputElement).value).toBe('');
});

it('refuses cross-origin iframe icons and worker triggers locally', async () => {
  dom = new JSDOM('<iframe src="https://embedded.example/"></iframe>', {
    url: 'https://shop.example/',
  });
  const frame = dom.window.document.querySelector('iframe')!.contentWindow!;
  frame.document.write(html);
  installListening(frame as typeof dom.window);
  expect(frame.document.querySelector('[data-solid-formfill]')).toBeNull();
  trigger(frame.document.getElementById('name') as HTMLInputElement);
  expect(send).not.toHaveBeenCalled();
});

const shadowHtml = `<form id="light"><x-field><template shadowrootmode="open" shadowrootdelegatesfocus>
    <div id="wrap"><input id="name" autocomplete="name"></div></template></x-field>
  <x-field><template shadowrootmode="open"><x-inner><template shadowrootmode="open">
    <input id="address" autocomplete="street-address"></template></x-inner></template></x-field>
  <x-field><template shadowrootmode="closed"><input id="closed" autocomplete="email"></template></x-field>
  <x-field><template shadowrootmode="open"><input id="card" autocomplete="cc-number"></template></x-field>
  <button type="submit">Submit</button></form>`;
/** Test-side lookup through open roots. */
function deep(id: string, root: ParentNode = dom.window.document): HTMLInputElement | null {
  const direct = root.querySelector<HTMLInputElement>(`#${id}`);
  if (direct) return direct;
  for (const element of Array.from(root.querySelectorAll('*'))) {
    const found = element.shadowRoot && deep(id, element.shadowRoot);
    if (found) return found;
  }
  return null;
}
const requests = () => send.mock.calls.filter(([m]) => m.type === 'SOLID_FORMFILL_REQUEST');

it('puts the icon beside the first open-shadow field of a light form and never enters a closed root', async () => {
  mount(shadowHtml);
  expect(roots).toHaveLength(1);
  const host = deep('name')!.nextElementSibling!;
  expect(host.hasAttribute('data-solid-formfill')).toBe(true);
  expect(host.shadowRoot).toBeNull();
  expect(send).not.toHaveBeenCalled();
  // Focus lands on the delegating host. The menu's composed path starts at the inner control.
  deep('name')!.focus();
  expect(dom.window.document.activeElement?.localName).toBe('x-field');
  response = {
    origin: 'https://shop.example',
    values: [
      { field: 'name', category: 'contact', value: 'Alex' },
      { field: 'street-address', category: 'address', value: '42 Sample Street' },
      { field: 'email', category: 'contact', value: 'alex@example.test' },
    ],
  };
  trigger();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][0].fields).toEqual([
    { field: 'name', category: 'contact' },
    { field: 'street-address', category: 'address' },
  ]);
  expect(deep('name')!.value).toBe('Alex');
  expect(deep('address')!.value).toBe('42 Sample Street');
  expect(deep('card')!.value).toBe('');
  expect(closedPageRoots[0].querySelector('input')!.value).toBe('');
  expect(send.mock.calls[1][0]).toEqual({ type: 'SOLID_FORMFILL_REPORT', filled: 2, skipped: 0 });
});

it('gives a form inside an open shadow root its own icon and fill group', async () => {
  mount(`<x-checkout><template shadowrootmode="open"><form><input id="name" autocomplete="name">
    </form></template></x-checkout><input id="outside" autocomplete="email">`);
  expect(roots).toHaveLength(1);
  expect(deep('name')!.nextElementSibling!.hasAttribute('data-solid-formfill')).toBe(true);
  deep('name')!.focus();
  trigger();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][0].fields).toEqual([{ field: 'name', category: 'contact' }]);
});

it('groups ownerless controls without including fields from other forms', async () => {
  mount(`<x-field><template shadowrootmode="open"><form id="unrelated"><input autocomplete="email"></form>
    <input id="name" form="missing" autocomplete="name"></template></x-field>
    <input id="outside" autocomplete="street-address">`);
  expect(roots).toHaveLength(1);
  deep('name')!.focus();
  trigger();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][0].fields).toEqual([
    { field: 'street-address', category: 'address' },
    { field: 'name', category: 'contact' },
  ]);
});

it('does not resolve focus into a closed root', () => {
  mount(`<form><x-field><template shadowrootmode="closed" shadowrootdelegatesfocus>
    <input id="closed" autocomplete="email"></template></x-field></form>`);
  closedPageRoots[0].querySelector('input')!.focus();
  expect(dom.window.document.activeElement?.localName).toBe('x-field');
  openMenu(dom.window.document.activeElement!);
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
  // Nothing is filled, and a line says so instead of the menu seeming broken.
  expect(dom.window.document.querySelectorAll('[data-solid-formfill=""]')).toHaveLength(0);
  expect(roots.map((root) => root.querySelector('p')?.textContent)).toEqual([
    'There’s nothing in this field that can be filled from your pod.',
  ]);
  expect(send).not.toHaveBeenCalled();
});

it('rechecks shadow fields after the preview: a wrapper hidden meanwhile is not written', async () => {
  mount(shadowHtml);
  let release!: (value: FormFillResponse) => void;
  send.mockImplementation((message: { type: string }) =>
    message.type === 'SOLID_FORMFILL_REQUEST'
      ? new Promise<FormFillResponse>((resolve) => {
          release = resolve;
        })
      : Promise.resolve(),
  );
  deep('name')!.focus();
  trigger();
  await waitFor(() => expect(requests()).toHaveLength(1));
  // The page hides one field and swaps the other for a look-alike while the preview is open.
  deep('wrap')!.toggleAttribute('hidden');
  const address = deep('address')!;
  const swapped = address.cloneNode() as HTMLInputElement;
  address.replaceWith(swapped);
  release({
    origin: 'https://shop.example',
    values: [
      { field: 'name', category: 'contact', value: 'Alex' },
      { field: 'street-address', category: 'address', value: '42 Sample Street' },
    ],
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(deep('name')!.value).toBe('');
  expect(address.value).toBe('');
  expect(swapped.value).toBe('');
  expect(send.mock.calls[1][0]).toEqual({ type: 'SOLID_FORMFILL_REPORT', filled: 0, skipped: 2 });
});

it('rescans when a field appears inside an observed open root', async () => {
  mount(
    '<form><x-field><template shadowrootmode="open"><p>Loading</p></template></x-field></form>',
  );
  expect(roots).toHaveLength(0);
  dom.window.document
    .querySelector('x-field')!
    .shadowRoot!.append(
      Object.assign(dom.window.document.createElement('input'), { autocomplete: 'name' }),
    );
  await waitFor(() => expect(roots).toHaveLength(1));
});

it('finds a root attached after the scan when focus next moves, since attachShadow is silent', async () => {
  mount('<form><x-field></x-field></form><button id="elsewhere">Other</button>');
  const root = pageAttachShadow.call(dom.window.document.querySelector('x-field')!, {
    mode: 'open',
  });
  root.innerHTML = '<input id="name" autocomplete="name">';
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(roots).toHaveLength(0);
  dom.window.document.getElementById('elsewhere')!.focus();
  await waitFor(() => expect(roots).toHaveLength(1));
  cleanup();
  expect(deep('name')!.nextElementSibling).toBeNull();
});

it('gives the icon the slot of a slotted first field, so the component renders it', () => {
  mount(`<form><x-row><template shadowrootmode="open"><slot name="control"></slot></template>
    <input id="name" slot="control" autocomplete="name"></x-row></form>`);
  const host = deep('name')!.nextElementSibling!;
  expect(host.getAttribute('slot')).toBe('control');
  expect(host.assignedSlot).not.toBeNull();
});

// AUTHORED-BY Claude Fable 5.2 (the tests below)
const settle = async () => {
  for (let turn = 0; turn < 30; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
};
/** Changes the page, then waits for the scan that has seen the change. */
const scanAfter = async (change: () => void) => {
  const walks = vi.spyOn(dom.window.Document.prototype, 'createTreeWalker');
  change();
  await waitFor(() => expect(walks).toHaveBeenCalled());
  walks.mockRestore();
  await settle();
};
const addParagraph = () => dom.window.document.body.append(dom.window.document.createElement('p'));

it('stops placing the icon when placing it makes the field ineligible, instead of spinning', async () => {
  // Beside #a the icon makes #a hidden, so the scan removes it, which shows #a again.
  dom = new JSDOM(
    `<style>#a:not(:only-child){display:none}</style><form><div><input id="a" autocomplete="name"></div><input id="b" autocomplete="email"></form>`,
    { url: 'https://shop.example/checkout' },
  );
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
  const created = vi.spyOn(dom.window.Document.prototype, 'createElement');
  const spans = () => created.mock.calls.filter(([name]) => name === 'span').length;
  cleanup = installFormFill(dom.window as unknown as Window & typeof globalThis);
  await waitFor(() => expect(spans()).toBe(ICON_PLACEMENTS));
  await scanAfter(addParagraph);
  expect(dom.window.document.querySelectorAll('[data-solid-formfill]')).toHaveLength(0);
  // Further mutations in the same window place nothing more.
  await scanAfter(addParagraph);
  expect(spans()).toBe(ICON_PLACEMENTS);
  // The allowance returns with time, and is again bounded.
  now.mockReturnValue(1_000 + ICON_WINDOW_MS);
  await scanAfter(addParagraph);
  await waitFor(() => expect(spans()).toBe(2 * ICON_PLACEMENTS));
  await scanAfter(addParagraph);
  expect(spans()).toBe(2 * ICON_PLACEMENTS);
  // Once the page stops fighting the icon, it stays.
  dom.window.document.querySelector('style')!.remove();
  now.mockReturnValue(1_000 + 2 * ICON_WINDOW_MS);
  await scanAfter(addParagraph);
  expect(dom.window.document.querySelectorAll('#a + [data-solid-formfill]')).toHaveLength(1);
}, 60_000);

it('survives a scan that throws, and scans again on the next mutation', async () => {
  dom = new JSDOM(html, { url: 'https://shop.example/checkout' });
  const walker = vi
    .spyOn(dom.window.Document.prototype, 'createTreeWalker')
    .mockImplementation(() => {
      throw new TypeError('document.createTreeWalker is not a function');
    });
  expect(() => {
    cleanup = installFormFill(dom.window as unknown as Window & typeof globalThis);
  }).not.toThrow();
  expect(dom.window.document.querySelectorAll('[data-solid-formfill]')).toHaveLength(0);
  walker.mockRestore();
  dom.window.document.body.append(dom.window.document.createElement('p'));
  await waitFor(() =>
    expect(dom.window.document.querySelectorAll('[data-solid-formfill]')).toHaveLength(1),
  );
});

it('gives a form whose fields cannot be read no icon, and still serves the others', () => {
  dom = new JSDOM(`${html}<form id="broken"><input id="other" autocomplete="email"></form>`, {
    url: 'https://shop.example/checkout',
  });
  const elements = Object.getOwnPropertyDescriptor(
    dom.window.HTMLFormElement.prototype,
    'elements',
  )!.get!;
  vi.spyOn(dom.window.HTMLFormElement.prototype, 'elements', 'get').mockImplementation(function (
    this: HTMLFormElement,
  ) {
    if (this.id === 'broken') throw new TypeError('unreadable');
    return elements.call(this);
  });
  cleanup = installFormFill(dom.window as unknown as Window & typeof globalThis);
  const hosts = dom.window.document.querySelectorAll('[data-solid-formfill]');
  expect(hosts).toHaveLength(1);
  expect(hosts[0].previousElementSibling?.id).toBe('name');
});

it('works on a page whose named elements shadow the document and form properties it reads', async () => {
  dom = new JSDOM(html, { url: 'https://shop.example/checkout' });
  const document = dom.window.document;
  const image = document.createElement('img');
  const form = document.querySelector('form')!;
  // jsdom has no named properties; define what `<img name>` and `<input name>` would.
  // `addEventListener` is left to the Chromium spec: jsdom's selector engine calls it on
  // the document instance itself.
  for (const name of [
    'forms',
    'createElement',
    'activeElement',
    'removeEventListener',
    'createTreeWalker',
    'defaultView',
  ])
    Object.defineProperty(document, name, { configurable: true, value: image });
  for (const name of ['isConnected', 'elements', 'parentNode', 'host'])
    Object.defineProperty(form, name, { configurable: true, value: image });
  installListening(dom.window);
  expect(document.querySelectorAll('#name + [data-solid-formfill]')).toHaveLength(1);
  trigger();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect((document.getElementById('name') as HTMLInputElement).value).toBe('Alex');
  expect(() => cleanup()).not.toThrow();
  cleanup = () => {};
});

it('requests and writes only the fields that can be seen', async () => {
  mount(
    `<form><input id="name" autocomplete="name"><input id="tel" autocomplete="tel" style="opacity:0"><div style="clip-path:inset(100%)"><input id="email" autocomplete="email"></div></form>`,
  );
  response = {
    origin: 'https://shop.example',
    values: [
      { field: 'name', category: 'contact', value: 'Alex' },
      { field: 'tel', category: 'contact', value: '+44 20 7946 0000' },
      { field: 'email', category: 'contact', value: 'alex@example.test' },
    ],
  };
  trigger();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][0]).toEqual({
    type: 'SOLID_FORMFILL_REQUEST',
    nonce: expect.any(String),
    fields: [{ field: 'name', category: 'contact' }],
  });
  const value = (id: string) => (dom.window.document.getElementById(id) as HTMLInputElement).value;
  expect([value('name'), value('tel'), value('email')]).toEqual(['Alex', '', '']);
});

function mountListening(content: string) {
  dom = new JSDOM(content, { url: 'https://shop.example/checkout' });
  return installListening(dom.window);
}
const trapHtml = `<form><input id="name" autocomplete="name">
  <div id="trap" hidden><input id="tel" autocomplete="tel"></div></form>`;
const requested = () =>
  requests().map(([message]) => message.fields.map((f: { field: string }) => f.field));
const finished = (fills: number) => waitFor(() => expect(send).toHaveBeenCalledTimes(2 * fills));
const showTrap = async () => {
  dom.window.document.getElementById('trap')!.hidden = false;
  // The mutation makes the controller scan, and that scan finds the field shown.
  await settle();
};

it('never takes a field first shown in the task of the click that asks for the fill', async () => {
  const { onIcon, now } = mountListening(trapHtml);
  const began = now();
  // A page listener for the same click runs before the extension's and shows the field.
  await showTrap();
  onIcon.get('click')!({ isTrusted: true, detail: 1, timeStamp: began });
  await finished(1);
  expect(requested()).toEqual([['name']]);
  expect((dom.window.document.getElementById('tel') as HTMLInputElement).value).toBe('');
  // The field has now been found shown by a scan: a later gesture takes it.
  onIcon.get('click')!({ isTrusted: true, detail: 1, timeStamp: now() });
  await finished(2);
  expect(requested()[1]).toEqual(['name', 'tel']);
});

it('dates a pointer click from its pointerdown, and a keyboard one from itself', async () => {
  const { onWindow, onIcon, now } = mountListening(trapHtml);
  onWindow.get('pointerdown')!({ isTrusted: true, timeStamp: now() });
  // Shown between the press and the click: after the gesture began.
  await showTrap();
  onIcon.get('click')!({ isTrusted: true, detail: 1, timeStamp: now() });
  await finished(1);
  expect(requested()).toEqual([['name']]);
  // A script cannot move the start of the gesture: an untrusted pointerdown is ignored.
  onWindow.get('pointerdown')!({ isTrusted: false, timeStamp: 0 });
  // A click with no press (`detail` 0: keyboard or assistive technology) dates from itself.
  onIcon.get('click')!({ isTrusted: true, detail: 0, timeStamp: now() });
  await finished(2);
  expect(requested()[1]).toEqual(['name', 'tel']);
});

it('never takes a field first shown in the task of the key press that asks for the fill', async () => {
  const { onIcon, now } = mountListening(trapHtml);
  const key = (timeStamp: number) =>
    onIcon.get('keydown')!({
      isTrusted: true,
      key: 'Enter',
      repeat: false,
      preventDefault: vi.fn(),
      timeStamp,
    });
  const began = now();
  await showTrap();
  key(began);
  await finished(1);
  key(now());
  await finished(2);
  expect(requested()).toEqual([['name'], ['name', 'tel']]);
});

it('dates a context-menu fill from the contextmenu event', async () => {
  mountListening(trapHtml);
  const name = dom.window.document.getElementById('name') as HTMLInputElement;
  openMenu(name);
  // Shown while the menu is open, or by a page listener for `contextmenu` itself.
  await showTrap();
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
  await finished(1);
  openMenu(name);
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
  await finished(2);
  expect(requested()).toEqual([['name'], ['name', 'tel']]);
});

it('starts a field found again after a break from the later scan', async () => {
  const { onIcon, now } = mountListening(trapHtml.replace(' hidden', ''));
  const trap = dom.window.document.getElementById('trap')!;
  // Found shown at the start, then hidden for a scan, then shown inside the click task.
  await scanAfter(() => {
    trap.hidden = true;
  });
  const began = now();
  await showTrap();
  onIcon.get('click')!({ isTrusted: true, detail: 1, timeStamp: began });
  await finished(1);
  expect(requested()).toEqual([['name']]);
});

// AUTHORED-BY Claude Opus 5.6 (the tests below, to "dates a changed kind")
/** A page that changes all the time: scans are owed, not run, between presses. */
async function busyPage() {
  const view = dom.window as unknown as { performance: { now(): number } };
  const real = view.performance.now.bind(view.performance);
  let extra = 0;
  // One scan that takes a long time earns the longest rest.
  vi.spyOn(view.performance, 'now').mockImplementation(() => real() + extra);
  const walker = dom.window.Document.prototype.createTreeWalker;
  vi.spyOn(dom.window.Document.prototype, 'createTreeWalker').mockImplementation(function (
    this: Document,
    ...args: Parameters<Document['createTreeWalker']>
  ) {
    extra += 100;
    return walker.apply(this, args);
  });
}

it('rests between scans of a page that keeps changing', async () => {
  mount();
  await busyPage();
  await scanAfter(addParagraph);
  const walks = vi.spyOn(dom.window.Document.prototype, 'createTreeWalker');
  for (let change = 0; change < 20; change++) {
    addParagraph();
    await settle();
  }
  expect(walks.mock.calls.length).toBeLessThanOrEqual(1);
});

it('sees at the press a field hidden while a scan was owed, however it is shown afterwards', async () => {
  const { onWindow, onIcon, now } = mountListening(trapHtml.replace(' hidden', ''));
  await busyPage();
  await scanAfter(addParagraph);
  const trap = dom.window.document.getElementById('trap')!;
  trap.hidden = true;
  await settle();
  const press = { isTrusted: true, timeStamp: now() };
  onWindow.get('pointerdown')!(press);
  // The page's own listener for the press shows it again.
  trap.hidden = false;
  await settle();
  onIcon.get('click')!({ isTrusted: true, detail: 1, timeStamp: now() });
  await finished(1);
  expect(requested()).toEqual([['name']]);
});

it('drops a field hidden during a review on a busy page, though it is shown again before the answer', async () => {
  mount('<form><input id="name" autocomplete="name"><input id="other" autocomplete="name"></form>');
  await busyPage();
  await scanAfter(addParagraph);
  let release!: (reply: FormFillResponse) => void;
  send.mockImplementationOnce(
    () =>
      new Promise<FormFillResponse>((resolve) => {
        release = resolve;
      }),
  );
  trigger();
  expect(requested()).toEqual([['name', 'name']]);
  deep('other')!.hidden = true;
  await settle();
  deep('other')!.hidden = false;
  await settle();
  release(response);
  await finished(1);
  expect(deep('name')!.value).toBe('Alex');
  expect(deep('other')!.value).toBe('');
});

it('says when the details are slow or can’t be read, and nothing otherwise', async () => {
  mount();
  const note = () => {
    const shown = dom.window.document.querySelector('[data-solid-formfill="note"]');
    return shown && roots.at(-1)?.querySelector('[role="status"]')?.textContent;
  };
  let answer!: (reply: FormFillResponse) => void;
  const wait = () =>
    send.mockImplementationOnce(
      () => new Promise<FormFillResponse>((resolve) => (answer = resolve)),
    );
  wait();
  trigger();
  expect(note()).toBeNull();
  await waitFor(() => expect(note()).toBe('Getting your details…'));
  answer({ values: [], failed: true });
  await waitFor(() => expect(note()).toMatch(/^Your details couldn’t be read/));
  // The review's own window takes over as soon as it opens.
  onWindow.get('blur')!({});
  expect(note()).toBeNull();
  await settle();
  wait();
  trigger();
  answer({ values: [] });
  await settle();
  expect(note()).toBeNull();
});

it('takes itself out of the page when nobody is signed in, and when the extension is gone', async () => {
  mount();
  const icons = () => dom.window.document.querySelectorAll('[data-solid-formfill]').length;
  expect(icons()).toBe(1);
  receive({ type: 'SOLID_FORMFILL_STOP' }, { id: 'other' });
  expect(icons()).toBe(1);
  receive({ type: 'SOLID_FORMFILL_STOP' }, { id: 'ours' });
  expect(icons()).toBe(0);
  addParagraph();
  await settle();
  expect(icons()).toBe(0);

  cleanup = installFormFill(dom.window as unknown as Window & typeof globalThis);
  expect(icons()).toBe(1);
  // What an update leaves behind: a copy whose extension can no longer be reached.
  vi.stubGlobal('chrome', { runtime: {} });
  await waitFor(() => {
    addParagraph();
    expect(icons()).toBe(0);
  });
});

it('starts a field whose kind changed from the scan that found the new kind', async () => {
  const { onIcon, now } = mountListening(
    '<form><input id="name" autocomplete="name"><input id="tel" autocomplete="tel"></form>',
  );
  const began = now();
  dom.window.document.getElementById('tel')!.setAttribute('autocomplete', 'email');
  await settle();
  onIcon.get('click')!({ isTrusted: true, detail: 1, timeStamp: began });
  await finished(1);
  expect(requested()).toEqual([['name']]);
});

it('checks every field, then writes every field, then dispatches the events', async () => {
  mount(`<form><input id="name" autocomplete="name">
    <input id="address" autocomplete="street-address">
    <div id="trap"><input id="tel" autocomplete="tel"></div></form>`);
  const document = dom.window.document;
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;
  let release!: (value: FormFillResponse) => void;
  send.mockImplementation((message: { type: string }) =>
    message.type === 'SOLID_FORMFILL_REQUEST'
      ? new Promise<FormFillResponse>((resolve) => {
          release = resolve;
        })
      : Promise.resolve(),
  );
  trigger();
  await waitFor(() => expect(requests()).toHaveLength(1));
  expect(requests()[0][0].fields).toHaveLength(3);
  // The page hides one field while the preview is open, and shows it again from the
  // first event of the fill, for the length of that listener's task.
  const trap = document.getElementById('trap')!;
  trap.hidden = true;
  const seen: string[] = [];
  for (const id of ['name', 'address', 'tel']) {
    for (const type of ['input', 'change'])
      input(id).addEventListener(type, () => {
        trap.hidden = false;
        seen.push(`${type} ${id}: ${input('name').value}|${input('address').value}`);
      });
  }
  release({
    origin: 'https://shop.example',
    values: [
      { field: 'name', category: 'contact', value: 'Alex' },
      { field: 'street-address', category: 'address', value: '42 Sample Street' },
      { field: 'tel', category: 'contact', value: '+44 20 7946 0000' },
    ],
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  // The field hidden at the check is not written, though it is shown by the first event.
  expect(input('tel').value).toBe('');
  expect(trap.hidden).toBe(false);
  // Every value was in place before the first listener ran.
  expect(seen).toEqual([
    'input name: Alex|42 Sample Street',
    'change name: Alex|42 Sample Street',
    'input address: Alex|42 Sample Street',
    'change address: Alex|42 Sample Street',
  ]);
  expect(send.mock.calls[1][0]).toEqual({ type: 'SOLID_FORMFILL_REPORT', filled: 2, skipped: 1 });
});

it.each([
  'click',
  'change',
  'transitionend',
  'animationend',
  'contentvisibilityautostatechange',
])('scans again on %s, which can change what is shown without a mutation', async (type) => {
  // `data-off` is not an observed attribute: removing it causes no scan.
  mount(`<style>form[data-off] input{display:none}</style>
      <form data-off><input id="name" autocomplete="name"></form>`);
  const document = dom.window.document;
  const icons = () => document.querySelectorAll('[data-solid-formfill]').length;
  document.querySelector('form')!.removeAttribute('data-off');
  await settle();
  expect(icons()).toBe(0);
  // A burst of these events shares one scan, a frame later.
  const timers = vi.spyOn(dom.window, 'setTimeout');
  for (let index = 0; index < 50; index++) document.body.dispatchEvent(new dom.window.Event(type));
  expect(timers).toHaveBeenCalledTimes(1);
  expect(icons()).toBe(0);
  await waitFor(() => expect(icons()).toBe(1));
  // A scan still queued when the script is torn down never runs.
  document.querySelector('[data-solid-formfill]')!.remove();
  document.body.dispatchEvent(new dom.window.Event(type));
  cleanup();
  expect(icons()).toBe(0);
  document.body.dispatchEvent(new dom.window.Event(type));
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(icons()).toBe(0);
  timers.mockRestore();
});

it('uses the original context menu once even if focus changes before delivery and during review', async () => {
  mount(
    '<form><input id="name" autocomplete="name"></form><form><input id="other" autocomplete="name"></form>',
  );
  const deliver = () => receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
  deep('other')!.focus();
  deliver();
  expect(requests()).toHaveLength(0);
  deep('name')!.focus();
  openMenu(deep('name')!);
  deep('other')!.focus();
  deep('other')!.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true }));
  deliver();
  deep('name')!.focus();
  deep('other')!.focus();
  await finished(1);
  expect(deep('name')!.value).toBe('Alex');
  expect(deep('other')!.value).toBe('');
  deliver();
  expect(requests()).toHaveLength(1);
});

it.each([
  'replace',
  'move',
  'hide',
])('does not redirect a menu after a target change (%s)', async (change) => {
  mount(
    '<form><input id="name" autocomplete="name"></form><form id="other"><input id="otherName" autocomplete="name"></form>',
  );
  const target = deep('name')!;
  openMenu(target);
  if (change === 'replace') target.replaceWith(target.cloneNode());
  if (change === 'move') target.setAttribute('form', 'other');
  if (change === 'hide') target.hidden = true;
  deep('otherName')!.focus();
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
  await Promise.resolve();
  expect(requests()).toHaveLength(0);
  expect(deep('otherName')!.value).toBe('');
});

it('skips controls moved into another form, tree or document during review', async () => {
  mount(`<form><input id="name" autocomplete="name"><input id="moved" autocomplete="name">
    <input id="tree" autocomplete="name"><input id="adopted" autocomplete="name"><x-host></x-host></form>
    <form id="other"></form><iframe></iframe>`);
  const doc = dom.window.document;
  const moved = deep('moved')!;
  const tree = deep('tree')!;
  const adopted = deep('adopted')!;
  trigger();
  expect(requested()[0]).toEqual(['name', 'name', 'name', 'name']);
  moved.setAttribute('form', 'other');
  pageAttachShadow.call(doc.querySelector('x-host')!, { mode: 'closed' }).append(tree);
  doc.querySelector('iframe')!.contentDocument!.body.append(adopted);
  await finished(1);
  expect([deep('name')!.value, moved.value, tree.value, adopted.value]).toEqual([
    'Alex',
    '',
    '',
    '',
  ]);
  expect(send.mock.calls[1][0]).toEqual({ type: 'SOLID_FORMFILL_REPORT', filled: 1, skipped: 3 });
});

it('does not add a field moved into the form during the icon gesture', async () => {
  const { onIcon, now } = mountListening(
    '<form id="first"><input id="name" autocomplete="name"></form><input id="other" autocomplete="name">',
  );
  const began = now();
  deep('other')!.setAttribute('form', 'first');
  await settle();
  onIcon.get('click')!({ isTrusted: true, timeStamp: began });
  await finished(1);
  expect(requested()).toEqual([['name']]);
  expect(deep('name')!.value).toBe('Alex');
  expect(deep('other')!.value).toBe('');
});

it('skips fields hidden then revealed across scans of a pending review', async () => {
  mount('<form><input id="name" autocomplete="name"><input id="other" autocomplete="name"></form>');
  let release!: (reply: FormFillResponse) => void;
  send.mockImplementationOnce(
    () =>
      new Promise<FormFillResponse>((resolve) => {
        release = resolve;
      }),
  );
  trigger();
  expect(requested()).toEqual([['name', 'name']]);
  deep('other')!.hidden = true;
  await settle();
  deep('other')!.hidden = false;
  await settle();
  release(response);
  await finished(1);
  expect(deep('name')!.value).toBe('Alex');
  expect(deep('other')!.value).toBe('');
});

it('checks layout before the batch and again immediately before each native setter', async () => {
  mount(`<form><input id="name" autocomplete="name"><input id="vanishes" autocomplete="name">
    <input id="appears" autocomplete="name"><input id="stable" autocomplete="name"></form>`);
  const first = deep('name')!;
  const vanishes = deep('vanishes')!;
  const appears = deep('appears')!;
  const events: string[] = [];
  first.form!.addEventListener('input', (event) => events.push((event.target as Element).id));
  trigger();
  expect(requested()[0]).toHaveLength(4);
  // Model :valid selectors changing layout synchronously, without any event or mutation.
  vi.spyOn(layout.current, 'rendered').mockImplementation((element) => {
    if (element === vanishes) return first.value === '';
    if (element === appears) return first.value !== '';
    return true;
  });
  await finished(1);
  expect([first.value, vanishes.value, appears.value, deep('stable')!.value]).toEqual([
    'Alex',
    '',
    '',
    'Alex',
  ]);
  expect(events).toEqual(['name', 'stable']);
  expect(send.mock.calls[1][0]).toEqual({ type: 'SOLID_FORMFILL_REPORT', filled: 2, skipped: 2 });
});

it('confirms only the new request after a back/forward restore and drops the old reply', async () => {
  mount();
  const check = (nonce?: string, sender: object = { id: 'ours' }) => {
    const reply = vi.fn();
    receive({ type: 'SOLID_FORMFILL_CHECK', nonce }, sender, reply);
    return reply.mock.calls[0]?.[0];
  };
  expect(check()).toBeNull();
  trigger();
  const first = requests()[0][0].nonce;
  expect(first).toEqual(expect.any(String));
  expect(check(first)).toBe(first);
  expect(check()).toBeNull();
  expect(check(first, { id: 'other' })).toBeUndefined();
  expect(check(first, { id: 'ours', tab: { id: 2 } })).toBeUndefined();
  dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pagehide', { persisted: true }));
  expect(check(first)).toBeNull();
  dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: true }));
  // Start a fresh review in the same document before the first response arrives.
  let release!: (reply: FormFillResponse) => void;
  send.mockImplementationOnce(
    () =>
      new Promise<FormFillResponse>((resolve) => {
        release = resolve;
      }),
  );
  trigger();
  expect(requests()).toHaveLength(2);
  const second = requests()[1][0].nonce;
  expect(second).toEqual(expect.any(String));
  expect(second).not.toBe(first);
  expect(check(first)).toBeNull();
  expect(check(second)).toBe(second);
  await send.mock.results[0].value;
  expect(deep('name')!.value).toBe('');
  expect(send).toHaveBeenCalledTimes(2);
  expect(check(second)).toBe(second);
  release(response);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(deep('name')!.value).toBe('Alex');
  expect(check(second)).toBeNull();
});

it.each(['keydown', 'pointerdown'])('discards a dismissed menu on a new %s', (type) => {
  mount();
  openMenu(deep('name')!);
  onWindow.get(type)!({ isTrusted: true, timeStamp: dom.window.performance.now() });
  receive({ type: 'SOLID_FORMFILL_TRIGGER' }, { id: 'ours' });
  expect(send).not.toHaveBeenCalled();
});

it('places just one icon for an ownerless control below two shadow-separated forms', async () => {
  mount(`<form><x-outer><template shadowrootmode="open"><form>
    <x-inner><template shadowrootmode="open"><input id="name" autocomplete="name"></template></x-inner>
  </form></template></x-outer></form>`);
  await settle();
  expect(roots).toHaveLength(1);
  trigger();
  await finished(1);
  expect(deep('name')!.value).toBe('Alex');
});
