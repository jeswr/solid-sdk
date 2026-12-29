// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { type KnownPerson, loadSharingContacts, readContacts } from "../src/shell/share/contacts";
import { INDEX, MemoryPod, ROOT, setup, VCARD_PREFIX } from "./contacts-support";

const ME = `${ROOT}profile/card#me`;
const BO = "https://bo.example/profile/card#me";
type Person = Parameters<Awaited<ReturnType<typeof setup>>["model"]["createContact"]>[1];
async function bookWith(...people: Person[]) {
  const { pod, model, book } = await setup();
  for (const person of people) await model.createContact(book, person);
  return pod;
}
async function all(pod: MemoryPod, people: KnownPerson[] = []) {
  for await (const batch of readContacts({ fetch: pod.fetch, storageUrl: ROOT, webId: ME }))
    people.push(...batch);
  return people;
}

it("reads names, account IDs and emails from the address book", async () => {
  const pod = await bookWith(
    { name: "Bo Lind", webId: BO, emails: ["mailto:bo@example.org"] },
    { name: "Me", webId: ME },
  );
  const people = await all(pod);
  expect(people).toContainEqual({ displayName: "Bo Lind", webId: BO, emails: ["bo@example.org"] });
  expect(people.some(({ webId }) => webId === ME)).toBe(false);
});
it("finds a book registered in the type index that the profile names", async () => {
  const { pod } = await setup();
  const index = `${ROOT}private/index.ttl`;
  pod.seed(
    ME.split("#")[0] as string,
    `<#me> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${index}> .`,
  );
  pod.seed(
    index,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#> . ${VCARD_PREFIX}
     <#a> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${ROOT}work/book.ttl#this> .`,
  );
  for (const [url, file] of [...pod.files])
    if (url.startsWith(`${ROOT}contacts/`))
      pod.seed(url.replace("/contacts/", "/work/"), file.body);
  const before = await all(pod);
  for (const url of [...pod.files.keys()])
    if (url.startsWith(`${ROOT}contacts/`)) pod.files.delete(url);
  const after = await all(pod);
  expect(after.length).toBeGreaterThan(0);
  expect(before).toEqual(expect.arrayContaining(after));
});
it("offers nobody when there is no address book, without calling it a failure", async () => {
  await expect(all(new MemoryPod())).resolves.toEqual([]);
});
it("does not treat names as unique when a single card couldn't be read", async () => {
  const { pod, model, book } = await setup();
  await model.createContact(book, { name: "Bo Lind", webId: BO });
  const other = await model.createContact(book, {
    name: "Bo Lane",
    webId: "https://other.example/#me",
  });
  pod.fail = (url) =>
    url === other.split("#")[0] ? new Response(null, { status: 503 }) : undefined;
  const found = await loadSharingContacts({ fetch: pod.fetch, storageUrl: ROOT, webId: ME });
  expect(found.people).toEqual([
    {
      displayName: "Alice",
      emails: ["alice@example.org"],
      webId: "https://alice.example/profile#me",
    },
    { displayName: "Bo Lind", webId: BO },
  ]);
  expect(found.incomplete).toBe(true);
});
it("gives the contacts it could read before it reports a failure", async () => {
  const pod = await bookWith({ name: "Bo Lind", webId: BO });
  pod.fail = (url) =>
    url === INDEX || url.endsWith("/alice.ttl") ? new Response(null, { status: 500 }) : undefined;
  const people: KnownPerson[] = [];
  await expect(all(pod, people)).rejects.toThrow();
  expect(people).toEqual([{ displayName: "Bo Lind", webId: BO }]);
});
it("gathers everyone into one list, and names those without an account ID", async () => {
  const pod = await bookWith({ name: "Bo Lind", webId: BO }, { name: "Bo Lind" }, { name: "Cass" });
  const session = { fetch: pod.fetch, storageUrl: ROOT, webId: ME };
  const found = await loadSharingContacts(session);
  expect(found.people).toContainEqual({ displayName: "Bo Lind", webId: BO });
  // Someone listed twice, once with an address, can be shared with.
  expect(found.unaddressed).toContain("Cass");
  expect(found.unaddressed).not.toContain("Bo Lind");
});
it("keeps who it found when a book can't be read, and rejects when it found nobody", async () => {
  const pod = await bookWith({ name: "Bo Lind", webId: BO });
  const session = { fetch: pod.fetch, storageUrl: ROOT, webId: ME };
  pod.fail = (url) =>
    url === INDEX || url.endsWith("/alice.ttl") ? new Response(null, { status: 500 }) : undefined;
  expect((await loadSharingContacts(session)).people).toEqual([
    { displayName: "Bo Lind", webId: BO },
  ]);
  expect((await loadSharingContacts(session)).incomplete).toBe(true);
  pod.fail = () => new Response(null, { status: 500 });
  await expect(loadSharingContacts(session)).rejects.toThrow();
});
