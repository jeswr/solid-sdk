// AUTHORED-BY Claude Opus 5.5
/** Parsing edges of the warmer's best-effort RDF helpers. */
import { describe, expect, it } from 'vitest';
import {
  aclFromLinkHeader,
  aclUrlFor,
  containerChildren,
  deriveSeeds,
  isContainer,
  parseTurtle,
} from '../src/warmer-rdf.js';

describe('warmer RDF edges', () => {
  it('parses without a base IRI and treats parse errors as empty', () => {
    expect(parseTurtle('<https://a/s> <https://a/p> <https://a/o> .')).toHaveLength(1);
    expect(parseTurtle('<<< not turtle')).toEqual([]);
  });

  it('classifies containers by path and refuses unparseable URLs', () => {
    expect(isContainer('https://pod.example/c/')).toBe(true);
    expect(isContainer('https://pod.example/c/r')).toBe(false);
    expect(isContainer('not a url')).toBe(false);
  });

  it('derives no ACL for an ACL or an unparseable resource', () => {
    expect(aclUrlFor('https://pod.example/r.acl')).toBeUndefined();
    expect(aclUrlFor('not a url')).toBeUndefined();
    expect(aclUrlFor('https://pod.example/r')).toBe('https://pod.example/r.acl');
  });

  it('skips malformed and non-acl Link parts', () => {
    expect(aclFromLinkHeader('https://pod.example/r', 'garbage, <x>; rel="type"')).toBeUndefined();
    expect(aclFromLinkHeader('https://pod.example/r', '<a.acl>; rel=acl')).toBe(
      'https://pod.example/a.acl',
    );
  });

  it('deduplicates container members and drops ones that cannot be absolutised', () => {
    const listing = `<https://pod.example/c/> <http://www.w3.org/ns/ldp#contains> <https://pod.example/c/a>, <https://pod.example/c/a> .`;
    expect(containerChildren('https://pod.example/c/', listing)).toEqual([
      'https://pod.example/c/a',
    ]);
  });

  it('falls back to ldp:contains on any subject and drops members that are not URLs', () => {
    // Some servers anchor the listing on a fragment of the container.
    const listing = `<https://pod.example/c/#it> <http://www.w3.org/ns/ldp#contains> <https://pod.example/c/b>, <http://[bad> .`;
    expect(containerChildren('https://pod.example/c/', listing)).toEqual([
      'https://pod.example/c/b',
    ]);
  });

  it('accepts a profile whose WebID has no fragment, or cannot be parsed', () => {
    const profile = `<https://alice.example/profile> <http://www.w3.org/ns/pim/space#storage> <https://alice.example/>, <https://alice.example/> .`;
    expect(deriveSeeds('https://alice.example/profile', profile).map((seed) => seed.url)).toContain(
      'https://alice.example/',
    );
    expect(deriveSeeds('urn:not-http', profile)).toEqual([]);
    // A WebID that is not an absolute URL has no document subject to fall back to.
    expect(deriveSeeds('alice', profile)).toEqual([]);
  });
});
