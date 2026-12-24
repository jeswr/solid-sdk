// AUTHORED-BY Claude Opus 5.6
// Trying again after the connection was lost: on the memory pod, through the real pod-access code.
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { beforeEach, expect, it, vi } from "vitest";
import {
  AddressTakenError,
  EVENT_STATUS,
  type EventData,
  entities,
  type Invitation,
  PublicationError,
  sameEvent,
  UnshareError,
} from "../src/index.js";
import { eventData, open, ROOT, refuse } from "./harness.js";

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
  publication: "draft",
  ...patch,
});
const folder = `${ROOT}events/supper/`;
const url = `${folder}index.ttl`;
const replies = `${folder}rsvps/`;
type Pod = Awaited<ReturnType<typeof open>>;

const lost = (at: string) => new StorageError("network", { url: at, method: "PUT" });
/** Lose the connection for good at the nth change: the pod makes it, and its answer is lost. */
function drop(storage: StorageClient, nth: number) {
  const state = { on: true, hit: false };
  let seen = 0;
  const gone = () => state.on && state.hit;
  for (const name of ["create", "write", "delete"] as const) {
    const real = storage[name].bind(storage) as (...args: unknown[]) => Promise<unknown>;
    (storage as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      if (gone()) throw lost(String(args[0]));
      if (!state.on || state.hit || ++seen !== nth) return real(...args);
      state.hit = true;
      await real(...args);
      throw lost(String(args[0]));
    };
  }
  for (const name of ["read", "head"] as const) {
    const real = storage[name].bind(storage) as (...args: unknown[]) => Promise<unknown>;
    (storage as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      if (gone()) throw lost(String(args[0]));
      return real(...args);
    };
  }
  return state;
}
/** Lose the answer to the first change that `match` picks, once the pod has made it. */
function loseAnswer(
  storage: StorageClient,
  name: "create" | "write" | "delete",
  match: (...args: unknown[]) => boolean,
) {
  const real = storage[name].bind(storage) as (...args: unknown[]) => Promise<unknown>;
  const state = { hit: false };
  (storage as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
    const result = await real(...args);
    if (state.hit || !match(...args)) return result;
    state.hit = true;
    throw lost(String(args[0]));
  };
  return state;
}
const isIndex = (_parent: unknown, _body: unknown, options: unknown) =>
  (options as { name?: string }).name === "index.ttl";
const only = async (pod: Pod): Promise<Invitation> => {
  const events = await pod.repository.list();
  expect(events).toHaveLength(1);
  return events[0] as Invitation;
};
/** The event says this, to these guests, whose access is what it should be, and it still works. */
async function expectUsable(pod: Pod, wanted: Partial<EventData>, guests: string[]) {
  const stored = await only(pod);
  expect(stored).toMatchObject(wanted);
  expect((await pod.list()).sort()).toEqual([...guests].sort());
  const readers = stored.publication === "published" ? [...guests].sort() : [];
  expect(Object.keys(await pod.modes(url)).sort()).toEqual(readers);
  expect(Object.keys(await pod.modes(replies)).sort()).toEqual(readers);
  expect(await pod.repository.isShared(stored)).toBe(readers.length > 0);
  const edited = await pod.repository.update(stored, { ...stored, name: "Edited" });
  const shared = await pod.repository.update(edited, { ...edited, publication: "published" });
  expect(Object.keys(await pod.modes(url)).sort()).toEqual([...guests].sort());
  const draft = await pod.repository.unshare(shared);
  await pod.repository.removeInvitee(draft, guests[0] as string);
  await pod.repository.remove(draft);
  expect(await pod.repository.list()).toEqual([]);
}

// The retry used to find the document that an earlier attempt had written, and return it although
// its access rules never were: it could not be edited, published or withdrawn again. On ACP an
// empty document made every retry fail with "This isn't a supported invitation".
for (const model of ["wac", "acp"] as const)
  for (const publication of ["draft", "published"] as const)
    it(`finishes one event wherever the connection was lost while it was saved (${model}, ${publication})`, async () => {
      for (let nth = 1; ; nth++) {
        const pod = await open(model);
        const connection = drop(pod.storage, nth);
        const first = await pod.repository
          .create(named({ publication }), [guest(CLEO), guest(TAVI)], "supper")
          .catch((error: unknown) => error);
        if (!connection.hit) {
          expect(nth).toBeGreaterThan(8);
          break;
        }
        expect(first).toBeInstanceOf(Error);
        connection.on = false;
        // Changed in the form before it was saved again.
        const typed = named({
          publication,
          name: "Dinner",
          guestListVisible: true,
          modified: new Date("2026-11-11T12:01:00Z"),
        });
        const saved = await pod.repository.create(typed, [guest(TAVI), guest(MARLOWE)], "supper");
        expect(saved.url).toBe(url);
        await expectUsable(pod, typed, [TAVI, MARLOWE]);
      }
    }, 60_000);

for (const model of ["wac", "acp"] as const) {
  it(`keeps what is published when only its last answer was lost, on ${model}`, async () => {
    const pod = await open(model);
    const data = named({ publication: "published" });
    const answer = loseAnswer(
      pod.storage,
      "write",
      (at, body) => at === url && String(body).includes("published"),
    );
    await expect(pod.repository.create(data, [guest(CLEO)], "supper")).rejects.toThrow("network");
    expect(answer.hit).toBe(true);
    expect((await only(pod)).publication).toBe("published");
    expect(await pod.modes(url)).toEqual({});
    await pod.repository.create(data, [guest(CLEO)], "supper");
    await expectUsable(pod, data, [CLEO]);
  });
  it(`closes a published event again when it is then saved as a draft, on ${model}`, async () => {
    const pod = await open(model);
    const published = named({ publication: "published" });
    loseAnswer(
      pod.storage,
      "write",
      (at, body) => at === url && String(body).includes("published"),
    );
    await expect(pod.repository.create(published, [guest(CLEO)], "supper")).rejects.toThrow();
    await pod.repository.create(named(), [guest(CLEO)], "supper");
    await expectUsable(pod, named(), [CLEO]);
  });
}
it("carries a change of who can open it into the event an earlier attempt published", async () => {
  const pod = await open("wac");
  loseAnswer(pod.storage, "write", (at, body) => at === url && String(body).includes("published"));
  const data = named({ publication: "published" });
  await expect(pod.repository.create(data, [guest(CLEO)], "supper")).rejects.toThrow();
  const link = { ...data, visibility: "link" as const };
  expect(await pod.repository.create(link, [], "supper")).toMatchObject({ visibility: "link" });
  expect(await pod.modes(url)).toEqual({ public: ["read"] });
  expect(await pod.modes(replies)).toEqual({ public: ["append"] });
  expect(await pod.list()).toEqual([]);
});
it("takes guests without an account off again too, and keeps those invited somewhere else", async () => {
  const pod = await open("wac");
  loseAnswer(pod.storage, "create", isIndex);
  const { webId: _, ...nameless } = guest(CLEO);
  const people = ["Ann", "Ben"].map((displayName) => ({ ...nameless, displayName }));
  await expect(pod.repository.create(named(), people, "supper")).rejects.toThrow();
  pod.register.mockRejectedValueOnce(new Error("no index"));
  await pod.repository.addInvitees(await only(pod), [guest(MARLOWE)]);
  const saved = await pod.repository.create(named(), people.slice(1), "supper");
  expect(saved.registrationWarning).toContain("Type Index");
  const kept = await pod.repository.invitees(saved);
  expect(kept.map((one) => one.webId ?? one.displayName).sort()).toEqual(["Ben", MARLOWE]);
});

it("never overwrites an event that was changed or saved by somebody else at that address", async () => {
  const pod = await open("wac");
  const answer = loseAnswer(pod.storage, "create", isIndex);
  await expect(pod.repository.create(named(), [guest(CLEO)], "supper")).rejects.toThrow();
  expect(answer.hit).toBe(true);
  const { etag } = await pod.storage.head(url);
  await pod.storage.write(
    url,
    await entities.Event.serialize(url, named({ location: "The long barn" })),
    { contentType: "text/turtle", ifMatch: etag as string },
  );
  const again = pod.repository.create(named({ name: "Dinner" }), [], "supper");
  await expect(again).rejects.toBeInstanceOf(AddressTakenError);
  expect(await only(pod)).toMatchObject({ name: "Supper", location: "The long barn" });
  expect(await pod.list()).toEqual([CLEO]);
});
it.each([
  ["another kind of data", "text/turtle", () => `<#a> <https://schema.org/name> "Notes".`],
  ["a file that isn't Turtle", "text/plain", () => "Do not lose this"],
  [
    "a very large document",
    "text/turtle",
    () => Array.from({ length: 10_001 }, (_, i) => `<#a> <urn:p> ${i}.`).join("\n"),
  ],
])("keeps %s that it finds in place of the event", async (_what, contentType, body) => {
  const pod = await open("wac");
  loseAnswer(pod.storage, "create", isIndex);
  await expect(pod.repository.create(named(), [], "supper")).rejects.toThrow();
  const { etag } = await pod.storage.head(url);
  await pod.storage.write(url, body(), { contentType, ifMatch: etag as string });
  await expect(pod.repository.create(named(), [], "supper")).rejects.toBeInstanceOf(
    AddressTakenError,
  );
  expect(await (await pod.storage.read(url)).text()).toBe(body());
});
it.each([
  ["empty", ""],
  ["cut off", "<#it> a <https://schema.org/Ev"],
])("starts over on a document that was left %s, unless it is filled meanwhile", async (_how, body) => {
  const pod = await open("wac");
  loseAnswer(pod.storage, "create", isIndex);
  await expect(pod.repository.create(named(), [guest(CLEO)], "supper")).rejects.toThrow();
  const write = async (text: string) =>
    pod.storage.write(url, text, {
      contentType: "text/turtle",
      ifMatch: (await pod.storage.head(url)).etag as string,
    });
  await write(body);
  const theirs = await entities.Event.serialize(url, named({ name: "Theirs" }));
  const read = pod.storage.read.bind(pod.storage);
  let filled = false;
  pod.storage.read = async (at, ...rest) => {
    const result = await read(at, ...rest);
    if (at === url && !filled) {
      filled = true;
      await write(theirs);
    }
    return result;
  };
  await expect(pod.repository.create(named(), [guest(CLEO)], "supper")).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect((await only(pod)).name).toBe("Theirs");
  // Without a version nothing says that it is still the same document.
  await write(body);
  pod.storage.read = async (at, ...rest) => {
    const result = await read(at, ...rest);
    return at === url ? { ...result, etag: null } : result;
  };
  await expect(pod.repository.create(named(), [guest(CLEO)], "supper")).rejects.toThrow(
    "version is required to start again",
  );
  pod.storage.read = read;
  await pod.repository.create(named(), [guest(CLEO)], "supper");
  await expectUsable(pod, named(), [CLEO]);
});

// Replies and guests go first, so a deletion that failed half way left an event that could not be
// edited, published or deleted, and that Undo brought back without its guests.
for (const model of ["wac", "acp"] as const) {
  it(`puts a draft back with its guests wherever its deletion stopped, on ${model}`, async () => {
    for (let nth = 1; ; nth++) {
      const pod = await open(model);
      const data = named();
      const draft = await pod.repository.create(data, [guest(CLEO), guest(TAVI)], "supper");
      const connection = drop(pod.storage, nth);
      await pod.repository.remove(draft).catch(() => undefined);
      if (!connection.hit) {
        expect(nth).toBeGreaterThan(3);
        break;
      }
      connection.on = false;
      const { url: _url, etag: _etag, ...kept } = draft;
      await pod.repository.create(kept, [guest(CLEO), guest(TAVI)], "supper");
      await expectUsable(pod, data, [CLEO, TAVI]);
    }
  }, 60_000);
  it(`can go on using a draft wherever its deletion stopped, on ${model}`, async () => {
    for (let nth = 1; ; nth++) {
      const pod = await open(model);
      const draft = await pod.repository.create(named(), [guest(CLEO)], "supper");
      const connection = drop(pod.storage, nth);
      await pod.repository.remove(draft).catch(() => undefined);
      connection.on = false;
      const [left] = await pod.repository.list();
      if (!left) break;
      expect(await pod.repository.isShared(left)).toBe(false);
      expect(await pod.repository.unshare(left)).toEqual(left);
      await pod.repository.removeInvitee(left, CLEO);
      await pod.repository.addInvitees(left, [guest(TAVI)]);
      await expectUsable(pod, named(), [TAVI]);
    }
  }, 60_000);
  it(`deletes a cancelled event in the end wherever its deletion stopped, on ${model}`, async () => {
    for (let nth = 1; ; nth++) {
      const pod = await open(model);
      const event = await pod.repository.create(
        named({ publication: "published" }),
        [guest(CLEO)],
        "supper",
      );
      await pod.repository.update(event, { ...event, eventStatus: EVENT_STATUS.cancelled });
      const connection = drop(pod.storage, nth);
      await pod.repository.remove(await only(pod)).catch(() => undefined);
      connection.on = false;
      const [left] = await pod.repository.list();
      if (left) await pod.repository.remove(left);
      expect(await pod.repository.list()).toEqual([]);
      if (!connection.hit) break;
    }
  }, 60_000);
}
it.each([
  "wac",
  "acp",
] as const)("still reads the guest list after the answer to adding someone was lost on %s", async (model) => {
  const pod = await open(model);
  const draft = await pod.repository.create(named(), [guest(CLEO)], "supper");
  loseAnswer(pod.storage, "create", (at) => String(at).endsWith("invitees/"));
  await expect(pod.repository.addInvitees(draft, [guest(TAVI)])).rejects.toThrow("Couldn't invite");
  expect(await pod.list()).toContain(CLEO);
  await pod.repository.addInvitees(draft, [guest(TAVI)]);
  await expectUsable(pod, named(), [CLEO, TAVI]);
});
it("skips a guest record that can't be checked only while it has no rules of its own", async () => {
  const pod = await open("acp");
  const draft = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const lostAt: string[] = [];
  loseAnswer(pod.storage, "create", (at, _body, options) => {
    if (!String(at).endsWith("invitees/")) return false;
    lostAt.push(`${at}${(options as { name: string }).name}`);
    return true;
  });
  await expect(pod.repository.addInvitees(draft, [guest(TAVI)])).rejects.toThrow("Couldn't invite");
  const head = pod.storage.head;
  /** Fails once, while the record's access is being checked. */
  const unreachable = (match: (at: string) => boolean) => {
    let failed = false;
    pod.storage.head = async (at, ...rest) => {
      if (!failed && match(at)) {
        failed = true;
        throw lost(at);
      }
      return head(at, ...rest);
    };
  };
  unreachable((at) => lostAt.includes(at));
  expect(await pod.list()).toEqual([CLEO]);
  unreachable((at) => /invitees\/[^/]+\.ttl$/.test(at) && !lostAt.includes(at));
  await expect(pod.list()).rejects.toThrow("owner-only");
});
it("can't tell who has access to a reply folder without rules, until the next edit adds them", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const { etag } = await pod.storage.head(`${replies}.acl`);
  await pod.storage.delete(`${replies}.acl`, { ifMatch: etag as string });
  await expect(pod.repository.isShared(draft)).rejects.toThrow();
  await expectUsable(
    pod,
    await pod.repository.update(draft, { ...draft, name: "Dinner" }).then(({ name }) => ({ name })),
    [CLEO],
  );
});
it("does not take a reply folder it can't reach for one that is gone", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named(), [guest(CLEO)], "supper");
  const head = pod.storage.head;
  pod.storage.head = async (at, ...rest) => {
    if (at === replies) throw lost(at);
    return head(at, ...rest);
  };
  await expect(pod.repository.isShared(draft)).rejects.toThrow();
  await expect(pod.repository.update(draft, { ...draft, name: "Dinner" })).rejects.toThrow(
    "network",
  );
  pod.storage.head = head;
  // Nor access rules that can't be read for rules that were never made.
  const readRdf = pod.storage.readRdf.bind(pod.storage);
  pod.storage.readRdf = async (at, ...rest) => {
    if (at === `${url}.acl`) throw lost(at);
    return readRdf(at, ...rest);
  };
  await expect(pod.repository.update(draft, { ...draft, name: "Dinner" })).rejects.toThrow(
    "network",
  );
  pod.storage.readRdf = readRdf;
  expect(await only(pod)).toEqual(draft);
});

for (const model of ["wac", "acp"] as const) {
  // Access that the organiser gave to a draft in another app was taken away without a word.
  it(`says so when saving a draft takes away access that somebody had, on ${model}`, async () => {
    const onAccessRemoved = vi.fn();
    const pod = await open(model, { onAccessRemoved });
    const draft = await pod.repository.create(named(), [guest(CLEO)], "supper");
    const edited = await pod.repository.update(draft, { ...draft, name: "Dinner" });
    expect(onAccessRemoved).not.toHaveBeenCalled();
    await pod.access.share(url, { agent: MARLOWE, modes: ["read", "write"] }, {});
    const again = await pod.repository.update(edited, { ...edited, name: "Lunch" });
    expect(await pod.modes(url)).toEqual({});
    expect(onAccessRemoved).toHaveBeenCalledOnce();
    // Guests get it back from publishing; anybody else doesn't.
    await pod.access.share(url, { agent: CLEO, modes: ["read"] }, {});
    const published = await pod.repository.update(again, { ...again, publication: "published" });
    expect(onAccessRemoved).toHaveBeenCalledOnce();
    const closed = await pod.repository.unshare(published);
    await pod.access.share(url, { agent: MARLOWE, modes: ["read"] }, {});
    await pod.repository.update(closed, { ...closed, publication: "published" });
    expect(await pod.modes(url)).toEqual({ [CLEO]: ["read"] });
    expect(onAccessRemoved).toHaveBeenCalledTimes(2);
  });
  // It said that people may still open the draft, and not that the edit was lost.
  it(`says that an edit wasn't saved when others keep access to the draft, on ${model}`, async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(named(), [], "supper");
    await pod.access.share(url, { agent: MARLOWE, modes: ["read"] }, {});
    refuse(pod.storage, `${url}${pod.suffix}`);
    const failure = await pod.repository
      .update(draft, { ...draft, name: "Dinner" })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UnshareError);
    expect(failure).toMatchObject({ drafted: true, unsaved: true });
    expect((failure as Error).message).toContain("weren't saved");
    expect((failure as Error).message).toContain("may still be able to open it");
    expect((await only(pod)).name).toBe("Supper");
    const closing = await pod.repository.unshare(draft).catch((error: unknown) => error);
    expect(closing).toMatchObject({ drafted: true, unsaved: false });
    expect((closing as Error).message).not.toContain("weren't saved");
  });
}
it("counts the public as somebody who gets access back only from a link", async () => {
  const onAccessRemoved = vi.fn();
  const pod = await open("wac", { onAccessRemoved });
  const draft = await pod.repository.create(named({ visibility: "link" }), [], "supper");
  await pod.access.share(url, { agent: { public: true }, modes: ["read"] }, {});
  const event = await pod.repository.update(draft, { ...draft, publication: "published" });
  expect(onAccessRemoved).not.toHaveBeenCalled();
  const closed = await pod.repository.unshare(event);
  await pod.access.share(url, { agent: MARLOWE, modes: ["write"] }, {});
  await pod.repository.update(closed, { ...closed, publication: "published" });
  expect(onAccessRemoved).toHaveBeenCalledOnce();
});
it("reads the stored event, and tells whether two versions say the same", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named(), [], "supper");
  expect(await pod.repository.read(url)).toEqual(draft);
  expect(() => pod.repository.read("https://other.example/index.ttl")).toThrow();
  expect(sameEvent(draft, named())).toBe(true);
  expect(sameEvent(draft, named({ capacity: 3 }))).toBe(false);
});
it("leaves an event whose publishing failed to be shared again", async () => {
  const pod = await open("wac");
  const failing = refuse(pod.storage, `${url}.acl`, 1);
  const data = named({ publication: "published" });
  await expect(pod.repository.create(data, [guest(CLEO)], "supper")).rejects.toBeInstanceOf(
    PublicationError,
  );
  failing.on = false;
  await pod.repository.create(data, [guest(CLEO)], "supper");
  await expectUsable(pod, data, [CLEO]);
});
it("closes a folder it finds without rules only while it is empty", async () => {
  const pod = await open("wac");
  const base = await pod.storage.create(ROOT, null, { name: "events", kind: "container" });
  const file = await pod.storage.create(base.url, "Mine", {
    name: "notes.txt",
    contentType: "text/plain",
  });
  const save = () => pod.repository.create(named(), [guest(CLEO)], "supper");
  await expect(save()).rejects.toThrow("owner-only");
  await expect(pod.storage.head(`${base.url}.acl`)).rejects.toMatchObject({ code: "not-found" });
  await pod.storage.delete(file.url, { ifMatch: file.etag as string });
  await save();
  await expectUsable(pod, named(), [CLEO]);
});
