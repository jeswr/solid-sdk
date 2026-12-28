// AUTHORED-BY Claude Opus 5.6
/**
 * Puts the form-fill script in pages while somebody is signed in, and takes it out when nobody
 * is. Filling needs an account, so pages carry nothing for it before the first sign-in.
 */
import type { FormFillStop } from '../shared/messages';

export const FORM_FILL_SCRIPT = {
  id: 'solid-formfill',
  matches: ['http://*/*', 'https://*/*'],
  js: ['content/formfill.js'],
  // From the start, so that its listeners for a person's gestures run before the page's own.
  runAt: 'document_start',
  allFrames: true,
  persistAcrossSessions: true,
} satisfies chrome.scripting.RegisteredContentScript;

/** Returns whether anything changed. Callers run one at a time. */
export async function syncFormFillPages(
  signedIn: boolean,
  api: Pick<typeof chrome, 'scripting' | 'tabs'> = globalThis.chrome,
): Promise<boolean> {
  const { scripting, tabs } = api;
  if (!scripting?.registerContentScripts || !scripting.executeScript) return false;
  try {
    const registered = (await scripting.getRegisteredContentScripts()).some(
      ({ id }) => id === FORM_FILL_SCRIPT.id,
    );
    if (registered === signedIn) return false;
    if (signedIn) await scripting.registerContentScripts([FORM_FILL_SCRIPT]);
    else await scripting.unregisterContentScripts({ ids: [FORM_FILL_SCRIPT.id] });
    for (const tab of await tabs.query({})) {
      if (tab.id === undefined || tab.discarded || !/^https?:/.test(tab.url ?? '')) continue;
      // A page that refuses is one where nothing can be filled until it is loaded again.
      const done = signedIn
        ? scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: [...FORM_FILL_SCRIPT.js],
            injectImmediately: true,
          })
        : tabs.sendMessage(tab.id, { type: 'SOLID_FORMFILL_STOP' } satisfies FormFillStop);
      void Promise.resolve(done).catch(() => {});
    }
    return true;
  } catch {
    // Every fill is still checked by the worker against a signed-in account.
    return false;
  }
}
