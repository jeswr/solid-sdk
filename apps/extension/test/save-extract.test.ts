// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
/** The one-shot page reader, run against real DOM with a page that fights back. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPage, readTab } from '../src/background/save/extract';

const block = (text: string, type = 'application/ld+json') => {
  const script = document.createElement('script');
  script.type = type;
  script.textContent = text;
  document.head.append(script);
  return script;
};

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('readPage', () => {
  it('uses nothing outside its own body, because Chrome sends only its source', () => {
    document.head.innerHTML = '<meta name="description" content="About">';
    const alone = new Function(`return (${readPage.toString()})()`) as typeof readPage;
    expect(alone().description).toBe('About');
  });

  it('caps the description, each block, all blocks together and how many it takes', () => {
    document.head.innerHTML = `<meta property="og:description" content="${'d'.repeat(9_000)}">`;
    block('x'.repeat(200_001));
    for (let i = 0; i < 30; i++) block('y'.repeat(100_000));
    const read = readPage();
    expect(read.description).toHaveLength(4_000);
    expect((read.blocks as string[]).map((text) => text.length)).toEqual(Array(5).fill(100_000));
  });

  it('is not fooled by a form that shadows the document’s own functions', () => {
    document.body.innerHTML = '<form name="querySelector"></form><form name="querySelectorAll">';
    block('{}');
    expect(readPage().blocks).toEqual(['{}']);
  });

  it('leaves the page as it found it, and fires nothing the page could hear', () => {
    block('{}');
    const before = document.documentElement.outerHTML;
    const dispatched = vi.spyOn(EventTarget.prototype, 'dispatchEvent');
    readPage();
    expect(dispatched).not.toHaveBeenCalled();
    expect(document.documentElement.outerHTML).toBe(before);
    dispatched.mockRestore();
  });
});

describe('readTab', () => {
  it('reads the top frame once, in the isolated world', async () => {
    const executeScript = vi.fn(async () => [{ result: { description: 'x' } }]);
    vi.stubGlobal('chrome', { scripting: { executeScript } });
    expect(await readTab(3)).toEqual({ description: 'x' });
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 3, frameIds: [0] },
      world: 'ISOLATED',
      func: readPage,
    });
  });

  it('gives up on a page Chrome protects or that never answers', async () => {
    vi.stubGlobal('chrome', {
      scripting: { executeScript: () => Promise.reject(new Error('Cannot access chrome://')) },
    });
    expect(await readTab(3)).toBeNull();
    vi.useFakeTimers();
    vi.stubGlobal('chrome', { scripting: { executeScript: () => new Promise(() => {}) } });
    const pending = readTab(3);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await pending).toBeNull();
  });
});
