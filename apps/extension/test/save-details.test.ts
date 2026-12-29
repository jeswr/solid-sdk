// AUTHORED-BY Claude Opus 5.6
/** What a page says is hostile: these pages lie, overflow and try to break the reader. */
import { describe, expect, it } from 'vitest';
import { refusalMessage, savableAddress } from '../src/background/save/address';
import {
  boundedRecipe,
  line,
  pageDraft,
  pageEvent,
  pageRecipe,
  quotation,
} from '../src/background/save/details';

const ld = (value: unknown) => [JSON.stringify(value)];
const recipe = (extra = {}) => ({ '@type': 'Recipe', name: 'Beans', ...extra });
const event = (extra = {}) => ({
  '@type': 'Event',
  name: 'Show',
  startDate: '2027-03-04',
  ...extra,
});

describe('savableAddress', () => {
  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'chrome://settings/',
    'blob:https://a.example/x',
    'view-source:https://a.example/',
    'https://user:pass@a.example/',
    'https://user@a.example/',
    'https:a.example',
    'https:\\\\a.example\\x',
    'https:///a.example',
    'http://',
    '//a.example/',
    `https://a.example/${'x'.repeat(9_000)}`,
    '',
    null,
    undefined,
    {},
  ])('refuses %j', (value) => {
    expect(savableAddress(value)).toBeNull();
  });

  it.each([
    ['https://a.example/x?id=1#part', 'https://a.example/x?id=1#part'],
    ['https://a.example/x?utm_source=n&id=1&fbclid=z', 'https://a.example/x?id=1'],
    ['https://a.example/x?UTM_Medium=n', 'https://a.example/x'],
    // Not a campaign parameter: it can choose what the page shows.
    ['https://a.example/?ref=9&source=b', 'https://a.example/?ref=9&source=b'],
    // Bytes the site wrote stay as written.
    ['https://a.example/?q=a%20b+c&&x', 'https://a.example/?q=a%20b+c&&x'],
    ['https://a.example/#:~:text=hello', 'https://a.example/'],
    ['https://a.example/#top:~:text=hello', 'https://a.example/#top'],
    ['https://a.example/#/route?utm_source=x', 'https://a.example/#/route?utm_source=x'],
    ['http://192.168.0.2/wiki', 'http://192.168.0.2/wiki'],
  ])('saves %s as %s', (value, saved) => {
    expect(savableAddress(value)).toBe(saved);
  });

  it('says why in words, without repeating the address', () => {
    expect(refusalMessage(undefined)).toContain('Your browser keeps this page private');
    expect(refusalMessage('https://user:hunter2@a.example/')).toContain('password');
    expect(refusalMessage('https://user:hunter2@a.example/')).not.toContain('hunter2');
    expect(refusalMessage('file:///home/me/x.html')).toContain('file on your computer');
  });
});

describe('text from the page', () => {
  it('loses control and direction-override characters and stays within its limit', () => {
    expect(line('a\u0000b\u202ec\u2066d\n\te', 50)).toBe('abcd e');
    expect(line('😀'.repeat(20), 5)).toBe('😀😀😀😀😀');
    expect(line({ toString: () => 'x' }, 5)).toBe('');
    expect(quotation('x'.repeat(50_000)).length).toBeLessThan(5_010);
    expect(quotation('  ')).toBe('');
  });

  it('keeps markup as characters, never as anything to render', () => {
    const draft = pageDraft(
      'https://a.example/',
      '<img src=x onerror=alert(1)>',
      { description: '<script>1</script>', selection: '<b>bold</b>', blocks: [] },
      { suggest: true },
    );
    expect(draft).toMatchObject({
      title: '<img src=x onerror=alert(1)>',
      description: '<script>1</script>',
      note: '“<b>bold</b>”',
    });
  });

  it('gives a plain bookmark when the page could not be read, and reads nothing when told not to', () => {
    expect(pageDraft('https://a.example/', 'T', null, { suggest: true })).toEqual({
      url: 'https://a.example/',
      title: 'T',
      description: '',
      note: '',
      limited: true,
    });
    const reading = { description: '', selection: '', blocks: ld(recipe()) };
    expect(pageDraft('https://a.example/', 'T', reading, { suggest: false }).recipe).toBe(
      undefined,
    );
    expect(pageDraft('https://a.example/', 'T', reading, { suggest: true }).recipe?.name).toBe(
      'Beans',
    );
  });
});

describe('hostile JSON-LD', () => {
  it('skips blocks that are not JSON, not strings or too large, and still reads a later one', () => {
    const good = JSON.stringify(event());
    const blocks = ['{', 7, null, `"${'x'.repeat(200_001)}"`, '[]', 'null', '"text"', good];
    expect(pageEvent(blocks)?.name).toBe('Show');
    expect(pageEvent('nope')).toBeUndefined();
    expect(pageEvent({ length: 1e9 })).toBeUndefined();
  });

  it('reads at most twenty blocks', () => {
    expect(pageEvent([...Array(20).fill('{}'), JSON.stringify(event())])).toBeUndefined();
  });

  it('survives deep nesting and enormous graphs in bounded time', () => {
    const deep = `${'{"@graph":['.repeat(9_000)}${']}'.repeat(9_000)}`;
    const wide = JSON.stringify({ '@graph': Array(60_000).fill({}) });
    const started = performance.now();
    expect(pageEvent([deep, wide])).toBeUndefined();
    expect(pageRecipe([deep, wide])).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it('is not confused by prototype keys', () => {
    const block = `{"__proto__":{"@type":"Event","name":"Bad","startDate":"2027-01-01"},"constructor":{"prototype":{"polluted":true}}}`;
    expect(pageEvent([block])).toBeUndefined();
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it.each([
    [{ name: { '@value': 'x' } }],
    [{ name: '' }],
    [{ startDate: 'soon' }],
    [{ startDate: '2027-02-30' }],
    [{ startDate: 20270304 }],
    [{ '@type': 'https://evil.example/Event' }],
    [{ '@type': 'EventReservation' }],
  ])('ignores an event with %j', (extra) => {
    expect(pageEvent(ld(event(extra)))).toBeUndefined();
  });

  it('drops an end that is before the start, and bounds every field', () => {
    const read = pageEvent(
      ld(
        event({
          name: 'n'.repeat(5_000),
          endDate: '2027-03-01',
          location: { name: 'Hall', address: { streetAddress: 'x'.repeat(5_000), evil: 'y' } },
          description: 'd'.repeat(90_000),
        }),
      ),
    );
    expect(read?.end).toBeUndefined();
    expect(read?.name).toHaveLength(300);
    expect(read?.location?.length).toBeLessThanOrEqual(300);
    expect(read?.description).toHaveLength(2_000);
  });

  it('shows a time with an offset on this computer’s clock', () => {
    const read = pageEvent(ld(event({ startDate: '2027-03-04T19:30:00+01:00' })));
    expect(read?.allDay).toBe(false);
    expect(new Date(read?.start ?? '').toISOString()).toBe('2027-03-04T18:30:00.000Z');
  });

  it('keeps only known recipe fields, as bounded text, and only web pictures', () => {
    const read = pageRecipe(
      ld(
        recipe({
          recipeIngredient: Array(1_500).fill('salt'),
          recipeInstructions: ['Stir\u202e.'],
          image: 'javascript:alert(1)',
          url: 'https://phishing.example/',
          favourite: true,
        }),
      ),
    );
    expect(read?.ingredients).toHaveLength(500);
    expect(read?.instructions).toEqual(['Stir.']);
    expect(read?.image).toBeUndefined();
    expect(read).not.toHaveProperty('url');
    expect(read).not.toHaveProperty('favourite');
    expect(
      boundedRecipe({
        name: 'B',
        ingredients: [1, 'a', {}],
        image: 'https://user:pw@a.example/x.png',
        keywords: Array(99).fill('k'),
        extra: 1,
      }),
    ).toMatchObject({ name: 'B', ingredients: ['a'], image: undefined, instructions: [] });
    expect(() => boundedRecipe({ name: 4 })).toThrow('name');
    expect(() => boundedRecipe(null)).toThrow('name');
  });
});
