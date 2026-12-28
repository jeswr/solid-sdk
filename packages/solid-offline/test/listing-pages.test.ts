// AUTHORED-BY Claude Opus 5.6
import { expect, it } from 'vitest';
import { nextPages } from '../src/listing-pages.js';

const url = 'https://pod.example/c/';

it('uses the first of a repeated link parameter', () => {
  expect(nextPages(url, '<?page=2>; rel="next"; rel="prev"')).toEqual([`${url}?page=2`]);
  expect(nextPages(url, '<?page=2>; rel="prev"; rel="next"')).toEqual([]);
});

it('drops a next link whose target is not a URL and keeps the others', () => {
  expect(nextPages(url, '<http://[bad>; rel="next", <?page=3>; rel="next"')).toEqual([
    `${url}?page=3`,
  ]);
});
