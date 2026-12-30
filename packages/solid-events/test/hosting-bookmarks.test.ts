// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import { createHostingBookmarks } from "../src/hosting-bookmarks.js";
import { hostingContact } from "../src/hosting-brief.js";
import { entities } from "../src/model.js";
import { host, hostingPod, id, idA, rights, storageRoot, stranger } from "./hosting-pod.js";

const foreign = "https://other.example/";
const contact = hostingContact(
  {
    owner: `${foreign}card#me`,
    eventId: id,
    assignmentId: idA,
    storageRoot: foreign,
    eventUrl: `${foreign}hosted/events/${id}/index.ttl`,
  },
  host,
);
const settings = `${storageRoot}settings/`,
  folder = `${settings}event-hosting/`;
describe.each(["wac", "acp"] as const)("%s private co-host pointers", (model) => {
  async function setup() {
    const pod = await hostingPod(model);
    const sessionGuard = vi.fn();
    const bookmarks = createHostingBookmarks({
      ...pod.config,
      sessionGuard,
      publicFetch: async () => new Response(null, { status: 403 }),
    });
    return { ...pod, sessionGuard, bookmarks };
  }
  it("lists without creating folders or contacting a host, records only the assignment and identities, and forgets only the user's own pointer", async () => {
    const { bookmarks, reads, writes, files, get } = await setup();
    expect(await bookmarks.list()).toEqual([]);
    expect(writes).toHaveLength(0);
    const pointer = await bookmarks.remember(contact);
    expect(pointer.url).toMatch(/\/settings\/event-hosting\/[\w-]{22,128}\.ttl$/);
    expect(writes.every((w) => w.headers.get("if-none-match") === "*" && w.method === "PUT")).toBe(
      true,
    );
    const data = await entities.HostingAction.parseDocument(
      pointer.url,
      get(pointer.url).body,
      "text/turtle",
    );
    expect(data).toEqual({
      actor: contact.owner,
      recipient: host,
      assignmentId: idA,
      event: `${contact.eventUrl}#it`,
    });
    const count = writes.length;
    expect(await bookmarks.remember(contact)).toEqual(pointer);
    expect(await bookmarks.list()).toEqual([pointer]);
    expect(writes.length).toBe(count);
    await expect(bookmarks.forget({ ...pointer, url: `${settings}other.ttl` })).rejects.toThrow();
    await bookmarks.forget(pointer);
    expect(writes.at(-1)?.headers.get("if-match")).toBe(pointer.etag);
    expect(files.has(pointer.url)).toBe(false);
    expect(files.has(folder)).toBe(true);
    expect(await bookmarks.list()).toEqual([]);
    expect([...reads, ...writes].every((w) => w.url.startsWith(storageRoot))).toBe(true);
  });
  it("rejects forged recipients, substituted addresses, a changed pointer and a stale session", async () => {
    const { bookmarks, writes, sessionGuard, touch } = await setup();
    await expect(bookmarks.remember({ ...contact, webId: stranger })).rejects.toThrow();
    await expect(bookmarks.remember({ ...contact, request: contact.brief })).rejects.toThrow();
    expect(writes).toHaveLength(0);
    const saved = await bookmarks.remember(contact);
    touch(saved.url);
    await expect(bookmarks.forget(saved)).rejects.toThrow();
    sessionGuard.mockImplementation(() => {
      throw Error("Ended");
    });
    await expect(bookmarks.list()).rejects.toThrow("Ended");
  });
  it("refuses exposed folders and member rights before disclosure, never widens a policy", async () => {
    const { bookmarks, put, policy, writes } = await setup();
    put(settings);
    for (const scope of ["resource", "members"] as const) {
      await policy(settings, rights(stranger, ["read"], scope));
      await expect(bookmarks.remember(contact)).rejects.toThrow();
    }
    expect(writes).toHaveLength(0);
  });
  it("does not read an exposed or ambiguous bookmark or use an unexpected subject to fetch a briefing", async () => {
    const { bookmarks, put, policy, reads, reset } = await setup();
    const pointer = await bookmarks.remember(contact);
    await policy(pointer.url, rights("public", ["read"]));
    reset();
    await expect(bookmarks.list()).rejects.toThrow();
    expect(reads.some((r) => r.url === pointer.url && r.method === "GET")).toBe(false);
    await policy(pointer.url);
    put(
      pointer.url,
      await entities.HostingAction.serialize(pointer.url, {
        actor: contact.owner,
        recipient: host,
        assignmentId: idA,
        event: `${contact.eventUrl}#it`,
        name: "Hidden payload",
      }),
    );
    await expect(bookmarks.list()).rejects.toThrow();
    expect(await bookmarks.scan()).toEqual({ saved: [], unavailable: true });
    expect(reads.every((r) => r.url.startsWith(storageRoot))).toBe(true);
  });
});
