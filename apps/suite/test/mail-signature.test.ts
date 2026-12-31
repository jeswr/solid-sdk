// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MailClient } from "../src/apps/mail/lib/client";
import { MailError, settingsDocument } from "../src/apps/mail/lib/model";
import {
  readSignature,
  SignatureContext,
  SignatureSync,
  saveSignature,
  useSignature,
} from "../src/apps/mail/state/signature";
import { SIGNATURE_PENDING } from "../src/apps/mail/state/signature-storage";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import * as access from "../src/lib/folder-access";
import {
  allowDeviceWrites,
  clearCopiedKeys,
  countUnsavedKeys,
  discardUnsavedKeys,
  purgeDeviceKeys,
} from "../src/lib/session/device-storage";
import { closeOpenCopies, hasOpenCopies } from "../src/lib/session/open-copies";
import { leaveBy, leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { countKeptChanges, keptChangesPhrase } from "../src/shell/lib/settings-offline";
import { act, h, mount } from "./drive-ui-dom";

const root = "https://signature.demo.pod/";
const owner = { webId: `${root}me`, storageUrl: root, id: "1", kind: "solid" as const };
const account = "post";
let client: MailClient;
const session = () => ({
  ...owner,
  displayName: "Me",
  mode: "demo" as const,
  fetch: client.store.fetch,
  subscribe: () => () => {},
  reset: async () => {},
});
const device = () => new SignatureSync(client, session(), account);
const url = () => settingsDocument(client.root(account));
async function stored() {
  const doc = await client.store.load(url());
  return doc.mailbox.findSettings(url())?.signature;
}
async function other(text: string) {
  const doc = await client.store.load(url(), true);
  doc.mailbox.createSettings(url()).signature = text;
  await client.store.save(doc);
}
beforeEach(() => {
  client = new MailClient(createDemoPod({ root }).fetch, root);
  localStorage.clear();
  allowDeviceWrites(owner);
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  allowDeviceWrites(owner);
});
it.each([".work", ":work"])("does not count or discard a longer WebID ending in %s", (suffix) => {
  const personal = { ...owner, webId: `${root}profile#alex` };
  const work = { ...owner, webId: personal.webId + suffix };
  try {
    saveSignature(work, "Work only");
    expect(countUnsavedKeys([personal.webId])).toEqual({});
    saveSignature(personal, "Personal");
    expect(countUnsavedKeys([personal.webId])).toEqual({ signatures: 1 });
    discardUnsavedKeys(personal.webId);
    expect(readSignature(personal)).toBe("");
    expect(readSignature(work)).toBe("Work only");
    expect(countUnsavedKeys([work.webId])).toEqual({ signatures: 1 });
  } finally {
    allowDeviceWrites(personal);
  }
});

it("recovers both offline tabs' edits after they have closed and offers a choice", async () => {
  await other("Original");
  const first = device();
  const second = device();
  await Promise.all([first.sync(), second.sync()]);
  const offline = vi.spyOn(client.store, "load").mockRejectedValue(new MailError("http", 0));
  first.edit("In the garden");
  await first.sync();
  expect(first.state.status).toBe("Saved on this device");
  expect(first.needsWarning).toBe(false);
  await second.sync();
  second.edit("In the office");
  await second.sync();
  expect(second.needsWarning).toBe(false);
  expect(first.needsWarning).toBe(false);
  expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 2 });
  purgeDeviceKeys(owner);
  offline.mockRestore();

  const reopened = device();
  await reopened.sync();
  expect([reopened.state.text, reopened.state.conflict].sort()).toEqual([
    "In the garden",
    "In the office",
  ]);
  expect(await stored()).toBe(reopened.state.conflict);
  expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 1 });
  const choice = reopened.state.text;
  await reopened.keepMine();
  expect(await stored()).toBe(choice);
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});

it.each([
  "sign-out",
  "clear saved copies",
])("keeps the old signature assigned to the first mailbox through %s", async (action) => {
  saveSignature(owner, "Personal number");
  await other("Pod signature");
  const personal = device();
  await personal.sync();
  expect(personal.state.conflict).toBe("Pod signature");
  if (action === "sign-out") purgeDeviceKeys(owner);
  else clearCopiedKeys([owner.webId]);
  const work = new SignatureSync(client, session(), "work");
  expect(work.state.text).toBe("");
  await work.sync();
  expect((await client.store.load(work.url, true)).exists).toBe(false);
  expect(readSignature(owner)).toBe("Personal number");
  expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 1 });
  const reopened = device();
  await reopened.sync();
  expect(reopened.state).toMatchObject({ text: "Personal number", conflict: "Pod signature" });
  reopened.usePod();
  expect(readSignature(owner)).toBe("");
  purgeDeviceKeys(owner);
  expect(localStorage.length).toBe(0);
});

it.each([
  "sign-out",
  "clear saved copies",
])("retains a pending removal without the confirmed signature text after %s", async (action) => {
  const old = "Phone 01234";
  await other(old);
  const sync = device();
  await sync.sync();
  sync.edit("");
  vi.spyOn(client.store, "load").mockRejectedValueOnce(new MailError("http", 0));
  await sync.sync();
  if (action === "sign-out") purgeDeviceKeys(owner);
  else clearCopiedKeys([owner.webId]);
  expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 1 });
  expect(localStorage.length).toBe(1);
  expect(localStorage.getItem(String(localStorage.key(0)))).not.toContain(old);
  const reopened = device();
  expect(reopened.state.text).toBe("");
  await reopened.sync();
  expect(await stored()).toBe("");
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});

it("asks before replacing a version that was unknown when the edit was made", async () => {
  await other("Saved elsewhere");
  const doc = await client.store.load(url());
  vi.spyOn(client.store, "load").mockResolvedValueOnce({ ...doc, etag: null });
  const sync = device();
  await sync.sync();
  sync.edit("New");
  vi.spyOn(client.store, "load").mockRejectedValueOnce(new MailError("http", 0));
  await sync.sync();
  purgeDeviceKeys(owner);
  const reopened = device();
  await reopened.sync();
  expect(reopened.state).toMatchObject({ text: "New", conflict: "Saved elsewhere" });
  expect(await stored()).toBe("Saved elsewhere");
  await reopened.keepMine();
  expect(await stored()).toBe("New");
});

it("removes the old base from an existing draft without losing the unsent edit", async () => {
  await other("Previous number");
  const key = SIGNATURE_PENDING + JSON.stringify([owner.webId, root, url()]);
  localStorage.setItem(key, JSON.stringify({ key, text: "Private", base: "Previous number" }));
  purgeDeviceKeys(owner);
  expect(localStorage.getItem(key)).not.toContain("Previous number");
  const reopened = device();
  await reopened.sync();
  expect(reopened.state).toMatchObject({ text: "Private", conflict: "Previous number" });
  reopened.usePod();
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});

it("recovers a first edit from the old shared slot and ignores a damaged record", async () => {
  const key = SIGNATURE_PENDING + JSON.stringify([owner.webId, root, url()]);
  localStorage.setItem(key, "broken");
  expect(device().pendingSave).toBe(false);
  localStorage.setItem(key, JSON.stringify({ key, text: "Here", base: null }));
  const reopened = device();
  expect(reopened.needsWarning).toBe(false);
  await reopened.sync();
  expect(await stored()).toBe("Here");
  expect(localStorage.getItem(key)).toBeNull();
});

it("reconciles identical drafts once and skips one already resolved in another tab", async () => {
  const first = device();
  const second = device();
  const third = device();
  for (const tab of [first, second, third]) tab.edit("Same");
  const offline = vi.spyOn(client.store, "load").mockRejectedValue(new MailError("http", 0));
  await Promise.all([first.sync(), second.sync(), third.sync()]);
  offline.mockRestore();
  const reopened = device();
  const write = vi.spyOn(client.store, "saveVersion");
  await third.sync();
  await reopened.sync();
  expect(write).toHaveBeenCalledOnce();
  expect(reopened.state).toEqual({ text: "Same", status: "Saved" });
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});

it("never clears a newer revision of a recovered edit", async () => {
  const first = device();
  first.edit("First");
  const reopened = device();
  first.edit("Updated");
  await reopened.sync();
  expect(device().state.text).toBe("Updated");
  await first.sync();
  expect(first.state.conflict).toBe("First");
  await first.keepMine();
  expect(await stored()).toBe("Updated");
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});

it("removes an abandoned mailbox claim and discards a live one with its text", async () => {
  await other("Elsewhere");
  saveSignature(owner, "Old");
  await device().sync();
  saveSignature(owner, "");
  purgeDeviceKeys(owner);
  expect(localStorage.length).toBe(0);
  saveSignature(owner, "Later");
  await device().sync();
  discardUnsavedKeys(owner.webId);
  expect(localStorage.length).toBe(0);
});

it("moves the legacy copy once and keeps both versions of a concurrent edit", async () => {
  saveSignature(owner, "Robin");
  const first = device();
  const save = vi.spyOn(client.store, "saveVersion");
  await first.sync();
  expect(await stored()).toBe("Robin");
  expect(readSignature(owner)).toBe("");
  await device().sync();
  expect(save).toHaveBeenCalledTimes(1);
  await other("Another device");
  first.edit("My changes");
  await first.sync();
  expect(first.state).toMatchObject({ text: "My changes", conflict: "Another device" });
  expect(await stored()).toBe("Another device");
  const reopened = device();
  await reopened.sync();
  expect(reopened.state.conflict).toBe("Another device");
  await reopened.keepMine();
  expect(await stored()).toBe("My changes");
  expect(countUnsavedKeys([owner.webId])).toEqual({});
  purgeDeviceKeys(owner);
  expect(localStorage.length).toBe(0);
});
it("does not replace another app's long signature with a device copy", async () => {
  const long = "🙂".repeat(2000);
  await other(long);
  saveSignature(owner, "Sam");
  const sync = device();
  await sync.sync();
  expect(sync.state).toMatchObject({ text: "Sam", conflict: long });
  expect(readSignature(owner)).toBe("Sam");
  sync.usePod();
  expect(readSignature(owner)).toBe("");
  expect(sync.state.text).toBe(long);
  expect(sync.forComposer).toBe(long);
  expect(await stored()).toBe(long);
});
it("keeps failed typing for retry or explicit discard at sign-out", async () => {
  const sync = device();
  await sync.sync();
  sync.edit("First");
  vi.spyOn(client.store, "saveVersion").mockRejectedValueOnce(new MailError("forbidden", 403));
  await sync.sync();
  expect(sync.state.error).toContain("You don't have access");
  expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 1 });
  expect(keptChangesPhrase(countKeptChanges([owner.webId]))).toBe("1 unsaved mail signature");
  purgeDeviceKeys(owner);
  const retry = device();
  expect(retry.state.text).toBe("First");
  await retry.sync();
  expect(await stored()).toBe("First");
  retry.edit("");
  await retry.sync();
  expect(await stored()).toBe("");
  retry.edit("Discard this");
  discardUnsavedKeys(owner.webId);
  await retry.sync();
  expect(countUnsavedKeys([owner.webId])).toEqual({});
  expect(await stored()).toBe("");
});
it("reads back a lost validator and catches a race between reading and saving", async () => {
  const sync = device();
  await sync.sync();
  sync.edit("Typed");
  vi.spyOn(client.store, "saveVersion").mockImplementationOnce(async () => {
    await other("Elsewhere");
    throw new MailError("conflict", 412);
  });
  await sync.sync();
  expect(sync.state.conflict).toBe("Elsewhere");
  vi.spyOn(client.store, "saveVersion").mockImplementationOnce(async (doc) => {
    await client.store.save(doc);
    doc.etag = null;
  });
  await sync.keepMine();
  expect(sync.state.status).toBe("Saved");
  expect(await stored()).toBe("Typed");
});
it("keeps text over the handover limit for correction and preserves edits during a save", async () => {
  const sync = device();
  sync.edit("x".repeat(501));
  await sync.sync();
  expect(sync.state.error).toContain("500");
  expect(device().state.text).toHaveLength(501);
  expect(device().forComposer).toBe("");
  sync.edit("One");
  vi.spyOn(client.store, "saveVersion").mockImplementationOnce(async (doc) => {
    sync.edit("Two");
    await client.store.save(doc);
  });
  await sync.sync();
  await sync.sync();
  expect(await stored()).toBe("Two");
});

it("uses create-only, then the strong version read, and reads back a PUT without a version", async () => {
  const pod = createDemoPod({ root });
  const puts: Headers[] = [];
  let hide = false;
  client = new MailClient(async (input, init) => {
    const request = new Request(input, init);
    const response = await pod.fetch(request);
    if (request.method === "PUT") {
      puts.push(request.headers);
      response.headers.delete("etag");
    } else if (hide) response.headers.delete("etag");
    return response;
  }, root);
  const sync = device();
  await sync.sync();
  sync.edit("First on this pod");
  await sync.sync();
  expect(sync.state.status).toBe("Saved");
  expect(puts[0]?.get("if-none-match")).toBe("*");
  const version = (await client.store.load(url())).etag;
  expect(version).toBeTruthy();
  sync.edit("Second");
  await sync.sync();
  expect(puts[1]?.get("if-match")).toBe(version);
  hide = true;
  sync.edit("Still on the device");
  await sync.sync();
  expect(sync.state.error).toContain("safely update");
  expect(await stored()).toBe("Second");
  expect(puts).toHaveLength(2);
  hide = false;
  await device().sync();
  expect(await stored()).toBe("Still on the device");
});
it("keeps a migration with one account while offline, and never migrates it to a second account", async () => {
  saveSignature(owner, "From my old phone");
  vi.spyOn(client.store, "load").mockRejectedValueOnce(new TypeError("offline"));
  const first = device();
  await first.sync();
  expect(first.state.error).toContain("Couldn't reach");
  expect(readSignature(owner)).toBe("From my old phone");
  const work = new SignatureSync(client, session(), "work");
  await work.sync();
  expect(work.state.text).toBe("");
  expect((await client.store.load(work.url, true)).exists).toBe(false);
  await first.sync();
  expect(await stored()).toBe("From my old phone");
  expect(readSignature(owner)).toBe("");
  await work.sync();
  expect(work.state.text).toBe("");
});
it("refuses to save while the settings are shared, and keeps the device text for retry", async () => {
  vi.spyOn(access, "sealCreated").mockResolvedValue({ state: "private" });
  const check = vi
    .spyOn(access, "readAudience")
    .mockResolvedValueOnce({ state: "wider", readers: "others" })
    .mockResolvedValue({ state: "private" });
  const solid = { ...session(), mode: "solid" as const, publicFetch: client.store.fetch };
  const sync = new SignatureSync(client, solid, account);
  sync.edit("Private line");
  await sync.sync();
  expect(check).toHaveBeenCalledWith(solid, client.root(account));
  expect(sync.state.error).toContain("Other people");
  expect((await client.store.load(url(), true)).exists).toBe(false);
  expect(device().state.text).toBe("Private line");
  await sync.sync();
  expect(await stored()).toBe("Private line");
  sync.edit("New private line");
  await sync.sync();
  expect(check).toHaveBeenLastCalledWith(solid, url());
  check.mockResolvedValueOnce({ state: "unknown" });
  sync.edit("Still private");
  await sync.sync();
  expect(sync.state.error).toBeTruthy();
  expect(await stored()).toBe("New private line");
});
it("keeps the cache out of sign-out and never resurrects it on a late response", async () => {
  let active = true;
  const sync = new SignatureSync(client, { ...session(), active: () => active }, account);
  await other("Call 123");
  await sync.sync();
  expect(device().state.text).toBe("Call 123");
  const reading = sync.sync();
  active = false;
  purgeDeviceKeys(owner);
  await reading;
  sync.edit("Too late");
  expect(device().state.text).toBe("");
  expect(localStorage.length).toBe(0);
});

it("can keep an edit to a long signature even after a shorter replacement, a failed save and a reload", async () => {
  const long = "🌻".repeat(2000);
  const local = `📫${"🌻".repeat(1999)}`;
  await other(long);
  const sync = device();
  await sync.sync();
  expect(sync.limit).toBe(2000);
  expect(sync.state.text).toBe(long);
  expect(sync.forComposer).toBe(long);
  await other("Shorter");
  sync.edit(local);
  await sync.sync();
  expect(sync.state).toMatchObject({ conflict: "Shorter", text: local });
  vi.spyOn(client.store, "saveVersion").mockRejectedValueOnce(new TypeError());
  await sync.keepMine();
  expect(sync.state.error).toContain("Couldn't reach");
  expect(await stored()).toBe("Shorter");
  const again = device();
  expect(again.state.text).toBe(local);
  await again.sync();
  expect(await stored()).toBe(local);
  expect(again.pendingSave).toBe(false);
});
it("keeps a blank pod choice separate from a missing signature when migrating", async () => {
  await other("");
  saveSignature(owner, "Already here");
  const sync = device();
  await sync.sync();
  expect(sync.state.conflict).toBe("");
  expect(await stored()).toBe("");
  expect(readSignature(owner)).toBe("Already here");
  expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 1 });
  sync.usePod();
  expect(device().state.text).toBe("");
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});
it("recognises an accepted save whose response was lost, without writing it twice", async () => {
  const sync = device();
  await sync.sync();
  sync.edit("A difficult connection");
  const save = vi.spyOn(client.store, "saveVersion").mockImplementationOnce(async (doc) => {
    await client.store.save(doc);
    throw new TypeError("Disconnected");
  });
  await sync.sync();
  expect(sync.state.error).toBeTruthy();
  expect(sync.state.status).toBe("Saved on this device");
  expect(sync.pendingSave).toBe(true);
  const retry = device();
  await retry.sync();
  expect(await stored()).toBe("A difficult connection");
  expect(save).toHaveBeenCalledTimes(1);
  expect(retry.pendingSave).toBe(false);
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});
it("keeps the next edit in a different tab while acknowledging this one", async () => {
  const first = device();
  const second = device();
  first.edit("Here");
  second.edit("There");
  await first.sync();
  expect(device().state.text).toBe("There");
  await second.sync();
  expect(second.state).toMatchObject({ text: "There", conflict: "Here" });
  expect(await stored()).toBe("Here");
  expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 1 });
  second.usePod();
  expect(device().state.text).toBe("Here");
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});
it("reports a failed save when offline, keeping device text until the next sync", async () => {
  const sync = device();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.spyOn(client.store, "load").mockRejectedValueOnce(new TypeError());
  sync.edit("Offline");
  await sync.sync();
  expect(sync.state.error).toContain("You're offline");
  expect(sync.state.text).toBe("Offline");
  expect(device().state.text).toBe("Offline");
  vi.restoreAllMocks();
  await sync.sync();
  expect(await stored()).toBe("Offline");
});

it("never treats an unreadable stored value as permission to replace a signature", async () => {
  await other("Keep this");
  const unreadable = await client.store.load(url());
  const subject = unreadable.mailbox.settings(url());
  // The model refuses a duplicated, oversized or wrongly typed value on a pod.
  vi.spyOn(subject, "signature", "get").mockReturnValue(undefined);
  vi.spyOn(unreadable.mailbox, "settings").mockReturnValue(subject);
  const sync = device();
  sync.edit("An edit");
  vi.spyOn(client.store, "load").mockResolvedValueOnce(unreadable);
  const save = vi.spyOn(client.store, "saveVersion");
  await sync.sync();
  expect(save).not.toHaveBeenCalled();
  expect(sync.state.error).toContain("can't read");
  expect(sync.state.text).toBe("An edit");
  expect(await stored()).toBe("Keep this");
  expect(device().state.text).toBe("An edit");
});
it("keeps pending and confirmed signatures separate for each mailbox and each person", async () => {
  await other("Personal");
  await device().sync();
  const work = new SignatureSync(client, session(), "work/one");
  expect(work.url).toBe(settingsDocument(client.root("work/one")));
  expect(work.url).not.toBe(url());
  expect(new URL(work.url).pathname.split("/")).toHaveLength(4);
  expect(work.state.text).toBe("");
  work.edit("Work");
  expect(device().state.text).toBe("Personal");
  expect(
    new SignatureSync(client, { ...session(), webId: `${root}someone-else` }, "work/one").state
      .text,
  ).toBe("");
  await work.sync();
  expect(new SignatureSync(client, session(), "work/one").state.text).toBe("Work");
  expect(await stored()).toBe("Personal");
});

it("checks access before the first save and never treats a spare or redirected read as a version", async () => {
  const refused = async () => new Response(null, { status: 403 });
  const sync = new SignatureSync(
    client,
    {
      ...session(),
      mode: "solid",
      fetch: refused,
      publicFetch: refused,
    },
    account,
  );
  const save = vi.spyOn(client.store, "saveVersion");
  sync.edit("Only for me");
  await sync.sync();
  expect(sync.state.error).toContain("You don't have access");
  const doc = await client.store.load(url(), true);
  for (const unread of [
    { ...doc, spare: true as const },
    { ...doc, url: `${url()}.other` },
  ]) {
    vi.spyOn(client.store, "load").mockResolvedValueOnce(unread);
    await sync.sync();
    expect(sync.state.error).toContain("Can't reach");
    expect(sync.state.text).toBe("Only for me");
  }
  expect(save).not.toHaveBeenCalled();
});

it("keeps a conflict while typing, including when the connection comes back", async () => {
  const sync = device();
  await other("Their version");
  sync.edit("My version");
  await sync.sync();
  sync.edit("Our version");
  expect(sync.state).toMatchObject({ text: "Our version", conflict: "Their version" });
  await Promise.all([sync.sync(), sync.sync()]);
  expect(await stored()).toBe("Their version");
  await sync.keepMine();
  expect(await stored()).toBe("Our version");
  await other("Later");
  sync.usePod();
  await sync.keepMine();
  expect(sync.state.text).toBe("Our version");
  expect(await stored()).toBe("Later");
});

it("serialises a second save requested as the first completes", async () => {
  const sync = device();
  const save = vi.spyOn(client.store, "saveVersion").mockImplementationOnce(async (doc) => {
    await client.store.save(doc);
    sync.edit("Second");
  });
  sync.edit("First");
  await Promise.all([sync.sync(), sync.sync()]);
  expect(await stored()).toBe("Second");
  expect(sync.state.status).toBe("Saved");
  expect(save).toHaveBeenCalledTimes(2);
});

it("does not save or recreate device data after sign-out during access checks, PUT or conflict reads", async () => {
  let active = true;
  const solid = {
    ...session(),
    active: () => active,
    mode: "solid" as const,
    publicFetch: client.store.fetch,
  };
  vi.spyOn(access, "sealCreated").mockResolvedValue({ state: "private" });
  vi.spyOn(access, "readAudience").mockImplementationOnce(async () => {
    active = false;
    return { state: "private" };
  });
  const sync = new SignatureSync(client, solid, account);
  sync.edit("Last local edit");
  const save = vi.spyOn(client.store, "saveVersion");
  await sync.sync();
  expect(save).not.toHaveBeenCalled();
  const editing = new SignatureSync(client, { ...session(), active: () => active }, account);
  for (const outcome of ["accepted", "conflict", "error"]) {
    active = true;
    save.mockImplementationOnce(async () => {
      active = false;
      purgeDeviceKeys(owner);
      if (outcome === "conflict") throw new MailError("conflict", 412);
      if (outcome === "error") throw new TypeError("Closed");
    });
    await editing.sync();
    expect(editing.pendingSave).toBe(true);
    expect(editing.state.error).toBeUndefined();
    expect(countUnsavedKeys([owner.webId])).toEqual({ signatures: 1 });
    expect(localStorage.length).toBe(1);
  }
  expect(save).toHaveBeenCalledTimes(3);
});

it("does not report a saved pod signature if the first read failed", async () => {
  const sync = device();
  vi.spyOn(client.store, "load").mockRejectedValueOnce(new MailError("forbidden", 403));
  await sync.sync();
  expect(sync.state.error).toContain("You don't have access");
  expect(sync.state.status).toBe("");
  expect(sync.pendingSave).toBe(false);
});

it("checks the pod on entry, shares one editor, and flushes typing on hide and close", async () => {
  let publish: (url: string) => void = () => {};
  const stop = vi.fn();
  const pod = {
    ...session(),
    subscribe: (listener: (url: string) => void) => {
      publish = listener;
      return stop;
    },
  };
  let editor!: SignatureSync;
  function Child({ box }: { box: string }) {
    const { editor: selected, text } = useSignature(client, pod, box);
    expect(selected === editor).toBe(box === account);
    return h("p", null, text);
  }
  function App({ box }: { box: string }) {
    editor = useSignature(client, pod, account).editor;
    return h(SignatureContext.Provider, { value: editor }, h(Child, { box, key: box }));
  }
  await other("Initial");
  const view = await mount(h(App, { box: account }));
  expect(view.host.textContent).toBe("Initial");
  expect(hasOpenCopies(owner.webId)).toBe(true);
  await act(() => closeOpenCopies(owner.webId));
  const load = vi.spyOn(client.store, "load");
  await act(() => {
    publish("https://other.example/");
    window.dispatchEvent(new Event("pagehide"));
  });
  expect(load).not.toHaveBeenCalled();
  await other("Changed");
  await act(() => publish(url()));
  expect(view.host.textContent).toBe("Changed");
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  await act(() => editor.edit("Hide"));
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(editor.pendingSave).toBe(true);
  hidden.mockReturnValue(true);
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(await stored()).toBe("Hide");
  await act(() => editor.edit("Sign out"));
  await view.render(h(App, { box: "other" }));
  expect(view.host.textContent).toBe("");
  await view.render(h(App, { box: account }));
  expect(view.host.textContent).toBe("Sign out");
  await act(() => closeOpenCopies(owner.webId));
  expect(await stored()).toBe("Sign out");
  expect(editor.pendingSave).toBe(false);
  await view.unmount();
  expect(hasOpenCopies(owner.webId)).toBe(false);
  expect(stop).toHaveBeenCalled();
});

it("saves before navigating if this browser cannot keep an edit, and warns while the pod is unavailable", async () => {
  const storage = Object.getPrototypeOf(localStorage) as Storage;
  const blocked = () => {
    throw new DOMException("Blocked", "SecurityError");
  };
  vi.spyOn(storage, "getItem").mockImplementation(blocked);
  vi.spyOn(storage, "setItem").mockImplementation(blocked);
  expect(readSignature(owner)).toBe("");
  expect(saveSignature(owner, "new")).toBe(false);
  const pod = session();
  let editor!: SignatureSync;
  function App() {
    editor = useSignature(client, pod, account).editor;
    return null;
  }
  const view = await mount(h(App));
  const go = vi.fn();
  const ask = vi.fn();
  await act(() => editor.edit("Keep me"));
  expect(leavingNeedsWarning()).toBe(true);
  vi.spyOn(client.store, "load").mockRejectedValueOnce(new TypeError());
  await act(() => leaveBy(go, ask));
  expect(go).not.toHaveBeenCalled();
  expect(ask).toHaveBeenCalledOnce();
  expect(leavingNeedsWarning()).toBe(true);
  await act(() => leaveBy(go, ask));
  expect(go).toHaveBeenCalledOnce();
  expect(await stored()).toBe("Keep me");
  expect(leavingNeedsWarning()).toBe(false);
  await view.unmount();
});

it("waits for the selected account, then batches typing without postponing the device copy", async () => {
  const pod = session();
  const read = vi.spyOn(client.store, "load");
  const write = vi.spyOn(client.store, "saveVersion");
  let editor!: SignatureSync;
  function Editor({ ready }: { ready: boolean }) {
    editor = useSignature(client, pod, account, ready).editor;
    return null;
  }
  const view = await mount(h(Editor, { ready: false }));
  expect(read).not.toHaveBeenCalled();
  await view.render(h(Editor, { ready: true }));
  expect(read).toHaveBeenCalledWith(url(), true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(() => editor.edit("One"));
    await act(() => vi.advanceTimersByTimeAsync(300));
    await act(() => editor.edit("One more"));
    expect(device().state.text).toBe("One more");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(write).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(write).toHaveBeenCalledOnce();
    expect(await stored()).toBe("One more");
    expect(editor.pendingSave).toBe(false);
  } finally {
    vi.useRealTimers();
    await view.unmount();
  }
});

it("migrates just once when two accounts had already opened the same device signature", async () => {
  saveSignature(owner, "Private line");
  const personal = device();
  const work = new SignatureSync(client, session(), "work");
  const delayed = new SignatureSync(client, session(), "family");
  const edited = new SignatureSync(client, session(), "shop");
  edited.edit("From my shop");
  await Promise.all([personal.sync(), work.sync(), edited.sync()]);
  await delayed.sync();
  expect(await stored()).toBe("Private line");
  expect(readSignature(owner)).toBe("");
  for (const tab of [work, delayed]) {
    expect(tab.pendingSave).toBe(false);
    expect(tab.state.text).toBe("");
    expect((await client.store.load(tab.url, true)).exists).toBe(false);
  }
  const shop = await client.store.load(edited.url);
  expect(shop.mailbox.settings(edited.url).signature).toBe("From my shop");
  expect(countUnsavedKeys([owner.webId])).toEqual({});
});
