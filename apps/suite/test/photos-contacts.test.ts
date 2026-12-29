// AUTHORED-BY Claude Opus 5.6
// The people that Photos and Drive offer to share with, read from a pod's address books.
import { expect, it } from "vitest";
import { sharingContacts } from "../src/apps/photos/lib/data/contacts";
import type { PodSession } from "../src/lib/session/pod-session";
import { ALICE, BOB, BOOK, INDEX, PEOPLE, PM, ROOT, setup, VCARD_PREFIX } from "./contacts-support";

const alice = { webId: "https://alice.example/profile#me", displayName: "Alice" };
const pat = { webId: "https://pat.example/profile#me", displayName: "Pat Morgan" };
const contact = (name: string, webId?: string) =>
  `${VCARD_PREFIX} <#this> a vcard:Individual; vcard:fn "${name}"${
    webId ? `; vcard:url [ a vcard:WebId; vcard:value <${webId}> ]` : ""
  } .`;

async function people() {
  const { pod } = await setup();
  pod.seed(
    INDEX,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#> . ${VCARD_PREFIX}
    <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this> .
    <#flat> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}#it> .`,
  );
  const session = {
    mode: "solid",
    webId: `${ROOT}profile/card#me`,
    storageUrl: ROOT,
    fetch: pod.fetch,
  } as PodSession;
  return { pod, read: () => sharingContacts(session), me: session.webId };
}

it("offers everyone with an address once, from the address book and from single contacts", async () => {
  const { pod, read } = await people();
  // Bob has no address to share with; Alice is also kept as a single contact.
  pod.seed(BOB, contact("Bob"));
  expect(await read()).toEqual([pat, alice]);
  expect(pod.requests.filter(({ url }) => url === ALICE)).toHaveLength(1);
});
it("doesn't offer the person themselves", async () => {
  const { pod, read, me } = await people();
  pod.seed(BOB, contact("Me", me));
  expect(await read()).toEqual([pat, alice]);
});
it("leaves out a contact that can't be read, and still offers the others", async () => {
  const { pod, read } = await people();
  pod.fail = (url) => (url === ALICE ? new Response(null, { status: 403 }) : undefined);
  pod.seed(BOB, contact("Bob", "https://bob.example/#me"));
  expect(await read()).toEqual([pat, { webId: "https://bob.example/#me", displayName: "Bob" }]);
});
// One missing document used to lose everyone.
it.each([
  ["address book", BOOK, 404, [pat]],
  ["list of people", PEOPLE, 410, [pat]],
  ["list of where contacts are kept", INDEX, 404, [alice]],
])("offers the people it finds when there is no %s", async (_, missing, status, expected) => {
  const { pod, read } = await people();
  pod.fail = (url) => (url === missing ? new Response(null, { status }) : undefined);
  expect(await read()).toEqual(expected);
});
it.each([
  INDEX,
  BOOK,
  PEOPLE,
])("fails when %s can't be read, so that it is asked again", async (broken) => {
  const { pod, read } = await people();
  pod.fail = (url) => (url === broken ? new Response(null, { status: 503 }) : undefined);
  await expect(read()).rejects.toMatchObject({ status: 503 });
  pod.fail = undefined;
  expect(await read()).toEqual([pat, alice]);
});
