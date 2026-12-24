// AUTHORED-BY Claude Fable 5.2
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';
import { PUBLISHED_CLIENT_ID_URL } from '../src/background/client-id-template';
import { DEFAULT_CLIENT_ID_MODE } from '../src/background/session-store';
import type { SettingsRequest, SettingsResponse } from '../src/shared/messages';
import type { SaveDefaults } from '../src/shared/save';
import { expectAccessible } from './permission-a11y';

let dom: JSDOM;
let openTab: ReturnType<typeof vi.fn>;
let send: ReturnType<typeof vi.fn<(message: SettingsRequest) => Promise<unknown>>>;

/** A worker double holding one stored mode; `fail` makes the next write answer an error. */
async function mount(
  initial: SettingsResponse | undefined = { ok: true, clientIdMode: 'dcr' },
  theme = 'light',
  write: (mode: string) => SettingsResponse | undefined = (mode) => ({
    ok: true,
    clientIdMode: mode as 'dcr' | 'document',
  }),
  saveDefaults: (defaults: SaveDefaults) => SettingsResponse = (defaults) => ({
    ok: true,
    clientIdMode: 'dcr',
    saveDefaults: defaults,
  }),
) {
  dom = new JSDOM(readFileSync(new URL('../src/options/options.html', import.meta.url), 'utf8'), {
    url: 'https://extension.example/options/options.html',
  });
  dom.window.localStorage.setItem('app-shell-theme', theme);
  send = vi.fn(async (message: SettingsRequest) => {
    if (message.type === 'SOLID_SETTINGS_GET') return initial;
    if (message.type === 'SOLID_SETTINGS_SET_CLIENT_ID_MODE') return write(message.clientIdMode);
    return saveDefaults(message.saveDefaults);
  });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  openTab = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { sendMessage: send },
    tabs: { create: openTab },
    commands: { getAll: async () => [{ name: 'save-page', shortcut: 'Alt+Shift+S' }] },
  });
  vi.resetModules();
  await import('../src/options/options');
  const document = dom.window.document;
  const radio = (mode: string) => document.getElementById(`mode-${mode}`) as HTMLInputElement;
  const save = document.getElementById('save') as HTMLButtonElement;
  await vi.waitFor(() => expect(radio('dcr').disabled).toBe(false));
  const choose = (mode: string) => {
    radio(mode).checked = true;
    radio(mode).dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };
  const submit = () =>
    document
      .getElementById('settings')!
      .dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  const text = (id: string) => document.getElementById(id)!.textContent ?? '';
  return { document, radio, save, choose, submit, text };
}
const writes = () =>
  send.mock.calls.map(([m]) => m).filter((m) => m.type === 'SOLID_SETTINGS_SET_CLIENT_ID_MODE');

afterEach(() => {
  dom.window.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['light', 'dark'])('renders an accessible form in the saved %s theme', async (theme) => {
  const { document, radio, save } = await mount(undefined, theme);
  expect(document.documentElement.classList.contains('dark')).toBe(theme === 'dark');
  expect(document.documentElement.lang).toBe('en');
  expect(document.title).toBe('Solid settings');
  expect(radio(DEFAULT_CLIENT_ID_MODE).checked).toBe(true);
  expect(radio('document').checked).toBe(false);
  expect(save.disabled).toBe(true);
  const group = document.getElementById('modes')!;
  expect(group.getAttribute('role')).toBe('radiogroup');
  expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toContain(
    'identifies itself',
  );
  // Each radio is named by its visible label and described by its explanation.
  for (const mode of ['dcr', 'document']) {
    expect(document.querySelector(`label[for="mode-${mode}"]`)?.textContent?.trim()).not.toBe('');
    for (const id of radio(mode).getAttribute('aria-describedby')!.split(' ')) {
      expect(document.getElementById(id)?.textContent?.trim()).not.toBe('');
    }
  }
  expect(document.querySelector('.permission-skip-link')?.getAttribute('href')).toBe('#content');
  await expectAccessible(document);
});

it('shows the hosted URL the code defines and warns that document mode fails sign-in', async () => {
  const { document, radio, text } = await mount();
  expect(text('document-url')).toBe(PUBLISHED_CLIENT_ID_URL);
  const warning = text('mode-document-warning');
  expect(warning).toContain('Sign-in fails in this mode until the document is published');
  expect(warning).toContain('does not fall back to registration');
  expect(radio('document').getAttribute('aria-describedby')).toContain('mode-document-warning');
  // The warning is visible before the mode is chosen, not only after saving.
  expect(document.getElementById('mode-document-warning')!.hidden).toBe(false);
  expect(text('mode-dcr-hint')).toContain('dynamic client registration');
  expect(document.querySelector('label[for="mode-dcr"]')?.textContent).toContain('default');
  expect(text('effect-hint')).toContain('applies the next time you sign in');
  expect(text('effect-hint')).toContain('already signed in stay signed in');
});

it('reads the stored mode and writes nothing until Save is pressed', async () => {
  const { radio, save, choose, submit, text } = await mount({ ok: true, clientIdMode: 'document' });
  expect(send).toHaveBeenCalledWith({ type: 'SOLID_SETTINGS_GET' });
  expect(radio('document').checked).toBe(true);
  expect(save.disabled).toBe(true);
  submit();
  choose('dcr');
  expect(save.disabled).toBe(false);
  expect(writes()).toEqual([]);
  choose('document');
  expect(save.disabled).toBe(true);
  choose('dcr');
  submit();
  await vi.waitFor(() => expect(text('status')).toContain('Saved.'));
  expect(writes()).toEqual([{ type: 'SOLID_SETTINGS_SET_CLIENT_ID_MODE', clientIdMode: 'dcr' }]);
  expect(text('status')).toContain('next time you sign in');
  expect(save.disabled).toBe(true);
  expect(radio('dcr').checked).toBe(true);
});

it('saves document mode, repeats the warning, and keeps focus on the chosen mode', async () => {
  const { document, radio, save, choose, submit, text } = await mount();
  choose('document');
  submit();
  expect(radio('document').disabled).toBe(true);
  expect(save.disabled).toBe(true);
  submit();
  await vi.waitFor(() => expect(text('status')).toContain('Saved.'));
  expect(writes()).toEqual([
    { type: 'SOLID_SETTINGS_SET_CLIENT_ID_MODE', clientIdMode: 'document' },
  ]);
  expect(text('status')).toContain('fails until that document is published');
  expect(document.getElementById('status')!.getAttribute('role')).toBe('status');
  expect(document.activeElement).toBe(radio('document'));
  choose('dcr');
  expect(text('status')).toBe('');
  expect(save.disabled).toBe(false);
});

it.each([
  [{ error: 'Settings require the extension settings page.' }, 'Settings require'],
  [undefined, 'The extension did not answer.'],
  [{ ok: true }, 'The extension did not answer.'],
  [{ ok: true, clientIdMode: 'other' } as unknown as SettingsResponse, 'did not answer'],
])('reports a refused save (%j) and keeps the stored mode', async (reply, message) => {
  const { document, radio, save, choose, submit, text } = await mount(
    undefined,
    'light',
    () => reply,
  );
  choose('document');
  submit();
  const error = document.getElementById('error')!;
  await vi.waitFor(() => expect(error.hidden).toBe(false));
  expect(error.getAttribute('role')).toBe('alert');
  expect(error.textContent).toContain('The setting was not saved.');
  expect(error.textContent).toContain(message);
  expect(text('status')).toBe('');
  // The choice is kept so Save can be retried; it is not shown as saved.
  expect(radio('document').checked).toBe(true);
  expect(save.disabled).toBe(false);
});

it('reports a rejected message channel', async () => {
  const { document, choose, submit } = await mount(undefined, 'light', () => {
    throw new Error('Extension context invalidated.');
  });
  choose('document');
  submit();
  const error = document.getElementById('error')!;
  await vi.waitFor(() => expect(error.hidden).toBe(false));
  expect(error.textContent).toBe('The setting was not saved. Extension context invalidated.');
});

it('explains an unreadable stored setting and lets a save replace it', async () => {
  const { document, radio, save, choose, submit, text } = await mount({
    error: 'Invalid clientIdMode setting; expected document or dcr.',
  });
  const error = document.getElementById('error')!;
  expect(error.hidden).toBe(false);
  expect(error.textContent).toContain('could not be read');
  expect(error.textContent).toContain('Invalid clientIdMode');
  expect(radio('dcr').checked).toBe(false);
  expect(radio('document').checked).toBe(false);
  expect(save.disabled).toBe(true);
  choose('dcr');
  submit();
  await vi.waitFor(() => expect(text('status')).toContain('Saved.'));
  expect(error.hidden).toBe(true);
});

it('renders worker text as text, never markup', async () => {
  const { document } = await mount({ error: '<img src=x onerror=alert(1)>' });
  expect(document.querySelector('#error img')).toBeNull();
  expect(document.getElementById('error')!.textContent).toContain('<img');
});

it('saves the defaults for new saves, trimmed, and says so', async () => {
  const { document, text } = await mount({
    ok: true,
    clientIdMode: 'dcr',
    saveDefaults: { suggest: true, tags: 'reading' },
  });
  const suggest = document.getElementById('save-suggest') as HTMLInputElement;
  const tags = document.getElementById('save-tags') as HTMLInputElement;
  const button = document.getElementById('save-defaults-save') as HTMLButtonElement;
  expect([suggest.checked, tags.value, button.disabled]).toEqual([true, 'reading', true]);
  suggest.checked = false;
  tags.value = 'later, home';
  tags.dispatchEvent(new dom.window.Event('input'));
  expect(button.disabled).toBe(false);
  document
    .getElementById('save-defaults')!
    .dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await vi.waitFor(() => expect(text('save-status')).toContain('Saved.'));
  expect(send).toHaveBeenCalledWith({
    type: 'SOLID_SETTINGS_SET_SAVE_DEFAULTS',
    saveDefaults: { suggest: false, tags: 'later, home' },
  });
  expect(button.disabled).toBe(true);
});

it('keeps what was typed when the defaults cannot be saved', async () => {
  const { document, text } = await mount(undefined, 'light', undefined, () => ({ error: 'no' }));
  const tags = document.getElementById('save-tags') as HTMLInputElement;
  tags.value = 'home';
  tags.dispatchEvent(new dom.window.Event('input'));
  document
    .getElementById('save-defaults')!
    .dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await vi.waitFor(() => expect(text('save-error')).toContain('were not saved'));
  expect(tags.value).toBe('home');
});

it('shows the shortcut, opens Chrome’s editor for it, and folds sign-in identity away', async () => {
  const { document, text } = await mount();
  await vi.waitFor(() => expect(text('shortcut-key')).toBe('Alt+Shift+S'));
  document.getElementById('shortcut-change')!.click();
  expect(openTab).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
  const advanced = document.getElementById('advanced') as HTMLDetailsElement;
  expect(advanced.open).toBe(false);
  expect(advanced.contains(document.getElementById('settings'))).toBe(true);
});
