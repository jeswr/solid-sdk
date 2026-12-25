// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { ContactsController } from "../src/apps/contacts/state/controller";
import { ContactsOutbox } from "../src/apps/contacts/state/outbox";
import {
  ALICE,
  BOOK,
  GROUPS,
  INDEX,
  listContainers,
  MemoryIntentStorage,
  PEOPLE,
  ROOT,
  setup,
  VCARD_PREFIX,
} from "./contacts-support";

const alice = `${ALICE}#this`;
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
  const errors = vi.fn();
  const storage = new MemoryIntentStorage();
  const make = () =>
    new ContactsController(
      pod.fetch,
      ROOT,
      `${ROOT}profile/card#me`,
      errors,
      () => storage,
      () => {},
      null,
      outbox ? new ContactsOutbox(new MemoryIntentStorage(), "queue") : null,
    );
  const controller = make();
  await controller.refresh();
  const starred = (of = controller) =>
    of.getSnapshot().data.groups.filter(({ data }) => data.name === "Starred");
  return { pod, controller, errors, make, starred };
}

describe("stars in the address book", () => {
  it("are a label that every device reads, made once however many are starred", async () => {
    const { controller, starred, make } = await harness();
    expect(await controller.star([])).toEqual([]);
    const bob = await controller.create({ name: "Bob" });
    const first = controller.star([alice, `${ROOT}contacts/people/gone.ttl#this`]);
    expect(starred()[0]?.data.members).toEqual([alice]);
    const second = controller.star([bob]);
    expect(await first).toEqual([alice]);
    expect(await second).toEqual([bob]);
    const other = make();
    await other.refresh();
    expect(starred(other)).toHaveLength(1);
    expect(new Set(starred(other)[0]?.data.members)).toEqual(new Set([alice, bob]));
    await controller.unstar(alice);
    expect(starred()[0]?.data.members).toEqual([bob]);
    // The label stays when nobody is starred, and is used again.
    await controller.unstar(bob);
    await other.refresh();
    expect(await other.star([alice])).toEqual([alice]);
    expect(starred(other).map(({ data }) => data.members)).toEqual([[alice]]);
  });
  it("wait on this device, without a word, while they can't be kept there", async () => {
    const { controller, starred, pod, errors, make } = await harness();
    expect(await make().star([alice])).toEqual([]);
    pod.fail = (url, method) =>
      method === "PUT" && url.includes("/groups/")
        ? new Response(null, { status: 403 })
        : undefined;
    expect(await controller.star([alice])).toEqual([]);
    expect(starred()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    controller.setOnline(false);
    expect(await controller.star([alice])).toEqual([]);
    expect(pod.files.get(GROUPS)?.body).not.toContain("Starred");
  });
  it("given offline are saved later, once the label exists", async () => {
    const { controller, starred } = await harness({ outbox: true });
    controller.setOnline(false);
    expect(await controller.star([alice])).toEqual([]);
    controller.setOnline(true);
    const bob = await controller.create({ name: "Bob" });
    await controller.star([bob]);
    controller.setOnline(false);
    expect(await controller.star([alice])).toEqual([alice]);
    controller.setOnline(true);
    await vi.waitFor(() => expect(controller.getSnapshot().queued).toBeUndefined());
    expect(new Set(starred()[0]?.data.members)).toEqual(new Set([alice, bob]));
  });
  it("leave out a contact that was deleted", async () => {
    const { controller, starred } = await harness();
    const bob = await controller.create({ name: "Bob" });
    await controller.delete(bob);
    await controller.star([alice, bob]);
    expect(starred()[0]?.data.members).toEqual([alice]);
  });
});
