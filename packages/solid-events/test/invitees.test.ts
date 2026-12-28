// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Changing who is invited, and deleting, on the memory pod through the real pod-access code.

import { readContainerMembers } from "@jeswr/ldp-container";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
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
import { eventData, OWNER, open, ROOT, refuse } from "./harness.js";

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
it("gives no access while the invitation is a draft, and publishing then covers the new list", async () => {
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
  // The invitation's access can't be read; the other document is still cleaned.
  const readRdf = pod.storage.readRdf.bind(pod.storage);
  let fail = true;
  pod.storage.readRdf = async (at, ...rest) => {
    if (fail && at === `${url}.acr`) throw new Error("offline");
    return readRdf(at, ...rest);
  };
  await expect(revokeGuests(pod.storage, event.url, OWNER, [CLEO, OWNER], "css")).rejects.toThrow(
    "offline",
  );
  fail = false;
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

// Another tab changing the guest list while this one shares: access must end up on exactly the
// people the stored list names. Publishing and sharing again used to grant from the list they had
// read at the start, and a removal judged from a draft never withdrew anything.
/** Run `other` once, after this tab has read the guest list and before it grants anything. */
function between(storage: StorageClient, other: () => Promise<unknown>) {
  const head = storage.head.bind(storage);
  const state = { ran: false };
  storage.head = async (at, ...rest) => {
    if (at === replies && !state.ran) {
      state.ran = true;
      await other();
    }
    return head(at, ...rest);
  };
  return state;
}
const ownerModes = async (pod: Awaited<ReturnType<typeof open>>, target: string) =>
  (await pod.access.grants(target)).filter((g) => g.agent === OWNER).flatMap((g) => g.modes);

for (const model of ["wac", "acp"] as const) {
  it(`checks reviewed guests just before editing an already shared invitation on ${model}`, async () => {
    const pod = await open(model);
    const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
    const editor = createEventsRepository({
      owner: OWNER,
      storageRoot: ROOT,
      fetch: pod.fetch,
      ...(model === "acp" && { acpDialect: "css" }),
      checkInvitees: (at, guests) => {
        expect(at).toBe(url);
        if (guests.some((person) => person.webId !== CLEO)) throw new Error("Unreviewed guest");
      },
    });
    const other = between(pod.storage, () => pod.repository.addInvitees(event, [guest(TAVI)]));
    const result = await editor
      .update(event, { ...event, description: "For Cleo" })
      .catch((e) => e);
    expect(other.ran).toBe(true);
    expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"], [TAVI]: ["read"] });
    expect(await pod.repository.read(url)).toEqual(event);
    expect(result).toEqual(new Error("Unreviewed guest"));
  });

  it(`can stop a publication on ${model} when the reviewed list changes during sharing`, async () => {
    const pod = await open(model, {
      checkInvitees: (at, guests) => {
        expect(at).toBe(url);
        if (guests.some((person) => person.webId !== CLEO)) throw new Error("Unreviewed guest");
      },
    });
    const draft = await pod.repository.create(
      named({ publication: "draft" }),
      [guest(CLEO)],
      "supper",
    );
    const other = between(pod.storage, () => pod.repository.addInvitees(draft, [guest(TAVI)]));
    await expect(
      pod.repository.update(draft, { ...draft, publication: "published" }),
    ).rejects.toMatchObject({ sharingWithdrawn: true, draftRestored: true });
    expect(other.ran).toBe(true);
    expect((await pod.repository.read(url)).publication).toBe("draft");
    expect(await pod.modes(url)).toEqual({});
    expect(await pod.modes(replies)).toEqual({});
  });

  it(`can recognise just this editor's additions to a draft on ${model}`, async () => {
    const check = vi.fn();
    const pod = await open(model, { checkInvitees: check });
    const draft = await pod.repository.create(
      named({ publication: "draft" }),
      [guest(CLEO)],
      "supper",
    );
    await pod.repository.addInvitees(draft, [guest(CLEO), guest(TAVI)]);
    await pod.repository.invitees(draft);
    expect(check).toHaveBeenLastCalledWith(
      url,
      expect.arrayContaining([
        expect.objectContaining({ webId: CLEO, addedToDraft: false }),
        expect.objectContaining({ webId: TAVI, addedToDraft: true }),
      ]),
    );
    check.mockImplementationOnce(() => {
      throw new Error("Changed guest list");
    });
    await expect(pod.repository.removeInvitee(draft, CLEO)).rejects.toThrow("Changed guest list");
    expect(await pod.list()).toEqual([CLEO, TAVI]);
  });

  it(`gives nobody access who was removed elsewhere while the draft was published on ${model}`, async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(
      named({ publication: "draft", guestListVisible: true }),
      [guest(CLEO), guest(TAVI)],
      "supper",
    );
    const other = between(pod.storage, () => pod.repository.removeInvitee(draft, CLEO));
    await pod.repository.update(draft, { ...draft, publication: "published" });
    expect(other.ran).toBe(true);
    expect(await pod.list()).toEqual([TAVI]);
    expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
    expect(await pod.modes(replies)).toEqual({ [TAVI]: ["append", "read"] });
    expect(await ownerModes(pod, url)).toContain("control");
  });
  it(`withdraws from a guest removed as a draft that was published before their record went on ${model}`, async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(
      named({ publication: "draft" }),
      [guest(CLEO), guest(TAVI)],
      "supper",
    );
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.delete = async (at, ...rest) => {
      pod.storage.delete = remove;
      await pod.repository.update(draft, { ...draft, publication: "published" });
      expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"], [TAVI]: ["read"] });
      return remove(at, ...rest);
    };
    await pod.repository.removeInvitee(draft, CLEO);
    expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
    expect(await pod.modes(replies)).toEqual({ [TAVI]: ["append"] });
  });
  it(`gives nobody access again who was removed elsewhere while it was shared again on ${model}`, async () => {
    const pod = await open(model);
    const event = await pod.repository.create(named(), [guest(CLEO), guest(TAVI)], "supper");
    const other = between(pod.storage, () => pod.repository.removeInvitee(event, CLEO));
    // ACP can't tell existing Append from inherited Append after a revocation, so it refuses.
    if (model === "acp") await expect(pod.repository.reshare(event)).rejects.toThrow();
    else await pod.repository.reshare(event);
    expect(other.ran).toBe(true);
    expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
    expect(await pod.modes(replies)).toEqual({ [TAVI]: ["append"] });
  });
  it(`gives access to a guest added elsewhere while the draft was published on ${model}`, async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(
      named({ publication: "draft" }),
      [guest(CLEO)],
      "supper",
    );
    const other = between(pod.storage, () =>
      pod.repository.addInvitees(draft, [
        guest(TAVI),
        { displayName: "Marlowe", event: draft.url, invitedAt: new Date() },
      ]),
    );
    await pod.repository.update(draft, { ...draft, publication: "published" });
    expect(other.ran).toBe(true);
    expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"], [TAVI]: ["read"] });
    expect(await pod.modes(replies)).toEqual({ [CLEO]: ["append"], [TAVI]: ["append"] });
  });
  it(`gives access to a guest added to a draft that was published before they were listed on ${model}`, async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(
      named({ publication: "draft" }),
      [guest(CLEO)],
      "supper",
    );
    const create = pod.storage.create.bind(pod.storage);
    pod.storage.create = async (...args) => {
      pod.storage.create = create;
      await pod.repository.update(draft, { ...draft, publication: "published" });
      return create(...args);
    };
    await pod.repository.addInvitees(draft, [guest(TAVI)]);
    expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"], [TAVI]: ["read"] });
    expect(await pod.modes(replies)).toEqual({ [CLEO]: ["append"], [TAVI]: ["append"] });
  });
  it(`stops sharing with people who aren't on the guest list on ${model}, keeping the organiser`, async () => {
    const pod = await open(model);
    const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
    await pod.access.share(url, { agent: MARLOWE, modes: ["read"] }, {});
    await pod.access.share(replies, { agent: MARLOWE, modes: ["append"] }, {});
    await pod.access.share(url, { agent: { public: true }, modes: ["read"] }, {});
    await pod.access.share(url, { agent: { authenticated: true }, modes: ["read"] }, {});
    if (model === "wac")
      await pod.access.share(
        replies,
        { agent: { group: `${ROOT}groups/friends#it` }, modes: ["append"] },
        {},
      );
    const draft = await pod.repository.unshare(event);
    expect(draft.publication).toBe("draft");
    for (const target of [url, replies]) {
      expect(await pod.modes(target)).toEqual({});
      expect(await ownerModes(pod, target)).toEqual(
        expect.arrayContaining(["read", "write", "control"]),
      );
    }
    expect(await pod.list()).toEqual([CLEO]);
  });
}
it("takes back access from people invited here who were removed elsewhere meanwhile", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const share = pod.storage.writeRdf.bind(pod.storage);
  let ran = false;
  pod.storage.writeRdf = async (at, ...rest) => {
    const result = await share(at, ...rest);
    if (at === `${replies}.acl` && !ran) {
      ran = true;
      await pod.repository.removeInvitee(event, TAVI);
    }
    return result;
  };
  const left = await pod.repository.addInvitees(event, [guest(TAVI), guest(MARLOWE)]);
  expect(left.map((g) => g.webId).sort()).toEqual([CLEO, MARLOWE]);
  expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"], [MARLOWE]: ["read"] });
  expect(await pod.modes(replies)).toEqual({ [CLEO]: ["append"], [MARLOWE]: ["append"] });
});
it("leaves nobody with access when adding to a draft fails while it is being published", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named({ publication: "draft" }), [], "supper");
  const create = pod.storage.create.bind(pod.storage);
  let files = 0;
  pod.storage.create = async (parent, ...rest) => {
    if (!parent.endsWith("invitees/")) return create(parent, ...rest);
    if (++files === 1) return create(parent, ...rest);
    // Tavi is on the list, so this publication lets him in; then Marlowe's record fails.
    await pod.repository.update(draft, { ...draft, publication: "published" });
    expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
    throw new Error("offline");
  };
  await expect(
    pod.repository.addInvitees(draft, [guest(TAVI), guest(MARLOWE)]),
  ).rejects.toMatchObject({ operation: "add", accessWithdrawn: true });
  expect(await pod.list()).toEqual([]);
  expect(await pod.modes(url)).toEqual({});
  expect(await pod.modes(replies)).toEqual({});
});
it("says so when the second withdrawal after a failed invitation can't be confirmed", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const failing = refuse(pod.storage, `${url}.acl`);
  const remove = pod.storage.delete.bind(pod.storage);
  pod.storage.delete = async (at, ...rest) => {
    failing.on = false;
    await pod.access.share(url, { agent: TAVI, modes: ["read"] }, {});
    failing.on = true;
    return remove(at, ...rest);
  };
  await expect(pod.repository.addInvitees(event, [guest(TAVI)])).rejects.toMatchObject({
    operation: "add",
    accessWithdrawn: false,
  });
});
it("publishes to nobody when it can't read the guest list again afterwards", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(
    named({ publication: "draft" }),
    [guest(CLEO)],
    "supper",
  );
  const listing = vi.mocked(readContainerMembers);
  const list = listing.getMockImplementation() as typeof readContainerMembers;
  let reads = 0;
  listing.mockImplementation(async (fetch, at, options) => {
    if (at.endsWith("invitees/") && ++reads > 1) throw new Error("offline");
    return list(fetch, at, options);
  });
  await expect(
    pod.repository.update(draft, { ...draft, publication: "published" }),
  ).rejects.toMatchObject({ sharingWithdrawn: true, draftRestored: true });
  expect(await pod.modes(url)).toEqual({});
  expect(await pod.modes(replies)).toEqual({});
});
it("keeps public access when a link invitation's guest list changes while it is published", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(
    { ...eventData(), publication: "draft" },
    [guest(CLEO)],
    "supper",
  );
  between(pod.storage, () => pod.repository.removeInvitee(draft, CLEO));
  await pod.repository.update(draft, { ...draft, publication: "published" });
  expect(await pod.modes(url)).toEqual({ public: ["read"] });
  expect(await pod.modes(replies)).toEqual({ public: ["append"] });
});

it("also checks a reviewed list for a link invitation before finishing publication", async () => {
  const check = vi.fn();
  const pod = await open("wac", { checkInvitees: check });
  const draft = await pod.repository.create({ ...eventData(), publication: "draft" }, [], "supper");
  const published = await pod.repository.update(draft, { ...draft, publication: "published" });
  expect(check).toHaveBeenCalledTimes(2);
  await pod.repository.addInvitees(published, [guest(TAVI)]);
  await pod.repository.invitees(published);
  expect(check).toHaveBeenLastCalledWith(url, [
    expect.objectContaining({ webId: TAVI, addedToDraft: false }),
  ]);
});
it("takes a guest out of a rule they share with the organiser without touching the organiser", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const { etag } = await pod.storage.head(`${url}.acl`);
  await pod.storage.write(
    `${url}.acl`,
    `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:accessTo <${url}>; acl:agent <${OWNER}>, <${CLEO}>, <${url}.acl#owner>;
  acl:mode acl:Read, acl:Write, acl:Control.`,
    { contentType: "text/turtle", ifMatch: etag as string },
  );
  // An agent named like the rule itself can't be used to delete the organiser's rule.
  await expect(pod.repository.unshare(event)).rejects.toBeInstanceOf(UnshareError);
  expect(await ownerModes(pod, url)).toEqual(["read", "write", "control"]);
  expect(await pod.modes(url)).not.toHaveProperty([CLEO]);
});
it("says a guest is off the list when only the second withdrawal failed", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const remove = pod.storage.delete.bind(pod.storage);
  pod.storage.delete = async (at, ...rest) => {
    pod.storage.delete = remove;
    await pod.access.share(url, { agent: CLEO, modes: ["read"] }, {});
    refuse(pod.storage, `${url}.acl`);
    return remove(at, ...rest);
  };
  const failure = await pod.repository.removeInvitee(event, CLEO).catch((error: unknown) => error);
  expect(failure).toMatchObject({ operation: "remove", accessWithdrawn: false, listed: false });
  expect((failure as Error).message).toContain("off the guest list");
  expect((failure as Error).message).not.toContain("still on");
  expect(await pod.list()).toEqual([]);
});
it("touches no access when nobody could be added to a draft", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named({ publication: "draft" }), [], "supper");
  pod.storage.create = vi.fn().mockRejectedValue(new Error("offline"));
  const grants = vi.spyOn(pod.storage, "readRdf");
  await expect(pod.repository.addInvitees(draft, [guest(TAVI)])).rejects.toMatchObject({
    operation: "add",
    accessWithdrawn: true,
  });
  expect(grants.mock.calls.filter(([at]) => at === `${url}.acl`)).toEqual([]);
});

// Access left behind by a publication that failed part way. The event was a draft again, and
// removing someone "withdrew nothing because it is a draft", so they could go on reading it.
for (const model of ["wac", "acp"] as const) {
  /** Publish a draft whose access can't be written after the first guest was let in. */
  async function halfPublished() {
    const pod = await open(model);
    const draft = await pod.repository.create(
      named({ publication: "draft", guestListVisible: true }),
      [guest(CLEO), guest(TAVI)],
      "supper",
    );
    const failing = refuse(pod.storage, `${url}${pod.suffix}`, 2);
    const failure = await pod.repository
      .update(draft, { ...draft, publication: "published" })
      .catch((error: unknown) => error);
    failing.on = false;
    expect(failure).toMatchObject({ sharingWithdrawn: false, draftRestored: true });
    const [event] = await pod.repository.list();
    if (!event) throw new Error("The draft is gone");
    expect(event.publication).toBe("draft");
    expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"] });
    expect(await pod.repository.isShared(event)).toBe(true);
    return { ...pod, event };
  }
  const nobody = async (pod: Awaited<ReturnType<typeof open>>) => {
    for (const target of [url, replies]) {
      expect(await pod.modes(target)).toEqual({});
      expect(await ownerModes(pod, target)).toEqual(
        expect.arrayContaining(["read", "write", "control"]),
      );
    }
  };
  it(`withdraws a guest's access when they are removed from a half-published draft on ${model}`, async () => {
    const pod = await halfPublished();
    await pod.repository.removeInvitee(pod.event, CLEO);
    await nobody(pod);
    expect(await pod.list()).toEqual([TAVI]);
    const again = await pod.repository.update(pod.event, {
      ...pod.event,
      publication: "published",
    });
    expect(again.publication).toBe("published");
    expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
    expect(await pod.modes(replies)).toEqual({ [TAVI]: ["append", "read"] });
  });
  it(`stops sharing a half-published draft when asked, and when it is edited, on ${model}`, async () => {
    const pod = await halfPublished();
    expect(await pod.repository.unshare(pod.event)).toEqual(pod.event);
    await nobody(pod);
    expect(await pod.repository.isShared(pod.event)).toBe(false);
    await pod.access.share(url, { agent: MARLOWE, modes: ["read"] }, {});
    await pod.repository.update(pod.event, { ...pod.event, name: "Dinner" });
    await nobody(pod);
  });
  it(`saves nothing to a draft it can't close to others on ${model}, and says so`, async () => {
    const pod = await halfPublished();
    const failing = refuse(pod.storage, `${url}${pod.suffix}`);
    for (const change of [
      () => pod.repository.update(pod.event, { ...pod.event, publication: "published" }),
      () => pod.repository.unshare(pod.event),
    ])
      await expect(change()).rejects.toMatchObject({
        name: "UnshareError",
        sharingWithdrawn: false,
        drafted: true,
        message: expect.stringContaining("may still be able to open it"),
      });
    failing.on = false;
    expect((await pod.repository.list())[0]).toEqual(pod.event);
  });
  it(`withdraws a guest whom another tab let in while publishing failed on ${model}`, async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(
      named({ publication: "draft" }),
      [guest(CLEO)],
      "supper",
    );
    const write = pod.storage.write.bind(pod.storage);
    let added = false;
    pod.storage.write = async (at, body, ...rest) => {
      // The publication failed and Cleo's access is gone; the draft is about to be restored.
      if (at === url && String(body).includes('"draft"') && !added) {
        added = true;
        const [published] = await pod.repository.list();
        await pod.repository.addInvitees(published as never, [guest(TAVI)]);
        expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"] });
      }
      return write(at, body, ...rest);
    };
    const failing = refuse(pod.storage, `${url}${pod.suffix}`);
    const writeRdf = pod.storage.writeRdf.bind(pod.storage);
    pod.storage.writeRdf = async (...args) => {
      try {
        return await writeRdf(...args);
      } finally {
        if (failing.seen) failing.on = false;
      }
    };
    await expect(
      pod.repository.update(draft, { ...draft, publication: "published" }),
    ).rejects.toMatchObject({ sharingWithdrawn: true, draftRestored: true });
    expect(added).toBe(true);
    await nobody(pod);
  });
}
it("withdraws from someone off the list when a published invitation is shared again", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  await pod.access.share(url, { agent: MARLOWE, modes: ["read"] }, {});
  const failing = refuse(pod.storage, `${url}.acl`);
  await expect(pod.repository.reshare(event)).rejects.toMatchObject({
    name: "PublicationError",
    operation: "reshare",
    sharingWithdrawn: false,
  });
  failing.on = false;
  await pod.repository.reshare(event);
  expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"] });
});
it("tries a withdrawal again when another tab changed the access document meanwhile", async () => {
  const pod = await open("wac");
  const event = await pod.repository.create(named(), [guest(CLEO), guest(TAVI)], "supper");
  const write = pod.storage.write.bind(pod.storage);
  let ran = false;
  pod.storage.write = async (at, ...rest) => {
    if (at === `${url}.acl` && !ran) {
      ran = true;
      await pod.access.share(url, { agent: MARLOWE, modes: ["read"] }, {});
    }
    return write(at, ...rest);
  };
  await pod.repository.removeInvitee(event, CLEO);
  expect(ran).toBe(true);
  expect(await pod.modes(url)).toEqual({ [TAVI]: ["read"], [MARLOWE]: ["read"] });
});
it("leaves a draft alone that another tab published or changed meanwhile", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named({ publication: "draft" }), [], "supper");
  await pod.access.share(url, { agent: CLEO, modes: ["read"] }, {});
  const rename = async () => {
    const { etag } = await pod.storage.head(url);
    await pod.storage.write(
      url,
      await entities.Event.serialize(url, { ...draft, name: "Dinner" }),
      { contentType: "text/turtle", ifMatch: etag as string },
    );
  };
  // After its access was read, and before any is taken away.
  const readRdf = pod.storage.readRdf.bind(pod.storage);
  let ran = false;
  pod.storage.readRdf = async (at, ...rest) => {
    const result = await readRdf(at, ...rest);
    if (at === `${url}.acl` && !ran) {
      ran = true;
      await rename();
    }
    return result;
  };
  await expect(pod.repository.unshare(draft)).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"] });
  // While it is being taken away.
  ran = true;
  const [current] = await pod.repository.list();
  const writeRdf = pod.storage.writeRdf.bind(pod.storage);
  pod.storage.writeRdf = async (...args) => {
    const result = await writeRdf(...args);
    await rename();
    return result;
  };
  await expect(pod.repository.unshare(current as never)).rejects.toMatchObject({
    code: "precondition-failed",
  });
});

// The guest records used to be written after the event, so an Undo that failed part way brought
// back an event without some of its guests, and nothing said so.
it("shows no event until its whole guest list is saved, and starts over when repeated", async () => {
  const pod = await open("wac");
  const data = named({ publication: "draft" });
  const create = pod.storage.create.bind(pod.storage);
  let files = 0;
  pod.storage.create = async (parent, ...rest) => {
    if (parent.endsWith("invitees/") && ++files === 2) throw new Error("offline");
    return create(parent, ...rest);
  };
  await expect(pod.repository.create(data, [guest(CLEO), guest(TAVI)], "supper")).rejects.toThrow(
    "offline",
  );
  expect(await pod.repository.list()).toEqual([]);
  const event = await pod.repository.create(data, [guest(CLEO), guest(TAVI)], "supper");
  expect(event.url).toBe(url);
  expect((await pod.list()).sort()).toEqual([CLEO, TAVI]);
  // The answer to the last write was lost: asking again finds it done, and changes nothing.
  expect(await pod.repository.create(data, [], "supper")).toEqual(event);
  await expect(
    pod.repository.create({ ...data, created: new Date() }, [], "supper"),
  ).rejects.toThrow("already an event");
  expect((await pod.list()).sort()).toEqual([CLEO, TAVI]);
});
it("says which invitations it couldn't read", async () => {
  const pod = await open("wac");
  await pod.repository.create(named(), [], "supper");
  const other = await pod.repository.create(named(), [], "other");
  const read = pod.storage.read.bind(pod.storage);
  pod.storage.read = async (at, ...rest) => {
    if (at === url) throw new StorageError("network", { url: at, method: "GET", status: 503 });
    return read(at, ...rest);
  };
  const unread: string[] = [];
  expect((await pod.repository.list((folder) => unread.push(folder))).map((e) => e.url)).toEqual([
    other.url,
  ]);
  expect(unread).toEqual([new URL(".", url).href]);
});

it("shows no event when its guests can't be moved to the address the server chose for it", async () => {
  const pod = await open("wac");
  const create = pod.storage.create.bind(pod.storage);
  pod.storage.create = async (parent, body, options) => {
    if (options?.name !== "index.ttl") {
      const made = await create(parent, body, options);
      return { ...made, etag: null };
    }
    return create(parent, body, { ...options, name: "assigned.ttl" });
  };
  const write = pod.storage.write.bind(pod.storage);
  let guests = 0;
  pod.storage.write = async (at, ...rest) => {
    if (at.includes("/invitees/guest-") && !at.endsWith(".acl") && ++guests === 2)
      throw new Error("offline");
    return write(at, ...rest);
  };
  const remove = vi.spyOn(pod.storage, "delete");
  const save = () =>
    pod.repository.create(named({ publication: "draft" }), [guest(CLEO), guest(TAVI)], "supper");
  await expect(save()).rejects.toThrow("offline");
  expect(await pod.repository.list()).toEqual([]);
  expect((await save()).url).toBe(`${ROOT}events/supper/assigned.ttl`);
  expect((await pod.list()).sort()).toEqual([CLEO, TAVI]);
  // Not even tidying up can hide what went wrong.
  guests = 0;
  remove.mockRejectedValue(new Error("still offline"));
  await expect(
    pod.repository.create(named({ publication: "draft" }), [guest(CLEO), guest(TAVI)], "lunch"),
  ).rejects.toThrow(/^offline$/);
});

// Access that was given outside Events, and that the check before a withdrawal refuses to edit.
it("stops sharing an ACP invitation that somebody else could change", async () => {
  const pod = await open("acp");
  const event = await pod.repository.create(named(), [guest(CLEO)], "supper");
  await pod.access.share(url, { agent: TAVI, modes: ["read", "write"] }, {});
  const draft = await pod.repository.unshare(event);
  expect(draft.publication).toBe("draft");
  expect(await pod.modes(url)).toEqual({});
  expect(await pod.modes(replies)).toEqual({});
});
