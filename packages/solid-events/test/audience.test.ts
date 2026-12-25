// AUTHORED-BY Claude Opus 5.6
// Changing who an event is for: a draft at will, a published one through its own action. On the
// memory pod, through the real pod-access code, with both access models.
import { createRequire } from "node:module";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import type { DataFactory } from "@rdfjs/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EarlierRepliesError,
  type EventData,
  type Invitation,
  listedGuests,
  PublicationError,
  RSVP_RESPONSE,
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

const factory: DataFactory = createRequire(import.meta.resolve("@jeswr/model-runtime"))(
  "n3",
).DataFactory;
const BOB = "https://bob.example/me";
const guest = (webId: string) => ({ webId, event: `${ROOT}pending#it`, invitedAt: new Date() });
const url = `${ROOT}events/supper/index.ttl`;
const replies = `${ROOT}events/supper/rsvps/`;
const list = `${ROOT}events/supper/guest-list.ttl`;
type Pod = Awaited<ReturnType<typeof open>>;
const named = (patch: Partial<EventData> = {}): EventData => ({
  ...eventData(),
  visibility: "invitees",
  ...patch,
});
const publish = (pod: Pod, patch: Partial<EventData> = {}) =>
  pod.repository.create(named(patch), [guest(BOB)], "supper");
const only = async (pod: Pod) => (await pod.repository.list())[0] as Invitation;

describe.each(["wac", "acp"] as const)("on %s", (model) => {
  it("opens a guests' event to its link without showing guests what others reply", async () => {
    const pod = await open(model, { factory });
    const event = await publish(pod, { guestListVisible: true });
    expect((await pod.modes(replies))[BOB]).toContain("read");
    const opened = await pod.repository.openToLink(event);
    expect(opened).toMatchObject({
      visibility: "link",
      guestListVisible: false,
      publication: "published",
    });
    expect(await pod.modes(url)).toEqual({ public: ["read"] });
    expect(await pod.modes(replies)).toEqual({ public: ["append"] });
    expect(await pod.repository.guestList(opened)).toBeUndefined();
    expect(await pod.list()).toEqual([BOB]);
    await expect(pod.repository.openToLink(opened)).rejects.toThrow("named guests");
  });

  it("can show who is coming afterwards, and leaves out who answered before", async () => {
    const pod = await open(model, { factory });
    const opened = await pod.repository.openToLink(await publish(pod, { guestListVisible: true }));
    const shown = await pod.repository.showGuestList(opened);
    const guests = await pod.repository.guestList(shown);
    expect(guests?.guests).toEqual([]);
    const earlier = {
      event: `${url}#it`,
      url: `${replies}one.ttl`,
      guestKey: "k",
      displayName: "Bob",
      response: RSVP_RESPONSE.yes,
      additionalGuests: 0,
      repliedAt: new Date(+(guests?.since as Date) - 1000),
    };
    expect(listedGuests([earlier], shown, guests?.since as Date)).toEqual([]);
    expect(await pod.modes(list)).toEqual({ public: ["read"] });
    expect(await pod.modes(replies)).toEqual({ public: ["append"] });
  });

  it("leaves a private draft when opening an event to its link fails", async () => {
    for (const target of [url, replies]) {
      const pod = await open(model);
      const event = await publish(pod);
      const write = pod.storage.write.bind(pod.storage);
      let puts = 0;
      pod.storage.write = async (at, body, ...rest) => {
        // The draft is written; publishing it again isn't, or its reply folder can't be shared.
        if (at === url && ++puts === 2 && target === url) throw new Error("offline");
        if (target === replies && puts === 2 && at.startsWith(replies)) throw new Error("offline");
        return write(at, body, ...rest);
      };
      await expect(pod.repository.openToLink(event)).rejects.toBeInstanceOf(PublicationError);
      pod.storage.write = write;
      expect(await only(pod)).toMatchObject({ publication: "draft" });
      expect(await pod.modes(url)).toEqual({});
      expect(await pod.modes(replies)).toEqual({});
    }
    const pod = await open(model);
    const event = await publish(pod);
    refuse(pod.storage, `${url}${pod.suffix}`);
    await expect(pod.repository.openToLink(event)).rejects.toBeInstanceOf(UnshareError);
  });

  /** Lose the connection at the nth change: the pod makes it and nothing later. */
  function drop(storage: StorageClient, nth: number) {
    let seen = 0;
    const state = { hit: false, on: true };
    for (const name of ["create", "write", "delete"] as const) {
      const real = storage[name].bind(storage) as (...args: unknown[]) => Promise<unknown>;
      (storage as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
        if (!state.on || (!state.hit && ++seen < nth)) return real(...args);
        if (!state.hit) {
          state.hit = true;
          await real(...args);
        }
        throw new StorageError("network", { url: String(args[0]), method: "PUT" });
      };
    }
    return state;
  }
  it("never opens a reply to everyone, wherever opening an event to its link stops", async () => {
    for (let nth = 1; ; nth++) {
      const pod = await open(model, { factory });
      const event = await publish(pod, { guestListVisible: true });
      const connection = drop(pod.storage, nth);
      await pod.repository.openToLink(event).catch(() => undefined);
      connection.on = false;
      const everyone = (await pod.modes(replies)).public ?? [];
      expect(
        everyone.filter((mode) => mode !== "append"),
        `change ${nth}`,
      ).toEqual([]);
      // Everyone can open it only once it says that it is for everyone.
      if ((await pod.modes(url)).public)
        expect(await only(pod), `change ${nth}`).toMatchObject({ visibility: "link" });
      if (!connection.hit) {
        expect(nth).toBeGreaterThan(2);
        return;
      }
    }
  });

  it("lets a draft change who it is for, unless earlier replies would be shown", async () => {
    const pod = await open(model, { factory });
    const draft = await pod.repository.create(
      { ...eventData(), publication: "draft" },
      [guest(BOB)],
      "supper",
    );
    const mine = await pod.repository.update(draft, {
      ...draft,
      visibility: "invitees",
      guestListVisible: true,
    });
    expect(mine).toMatchObject({ visibility: "invitees", guestListVisible: true });
    expect(await pod.modes(url)).toEqual({});
    const back = await pod.repository.update(mine, { ...mine, visibility: "link" });
    expect(back).toMatchObject({ visibility: "link", guestListVisible: true });
    await pod.storage.create(replies, "", { name: "one.ttl", contentType: "text/turtle" });
    await expect(
      pod.repository.update(back, { ...back, visibility: "invitees" }),
    ).rejects.toBeInstanceOf(EarlierRepliesError);
    const hidden = await pod.repository.update(back, {
      ...back,
      visibility: "invitees",
      guestListVisible: false,
    });
    // Without a reply folder there is nothing that could be shown.
    await pod.storage.delete(replies, {
      ifMatch: (await pod.storage.head(replies)).etag as string,
      recursive: true,
    });
    const shown = await pod.repository.update(hidden, { ...hidden, guestListVisible: true });
    expect(shown.guestListVisible).toBe(true);
  });

  it("keeps who a published event is for through an edit", async () => {
    const pod = await open(model, { factory });
    const event = await publish(pod);
    for (const patch of [{ visibility: "link" as const }, { guestListVisible: true }])
      await expect(pod.repository.update(event, { ...event, ...patch })).rejects.toThrow(
        "fixed while an invitation is published",
      );
  });
});
