// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from 'vitest';
import { isValidGrant, isWithinTarget } from '../src/background/core/class-grant';

// safePathUrl admits only HTTP(S), so an opaque origin cannot reach the grant gate today.
// Replace it to check the gate still refuses one: two opaque origins both serialise as
// 'null' and would otherwise compare equal.
vi.mock('../src/background/core/class-path', () => ({
  safePathUrl: (value: string) => new URL(value),
}));

it.each([
  'data:/contacts/',
  'about:/contacts/',
])('never matches or validates the opaque origin of %s', (url) => {
  expect(new URL(url).origin).toBe('null');
  expect(isWithinTarget({ url, kind: 'instance' }, url)).toBe(false);
  expect(isWithinTarget({ url, kind: 'container' }, url)).toBe(false);
  const grant = {
    grantId: 'g',
    webId: 'https://alice.example/#me',
    dataClass: 'https://schema.org/Person',
    createdAt: 1,
    expiresAt: 2,
    modes: ['read'],
    targets: [],
  };
  expect(isValidGrant({ ...grant, origin: 'https://app.example' })).toBe(true);
  expect(isValidGrant({ ...grant, origin: url })).toBe(false);
});
