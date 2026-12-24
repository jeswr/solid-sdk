// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it } from "vitest";
import { classifySubject } from "../../src/apps/home/lib/model/classify";
import { discoverDomainItems, recordTitle } from "../../src/apps/home/lib/model/discovery";
import { subjectOf } from "../../src/apps/home/lib/model/rdf";
import { setDateLocale } from "../../src/lib/dates";
import { fixtureFetch, rdf, STORAGE, WEB_ID } from "./fixtures";

const URL_ = `${STORAGE}journal/03248b3d.ttl`;
beforeEach(() => setDateLocale("en"));
afterEach(() => setDateLocale(undefined));

it.each([
  [
    '<#it> a <https://jeswr.org/ns/journal#Entry>; old:dateCreated "2026-12-21T18:30:00Z" .',
    "Journal entry, Dec 21, 2026",
  ],
  ['<#it> a <https://jeswr.org/ns/journal#Entry>; old:headline "First snow" .', "First snow"],
  ['<#it> a <https://jeswr.org/ns/journal#Entry>; old:dateCreated "soon" .', "Journal entry"],
  ["<#it> a schema:Vehicle .", "03248b3d.ttl"],
  ["<#it> a <https://unknown.example/Thing> .", "03248b3d.ttl"],
])("names a record without a name of its own: %s", async (body, title) => {
  const node = subjectOf(await rdf(body, URL_), `${URL_}#it`);
  expect(recordTitle(node, classifySubject(node), URL_)).toBe(title);
});

it("shows data it can't sort, but not the name lists that Contacts keeps for itself", async () => {
  const { items } = await discoverDomainItems("other", {
    storage: STORAGE,
    webId: WEB_ID,
    fetch: fixtureFetch({
      [`${STORAGE}contacts/`]: "<> ldp:contains <groups.ttl>, <ana.ttl> .",
      [`${STORAGE}contacts/groups.ttl`]: "<> schema:about <ana.ttl> .",
      [`${STORAGE}contacts/ana.ttl`]: '<#it> a vcard:Individual; vcard:fn "Ana" .',
      [`${STORAGE}health/`]: "<> ldp:contains <reading.ttl> .",
      [`${STORAGE}health/reading.ttl`]: '<#it> a <https://other.example/X>; schema:name "Mine" .',
    }),
  });
  expect(items.map((item) => item.title)).toEqual(["Mine"]);
});
