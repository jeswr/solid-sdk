// AUTHORED-BY Claude Opus 5.6
// Changing who is invited, and deleting, on the memory pod through the real pod-access code.

import { readContainerMembers } from "@jeswr/ldp-container";
import { type AcpDialect, createAccessClient, ownerPolicy, writeAcp } from "@jeswr/pod-access";
import type { StorageClient } from "@jeswr/storage-client";
import { beforeEach, expect, it, vi } from "vitest";
import {
  appendRsvp,
  createEventsRepository,
  EVENT_STATUS,
  type EventData,
  entities,
  InviteesError,
  RSVP_RESPONSE,
  UnshareError,
} from "../src/index.js";
import { eventData, harness, OWNER, ROOT } from "./harness.js";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/ldp-container", () => ({ readContainerMembers: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

const CLEO = "https://cleo.example/me";
const TAVI = "https://tavi.example/me";
const MARLOWE = "https://marlowe.example/me";
const guest = (webId: string) => ({ webId, event: `${ROOT}pending#it`, invitedAt: new Date() });
const named = (patch: Partial<EventData> = {}): EventData => ({
  ...eventData(),
  visibility: "invitees",
  ...patch,
});
const url = `${ROOT}events/supper/index.ttl`;
const replies = `${ROOT}events/supper/rsvps/`;

/** The same behaviour is required of both access models. */
async function open(model: "wac" | "acp") {
  const pod = harness(OWNER, model);
  const acpDialect: AcpDialect | undefined = model === "acp" ? "css" : undefined;
  if (model === "acp")
    await pod.storage.create(
      ROOT,
      await writeAcp(ownerPolicy(OWNER, true), ROOT, `${ROOT}.acr`, "css"),
      { name: ".acr", contentType: "text/turtle" },
    );
  const repository = createEventsRepository({
    fetch: pod.fetch,
    storageRoot: ROOT,
    owner: OWNER,
    acpDialect,
  });
  const access = createAccessClient({ storage: pod.storage, acpDialect });
  /** Each named agent's modes on a document, the organiser left out. */
  const modes = async (target: string) => {
    const found: Record<string, string[]> = {};
    for (const { agent, modes } of await access.grants(target)) {
      if (agent === OWNER) continue;
      const key = typeof agent === "string" ? agent : "public";
      found[key] = [...new Set([...(found[key] ?? []), ...modes])].sort();
    }
    return found;
  };
  const list = async () =>
    (await repository.invitees((await repository.list())[0] as never)).map((g) => g.webId);
  return { ...pod, repository, access, modes, list, suffix: model === "acp" ? ".acr" : ".acl" };
}
/** Fail access writes to one document while `on`, counting from its nth write. */
function refuse(storage: StorageClient, target: string, nth = 1) {
  const write = storage.write.bind(storage);
  const state = { on: true, seen: 0 };
  storage.write = async (at, ...rest) => {
    // writeRdf goes through write too.
    if (at === target && state.on && ++state.seen >= nth) throw new Error("offline");
    return write(at, ...rest);
  };
  return state;
}

it.each([
  "wac",
  "acp",
] as const)("adds and removes guests of a published invitation on %s", async (model) => {
  const pod = await open(model);
  const event = await pod.repository.create(
    named({ guestListVisible: true }),
    [guest(CLEO)],
    "supper",
  );
  const added = await pod.repository.addInvitees(event, [
    guest(TAVI),
    guest(TAVI),
    guest(CLEO),
    guest(OWNER),
    { displayName: "Marlowe", event: `${ROOT}pending#it`, invitedAt: new Date() },
  ]);
  expect(added.map((g) => g.webId ?? g.displayName)).toEqual([CLEO, TAVI, "Marlowe"]);
  expect(added.every((g) => g.event === entities.Event.subject(url))).toBe(true);
  expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"], [TAVI]: ["read"] });
  expect(await pod.modes(replies)).toEqual({
    [CLEO]: ["append", "read"],
    [TAVI]: ["append", "read"],
  });
  // The invitation document itself is untouched, so its version still allows the next edit.
  expect((await pod.repository.list())[0]?.etag).toBe(event.etag);

  const left = await pod.repository.removeInvitee(event, CLEO);
  expect(left.map((g) => g.webId ?? g.displayName).sort()).toEqual(["Marlowe", TAVI]);
  expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
  expect(await pod.modes(replies)).toEqual({ [TAVI]: ["append", "read"] });
  expect((await pod.list()).sort()).toEqual([TAVI, undefined]);
});
it("changes no access while the invitation is a draft, and publishing then covers the new list", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(
    named({ publication: "draft" }),
    [guest(CLEO)],
    "supper",
  );
  await pod.repository.addInvitees(draft, [guest(TAVI)]);
  await pod.repository.removeInvitee(draft, CLEO);
  expect(await pod.modes(url)).toEqual({});
  await pod.repository.update(draft, { ...draft, publication: "published" });
  expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
});
it("keeps a link invitation's public access as it is when its named guests change", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(eventData(), [], "supper");
  await pod.repository.addInvitees(event, [guest(TAVI)]);
  expect(await pod.modes(url)).toEqual({ public: ["read"] });
  expect(await pod.modes(replies)).toEqual({ public: ["append"] });
  expect(await pod.repository.removeInvitee(event, TAVI)).toEqual([]);
  expect(await pod.modes(url)).toEqual({ public: ["read"] });
});
it("gives new guests of a cancelled event Read only, and renews nobody else's access", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const cancelled = await pod.repository.update(event, {
    ...event,
    eventStatus: EVENT_STATUS.cancelled,
  });
  await pod.access.revoke(url, CLEO);
  await pod.repository.addInvitees(cancelled, [guest(TAVI)]);
  expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
  expect(await pod.modes(replies)).toEqual({});
});
it("writes nothing when nobody new is named", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const create = vi.spyOn(pod.storage, "create");
  expect((await pod.repository.addInvitees(event, [guest(CLEO)])).map((g) => g.webId)).toEqual([
    CLEO,
  ]);
  expect(create).not.toHaveBeenCalled();
  await expect(
    pod.repository.addInvitees(event, [{ event: event.url, invitedAt: new Date() }]),
  ).rejects.toThrow("WebID or name");
  expect(create).not.toHaveBeenCalled();
});
it("changes guests only from the organiser's own, current invitation", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  for (const change of [
    (e: typeof event) => pod.repository.addInvitees(e, [guest(TAVI)]),
    (e: typeof event) => pod.repository.removeInvitee(e, CLEO),
    (e: typeof event) => pod.repository.remove(e),
  ]) {
    await expect(change({ ...event, organizer: CLEO })).rejects.toThrow("Only the organiser");
    await expect(change({ ...event, etag: null })).rejects.toThrow("version is required");
    await expect(change({ ...event, etag: '"stale"' })).rejects.toMatchObject({
      code: "precondition-failed",
    });
    await expect(
      change({ ...event, url: "https://other.example/events/e/index.ttl" }),
    ).rejects.toThrow();
  }
  await expect(pod.repository.removeInvitee(event, OWNER)).rejects.toThrow("can't be removed");
  expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"] });
});
it.each([
  "wac",
  "acp",
] as const)("withdraws only the new guests when inviting them fails on %s", async (model) => {
  const pod = await open(model);
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const failing = refuse(pod.storage, `${url}${pod.suffix}`);
  const failed = pod.repository.addInvitees(event, [guest(TAVI), guest(MARLOWE)]);
  await expect(failed).rejects.toBeInstanceOf(InviteesError);
  await expect(failed).rejects.toMatchObject({ operation: "add", accessWithdrawn: true });
  failing.on = false;
  expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"] });
  expect(await pod.modes(replies)).toEqual({ [CLEO]: ["append"] });
  expect(await pod.list()).toEqual([CLEO]);
});
it("keeps the new guests listed when it can't confirm that they have no access", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [], "supper");
  // The reply grant lands, then every later change to it is refused.
  const failing = refuse(pod.storage, `${replies}.acl`, 2);
  const first = refuse(pod.storage, `${url}.acl`);
  await expect(pod.repository.addInvitees(event, [guest(TAVI)])).rejects.toMatchObject({
    operation: "add",
    accessWithdrawn: false,
  });
  failing.on = first.on = false;
  // Removing them later still finds and withdraws the leftover access.
  expect(await pod.modes(replies)).toEqual({ [TAVI]: ["append"] });
  expect(await pod.repository.removeInvitee(event, TAVI)).toEqual([]);
  expect(await pod.modes(replies)).toEqual({});
});
it("lets an overlapping stop of sharing win over inviting", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [], "supper");
  const writeRdf = pod.storage.writeRdf.bind(pod.storage);
  let done = false;
  pod.storage.writeRdf = async (at, ...rest) => {
    const result = await writeRdf(at, ...rest);
    if (at === `${url}.acl` && !done) {
      done = true;
      await pod.storage.write(
        url,
        await entities.Event.serialize(url, named({ publication: "draft" })),
        { contentType: "text/turtle", ifMatch: event.etag as string },
      );
    }
    return result;
  };
  await expect(pod.repository.addInvitees(event, [guest(TAVI)])).rejects.toMatchObject({
    accessWithdrawn: true,
  });
  expect(done).toBe(true);
  expect(await pod.modes(url)).toEqual({});
});
it("reports a guest record that could not be saved, for a draft too", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named({ publication: "draft" }), [], "supper");
  const create = pod.storage.create.bind(pod.storage);
  let files = 0;
  pod.storage.create = async (parent, body, options) => {
    if (parent.endsWith("invitees/") && ++files === 2) throw new Error("offline");
    return create(parent, body, options);
  };
  pod.storage.delete = vi.fn().mockRejectedValue(new Error("offline"));
  await expect(
    pod.repository.addInvitees(draft, [
      guest(TAVI),
      { displayName: "Marlowe", event: draft.url, invitedAt: new Date() },
    ]),
  ).rejects.toMatchObject({ accessWithdrawn: true });
});
it("keeps a guest on the list while their access can't be confirmed gone", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO), guest(TAVI)], "supper");
  const failing = refuse(pod.storage, `${url}.acl`);
  await expect(pod.repository.removeInvitee(event, CLEO)).rejects.toMatchObject({
    operation: "remove",
    accessWithdrawn: false,
  });
  failing.on = false;
  expect(await pod.list()).toEqual([CLEO, TAVI]);
  const remove = pod.storage.delete.bind(pod.storage);
  pod.storage.delete = vi.fn().mockRejectedValue(new Error("offline"));
  await expect(pod.repository.removeInvitee(event, CLEO)).rejects.toMatchObject({
    operation: "remove",
    accessWithdrawn: true,
  });
  expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
  pod.storage.delete = remove;
  expect((await pod.repository.removeInvitee(event, CLEO)).map((g) => g.webId)).toEqual([TAVI]);
});
it("withdraws again after the record goes, undoing a reshare that read the old list", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const remove = pod.storage.delete.bind(pod.storage);
  pod.storage.delete = async (at, ...rest) => {
    await pod.access.share(url, { agent: CLEO, modes: ["read"] }, {});
    return remove(at, ...rest);
  };
  await pod.repository.removeInvitee(event, CLEO);
  expect(await pod.modes(url)).toEqual({});

  await pod.repository.addInvitees(event, [guest(TAVI)]);
  let blocked: ReturnType<typeof refuse> | undefined;
  pod.storage.delete = async (at, ...rest) => {
    await pod.access.share(url, { agent: TAVI, modes: ["read"] }, {});
    blocked = refuse(pod.storage, `${url}.acl`);
    return remove(at, ...rest);
  };
  await expect(pod.repository.removeInvitee(event, TAVI)).rejects.toMatchObject({
    accessWithdrawn: false,
  });
  expect(blocked).toBeDefined();
});
it("never takes another agent's access away with a guest's on ACP", async () => {
  const pod = await open("acp");
  const event = await pod.repository.create(named(), [guest(CLEO), guest(TAVI)], "supper");
  const { revokeGuests } = await import("../src/access.js");
  const grants = pod.access.grants;
  // The invitation can't be read the first time; the other document is still cleaned.
  const readRdf = pod.storage.readRdf.bind(pod.storage);
  let fail = true;
  pod.storage.readRdf = async (at, ...rest) => {
    if (fail && at === `${url}.acr`) {
      fail = false;
      throw new Error("offline");
    }
    return readRdf(at, ...rest);
  };
  await expect(revokeGuests(pod.storage, event.url, OWNER, [CLEO, OWNER], "css")).rejects.toThrow(
    "access was withdrawn",
  );
  expect(await pod.modes(replies)).toEqual({ [TAVI]: ["append"] });
  await revokeGuests(pod.storage, event.url, OWNER, [CLEO], "css");
  expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
  expect((await grants(url)).some((g) => g.agent === OWNER)).toBe(true);
});

it("deletes a draft with its replies, guest list and Type Index entry", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  await appendRsvp(pod.fetch, event, {
    agent: CLEO,
    event: entities.Event.subject(url),
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  });
  await expect(pod.repository.remove(event)).rejects.toThrow("Cancel this event");
  const draft = await pod.repository.unshare(event);
  await pod.repository.remove(draft);
  expect(await pod.repository.list()).toEqual([]);
  for (const gone of [url, replies, `${ROOT}events/supper/invitees/`])
    await expect(pod.storage.head(gone)).rejects.toMatchObject({ code: "not-found" });
  expect(pod.unregister).toHaveBeenCalledWith(
    entities.Event.typeIri,
    { instance: url },
    { index: "private" },
  );
});
it.each([
  "wac",
  "acp",
] as const)("unshares a cancelled invitation before deleting it on %s", async (model) => {
  const pod = await open(model);
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const cancelled = await pod.repository.update(event, {
    ...event,
    eventStatus: EVENT_STATUS.cancelled,
  });
  const failing = refuse(pod.storage, `${url}${pod.suffix}`);
  await expect(pod.repository.remove(cancelled)).rejects.toBeInstanceOf(UnshareError);
  expect(await pod.repository.list()).toHaveLength(1);
  failing.on = false;
  await pod.repository.remove(cancelled);
  expect(await pod.repository.list()).toEqual([]);
});
it("does not delete what has no version, and copes with a folder that can't be listed", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named({ publication: "draft" }), [], "supper");
  const head = pod.storage.head;
  pod.storage.head = async (at, ...rest) => {
    const result = await head(at, ...rest);
    return at === replies ? { ...result, etag: null } : result;
  };
  await expect(pod.repository.remove(draft)).rejects.toThrow("version is required");
  pod.storage.head = head;
  vi.mocked(readContainerMembers).mockResolvedValueOnce(null);
  await pod.repository.remove(draft);
  expect(await pod.repository.list()).toEqual([]);
});
it("refuses to delete a folder that holds other files, and finishes one that stopped half way", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named({ publication: "draft" }), [], "supper");
  const folder = `${ROOT}events/supper/`;
  await pod.storage.create(folder, "Keep", { name: "notes.txt", contentType: "text/plain" });
  await expect(pod.repository.remove(draft)).rejects.toThrow("holds other files");
  const { etag } = await pod.storage.head(`${folder}notes.txt`);
  await pod.storage.delete(`${folder}notes.txt`, { ifMatch: etag as string });

  const remove = pod.storage.delete.bind(pod.storage);
  pod.storage.delete = async (at, ...rest) => {
    if (at.endsWith("invitees/") || at === folder) throw new Error("offline");
    return remove(at, ...rest);
  };
  await expect(pod.repository.remove(draft)).rejects.toThrow("offline");
  expect(await pod.repository.list()).toHaveLength(1);
  pod.unregister.mockRejectedValueOnce(new Error("no index"));
  pod.storage.delete = async (at, ...rest) => {
    if (at === folder) throw new Error("offline");
    return remove(at, ...rest);
  };
  await pod.repository.remove(draft);
  expect(await pod.repository.list()).toEqual([]);
});
