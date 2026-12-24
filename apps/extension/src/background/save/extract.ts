// AUTHORED-BY Claude Opus 5.6
/**
 * The one-shot page reader. `chrome.scripting.executeScript` serialises `readPage` and runs it
 * once in the extension's isolated world, so it can use nothing outside its own body and the
 * page can neither call it nor see that it ran: it touches no DOM, fires no event and answers
 * only to the worker. Its result is still page-controlled text; `details.ts` checks all of it.
 */

export interface PageReading {
  readonly description: unknown;
  readonly selection: unknown;
  readonly blocks: unknown;
}

const READ_TIMEOUT_MS = 3_000;

export function readPage(): PageReading {
  const MAX_BLOCKS = 20;
  const MAX_BLOCK = 200_000;
  const MAX_TOTAL = 500_000;
  // Reached through the prototype: `<form name="querySelectorAll">` shadows the document's own
  // property in the isolated world too.
  const query = (selector: string): Element | null =>
    Document.prototype.querySelector.call(document, selector);
  const content = (selector: string): string => {
    const node = query(selector);
    return node instanceof HTMLMetaElement ? node.content.slice(0, 4_000) : '';
  };
  const blocks: string[] = [];
  let total = 0;
  const scripts = Document.prototype.querySelectorAll.call(
    document,
    'script[type="application/ld+json" i]',
  );
  for (let index = 0; index < scripts.length && index < MAX_BLOCKS; index++) {
    let text = '';
    let fits = true;
    // Measure each text node before copying it, so an enormous block is never materialised.
    for (let child = scripts[index].firstChild; child; child = child.nextSibling) {
      if (!(child instanceof Text)) continue;
      if (text.length + child.length > MAX_BLOCK) {
        fits = false;
        break;
      }
      text += child.data;
    }
    if (!fits || total + text.length > MAX_TOTAL) continue;
    total += text.length;
    if (text) blocks.push(text);
  }
  return {
    description:
      content('meta[name="description" i]') || content('meta[property="og:description" i]'),
    selection: String(getSelection() ?? '').slice(0, 10_000),
    blocks,
  };
}

/** Read the top frame, or null when Chrome refuses the page or it does not answer in time. */
export async function readTab(tabId: number): Promise<PageReading | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), READ_TIMEOUT_MS);
    });
    const read = chrome.scripting
      .executeScript({ target: { tabId, frameIds: [0] }, world: 'ISOLATED', func: readPage })
      .then(([frame]) => (frame?.result as PageReading | undefined) ?? null);
    return await Promise.race([read, timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
