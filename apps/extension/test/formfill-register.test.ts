// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from 'vitest';
import { FORM_FILL_SCRIPT, syncFormFillPages } from '../src/background/formfill-register';

function browser(registered: string[] = []) {
  const scripting = {
    getRegisteredContentScripts: vi.fn(async () => registered.map((id) => ({ id }))),
    registerContentScripts: vi.fn(async () => {
      registered.push(FORM_FILL_SCRIPT.id);
    }),
    unregisterContentScripts: vi.fn(async () => {
      registered.splice(0);
    }),
    executeScript: vi.fn(() => Promise.reject(new Error('refused'))),
  };
  const tabs = {
    query: vi.fn(async () => [
      { id: 1, url: 'https://shop.example/' },
      { id: 2, url: 'chrome://settings/' },
      { id: 3, url: 'https://asleep.example/', discarded: true },
      { url: 'https://no-id.example/' },
      { id: 5 },
    ]),
    sendMessage: vi.fn(() => Promise.reject(new Error('gone'))),
  };
  return { scripting, tabs, api: { scripting, tabs } as unknown as typeof chrome };
}

it('adds the script at the first sign-in, to new pages and to ordinary open ones', async () => {
  const { scripting, tabs, api } = browser(['solid-origin-other']);
  expect(await syncFormFillPages(true, api)).toBe(true);
  expect(scripting.registerContentScripts).toHaveBeenCalledWith([FORM_FILL_SCRIPT]);
  expect(scripting.executeScript).toHaveBeenCalledTimes(1);
  expect(scripting.executeScript).toHaveBeenCalledWith({
    target: { tabId: 1, allFrames: true },
    files: ['content/formfill.js'],
    injectImmediately: true,
  });
  // Every later wake finds it there and touches no page.
  expect(await syncFormFillPages(true, api)).toBe(false);
  expect(scripting.executeScript).toHaveBeenCalledTimes(1);
  expect(tabs.sendMessage).not.toHaveBeenCalled();
});

it('takes it out when the last account goes, and does nothing before the first', async () => {
  const before = browser();
  expect(await syncFormFillPages(false, before.api)).toBe(false);
  expect(before.tabs.query).not.toHaveBeenCalled();
  const { scripting, tabs, api } = browser([FORM_FILL_SCRIPT.id]);
  expect(await syncFormFillPages(false, api)).toBe(true);
  expect(scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: [FORM_FILL_SCRIPT.id] });
  expect(tabs.sendMessage).toHaveBeenCalledTimes(1);
  expect(tabs.sendMessage).toHaveBeenCalledWith(1, { type: 'SOLID_FORMFILL_STOP' });
  expect(scripting.executeScript).not.toHaveBeenCalled();
});

it('is quiet where the browser has no scripting, or it fails', async () => {
  expect(await syncFormFillPages(true, {} as typeof chrome)).toBe(false);
  const { scripting, api } = browser();
  scripting.registerContentScripts.mockRejectedValueOnce(new Error('no'));
  expect(await syncFormFillPages(true, api)).toBe(false);
});
