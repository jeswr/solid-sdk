// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import { ContactPhotoError, isStoredPhoto } from "../src/apps/contacts/lib/model/photo";
import {
  ContactsController,
  type ContactsData,
  OFFLINE_PHOTO_MESSAGE,
} from "../src/apps/contacts/state/controller";
import { ContactsOutbox } from "../src/apps/contacts/state/outbox";
import {
  ALICE,
  BOOK,
  INDEX,
  listContainers,
  MemoryIntentStorage,
  PEOPLE,
  ROOT,
  setup,
  VCARD_PREFIX,
} from "./contacts-support";

const WEBID = `${ROOT}profile/card#me`;
const OLD = `${ROOT}contacts/photos/11111111-2222-3333-4444-555555555555.jpg`;
const LINK = "https://img.example/p.jpg";
const id = `${ALICE}#this`;
const DAY = 24 * 60 * 60 * 1000;
const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1])]);

async function harness({ outbox = false } = {}) {
  const { pod } = await setup();
  listContainers(pod);
  pod.seed(
    PEOPLE,
    `${VCARD_PREFIX} <${ALICE}#this> vcard:fn "Alice"; vcard:inAddressBook <${BOOK}#this>.`,
  );
  pod.seed(
    `${ROOT}profile/card`,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. <#me> solid:privateTypeIndex <${INDEX}>.`,
  );
  pod.seed(
    INDEX,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. @prefix vcard: <http://www.w3.org/2006/vcard/ns#>. <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>.`,
  );
  // Photos are files beside the address book's documents.
  const photos = new Map<string, Blob>([[OLD, jpeg()]]);
  const rdf = pod.fetch;
  const answer: { photo?: Response } = {};
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (!url.includes("/photos/")) return rdf(input, init);
    if (answer.photo) return answer.photo;
    const method = init?.method ?? "GET";
    if (method === "PUT") {
      expect(controller.isWriting(url)).toBe(true);
      photos.set(url, init?.body as Blob);
    } else if (method === "DELETE") photos.delete(url);
    else return new Response(photos.get(url) ?? null, { status: photos.has(url) ? 200 : 404 });
    return new Response(null, { status: 204 });
  };
  const errors = vi.fn();
  const storage = new MemoryIntentStorage();
  const queue = outbox ? new ContactsOutbox(new MemoryIntentStorage(), "queue") : null;
  const prepare = vi.fn(async (): Promise<Response | undefined> => undefined);
  const controller = new ContactsController(
    fetch,
    ROOT,
    WEBID,
    errors,
    () => storage,
    () => {},
    null,
    queue,
    prepare,
  );
  await controller.refresh();
  const data = (): ContactsData => controller.getSnapshot().data;
  return { pod, controller, errors, photos, answer, prepare, data };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a contact's own photo", () => {
  it("is stored for the form, shown at once, and given to the contact", async () => {
    const { controller, photos, data } = await harness();
    const url = await controller.savePhoto(jpeg());
    expect(isStoredPhoto(BOOK, url)).toBe(true);
    expect(controller.isWriting(url)).toBe(false);
    expect(photos.has(url)).toBe(true);
    await controller.update(id, { photo: url });
    expect(data().people[0]?.data.photo).toBe(url);
    expect(controller.photos.holds(url)).toBe(true);
    expect(controller.photos.holds(LINK)).toBe(false);
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const changed = vi.fn();
    controller.photos.subscribe(url, changed);
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(controller.photos.get(url)).toBe("blob:1");
    create.mockRestore();
  });
  it("replaces the old one, which is deleted, but a link to another site is left alone", async () => {
    const { controller, photos } = await harness();
    await controller.update(id, { photo: OLD });
    await controller.update(id, { note: "Same photo" });
    expect(photos.has(OLD)).toBe(true);
    const next = await controller.savePhoto(jpeg());
    await controller.update(id, { photo: next });
    await vi.waitFor(() => expect([...photos.keys()]).toEqual([next]));
    await controller.update(id, { photo: LINK });
    await vi.waitFor(() => expect(photos.size).toBe(0));
    await controller.update(id, { photo: undefined });
  });
  it("releases the first photo only after a retried add saves its replacement", async () => {
    const { controller, photos, data, pod } = await harness();
    const url = `${ROOT}contacts/people/robin.ttl`;
    pod.fail = (target, method) =>
      target === PEOPLE && method === "PUT" ? new Response(null, { status: 503 }) : undefined;
    await expect(controller.create({ name: "Robin", photo: OLD }, url)).rejects.toThrow();
    expect(photos.has(OLD)).toBe(true);
    pod.fail = undefined;
    const next = await controller.savePhoto(jpeg());
    await controller.create({ name: "Robin", photo: next }, url);
    expect(data().people.find((person) => person.url === url)?.data.photo).toBe(next);
    expect((await controller.model.loadContact(url)).data.photo).toBe(next);
    await vi.waitFor(() => expect([...photos.keys()]).toEqual([next]));
  });
  it("stays while another contact, or one in Trash, still uses it", async () => {
    const { controller, photos, data } = await harness();
    await controller.update(id, { photo: OLD });
    const other = await controller.create({ name: "Bob", photo: OLD });
    await controller.update(id, { photo: undefined });
    await settled();
    expect(photos.has(OLD)).toBe(true);
    await controller.update(id, { photo: OLD });
    const token = await controller.delete(other);
    await controller.update(id, { photo: undefined });
    await settled();
    expect(photos.has(OLD)).toBe(true);
    await controller.undo(token);
    expect(data().people.find((p) => `${p.url}#this` === other)?.data.photo).toBe(OLD);
    await controller.delete(other);
    await controller.emptyTrash();
    await vi.waitFor(() => expect(photos.has(OLD)).toBe(false));
  });
  it("goes with a contact whose time in Trash is over", async () => {
    const { controller, photos, data } = await harness();
    await controller.update(id, { photo: OLD });
    await controller.delete(id);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * DAY });
    try {
      await controller.refresh();
    } finally {
      vi.useRealTimers();
    }
    expect(data().trash).toEqual([]);
    await vi.waitFor(() => expect(photos.has(OLD)).toBe(false));
  });
  it("survives a merge, so undoing it brings the contact back whole", async () => {
    const { controller, photos, data } = await harness();
    await controller.update(id, { photo: OLD });
    const next = await controller.savePhoto(jpeg());
    const copy = await controller.create({ name: "Alice B", photo: next });
    const token = await controller.merge(id, [copy], {});
    await settled();
    expect(photos.size).toBe(2);
    if (!token) throw new Error("Expected an undo");
    await controller.undoMerge(token);
    expect(data().people.map(({ data }) => data.photo)).toEqual([OLD, next]);
  });
  it("is kept while Trash can't be read, or a change to another contact is unfinished", async () => {
    const broken = new Response(null, { status: 500 });
    const trash = await harness();
    await trash.controller.update(id, { photo: OLD });
    trash.pod.fail = (url) => (url.endsWith("/.trash/") ? broken : undefined);
    await trash.controller.update(id, { photo: undefined });
    const unfinished = await harness();
    await unfinished.controller.update(id, { photo: OLD });
    unfinished.pod.fail = (url, method) =>
      method === "PUT" && url.includes("/people/") && url !== ALICE ? broken : undefined;
    await expect(unfinished.controller.create({ name: "Bob" })).rejects.toThrow();
    await unfinished.controller.update(id, { photo: undefined });
    await settled();
    for (const { photos, data } of [trash, unfinished]) {
      expect(data().people[0]?.data.photo).toBeUndefined();
      expect(photos.has(OLD)).toBe(true);
    }
  });
  it("that no contact was saved with is deleted, quietly if it can't be", async () => {
    const { controller, photos, answer, errors } = await harness();
    const url = await controller.savePhoto(jpeg());
    await controller.discardPhoto(url);
    await vi.waitFor(() => expect(photos.has(url)).toBe(false));
    await controller.update(id, { photo: OLD });
    await controller.discardPhoto(OLD);
    await settled();
    expect(photos.has(OLD)).toBe(true);
    answer.photo = new Response(null, { status: 500 });
    await controller.update(id, { photo: undefined });
    await settled();
    expect(errors).not.toHaveBeenCalled();
  });
  it("is replaced by an edit made offline once that is saved", async () => {
    const { controller, photos, data } = await harness({ outbox: true });
    await controller.update(id, { photo: OLD });
    controller.setOnline(false);
    await controller.update(id, { photo: undefined });
    await controller.discardPhoto(OLD);
    await settled();
    expect(photos.has(OLD)).toBe(true);
    controller.setOnline(true);
    await vi.waitFor(() => expect(photos.has(OLD)).toBe(false));
    expect(data().people[0]?.data.photo).toBeUndefined();
  });
  it("says why it can't be saved", async () => {
    const { controller, errors, answer, prepare } = await harness();
    await expect(controller.savePhoto(new Blob(["<svg/>"]))).rejects.toThrow(ContactPhotoError);
    expect(errors).toHaveBeenLastCalledWith(expect.stringContaining("can't be used as a photo"));
    answer.photo = new Response(null, { status: 507 });
    await expect(controller.savePhoto(jpeg())).rejects.toThrow();
    expect(errors).toHaveBeenLastCalledWith("Could not save the photo. Please try again.");
    prepare.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(controller.savePhoto(jpeg())).rejects.toThrow();
    controller.setOnline(false);
    await expect(controller.savePhoto(jpeg())).rejects.toThrow();
    expect(errors).toHaveBeenLastCalledWith(OFFLINE_PHOTO_MESSAGE);
  });
});
