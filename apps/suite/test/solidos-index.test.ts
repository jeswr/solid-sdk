// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { NS } from "@jeswr/suite-vocab";
import { expect, it, vi } from "vitest";
import { discoverRegistrations } from "../src/apps/docs/lib/model/type-index";
import { readTypeIndexes } from "../src/apps/home/lib/model/type-index";
import { fixtureFetch, rdf, STORAGE, WEB_ID } from "./home-model/fixtures";

const prefs = `${STORAGE}settings/prefs.ttl`;
const index = `${STORAGE}settings/privateTypeIndex.ttl`;
const more = `${STORAGE}profile/more.ttl`;
const see = `${NS.RDFS}seeAlso`;
const links = `<${WEB_ID}> <${NS.PIM}preferencesFile> <${prefs}#settings>.`;
const preferences = `<${WEB_ID}> solid:privateTypeIndex <privateTypeIndex.ttl>, <privateTypeIndex.ttl#alias>.`;
// mashlib 3.1.2, contacts-pane 4.1.0, Sharing > private link.
const saved = `<> a solid:TypeIndex, solid:UnlistedDocument.
  <#id1798673286181> solid:forClass <http://www.w3.org/2006/vcard/ns#AddressBook>;
    solid:instance <friends/index.ttl#this>.`;
const book = {
  forClass: `${NS.VCARD}AddressBook`,
  instance: `${STORAGE}settings/friends/index.ttl#this`,
};

it("reads a SolidOS checkbox in Home and the shared document model", async () => {
  const profile = await rdf(links, WEB_ID);
  const send = fixtureFetch({ [prefs]: preferences, [index]: saved });
  const home = await readTypeIndexes(send, WEB_ID, profile, STORAGE);
  expect(home).toEqual({ locations: [book], failures: [], truncated: false });
  expect(send.mock.calls.map(([url]) => String(url))).toEqual([prefs, index]);
  expect(await discoverRegistrations(WEB_ID, profile, send, STORAGE)).toEqual([book]);
});

it("keeps the path through a linked profile without following a cycle or another pod", async () => {
  const profile = await rdf(`<#me> <${see}> <${more}#profile>, <https://other.test/me>.`, WEB_ID);
  const send = fixtureFetch({
    [more]: `${links} <${WEB_ID}> <${see}> <${WEB_ID}>. <#somebody> solid:publicTypeIndex <wrong>.`,
    [prefs]: preferences,
    [index]: saved,
  });
  const onIndex = vi.fn();
  const found = await readTypeIndexes(send, WEB_ID, profile, STORAGE, { onIndex });
  expect(found.locations).toEqual([book]);
  expect(onIndex).toHaveBeenCalledWith(index, [book], [more, prefs]);
  expect(send.mock.calls.map(([url]) => String(url))).toEqual([more, prefs, index]);
});

it("reads a public pointer kept only in preferences with the public transport", async () => {
  const profile = await rdf(links, WEB_ID);
  const publicIndex = `${STORAGE}settings/publicTypeIndex.ttl`;
  const storage = fixtureFetch({
    [prefs]: `<${WEB_ID}> solid:publicTypeIndex <publicTypeIndex.ttl>;
      solid:privateTypeIndex <https://other.test/private.ttl>.`,
  });
  const publicFetch = fixtureFetch({
    [publicIndex]: saved.replace("UnlistedDocument", "ListedDocument"),
  });
  expect(await discoverRegistrations(WEB_ID, profile, storage, STORAGE, true, publicFetch)).toEqual(
    [book],
  );
  expect(storage.mock.calls.map(([url]) => String(url))).toEqual([prefs]);
  expect(publicFetch.mock.calls.map(([url]) => String(url))).toEqual([publicIndex]);
});

it("keeps checkbox targets inside storage and away from access rules", async () => {
  const profile = await rdf(links, WEB_ID);
  const send = fixtureFetch({
    [prefs]: preferences,
    [index]: saved.replace("friends/index.ttl#this", "private.ttl.acl#rule"),
  });
  expect((await readTypeIndexes(send, WEB_ID, profile, STORAGE)).locations).toEqual([]);
});
