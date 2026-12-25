// AUTHORED-BY Claude Opus 5.6
import { setTimeout as pause } from "node:timers/promises";
import { afterAll, vi } from "vitest";

/**
 * Coverage places what a test file ran by an offset that Vitest records once a module has finished
 * loading. A file that ended while a part of the page was still loading reported offset 0 for it.
 * When its report was merged last, that offset was used for every other file's report of the module
 * too, and the coverage job called tested lines untested. A module that never loads is not waited for.
 */
afterAll(async () => {
  const stop = new AbortController();
  await Promise.race([
    vi.dynamicImportSettled(),
    pause(5000, undefined, { signal: stop.signal }).catch(() => {}),
  ]);
  stop.abort();
});
