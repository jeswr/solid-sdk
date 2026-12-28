// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish storage before opening the player.
import "./drive-ui-dom";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { setGrants } from "@jeswr/pod-access/roles";
import { StorageError } from "@jeswr/storage-client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { PrivateContainerError } from "../src/lib/private-container";
import type { PodSession } from "../src/lib/session/pod-session";
import { loadLibrary, musicRoot, provision } from "../src/apps/music/lib/data/library";
import { type SavedQueue, queueMemory, queueKey } from "../src/apps/music/playback/memory";
import {
  type PodQueue,
  type QueueChange,
  type QueueVersion,
  QueueChanged,
  UnknownQueue,
  queueChange,
  playbackFolder,
  podQueue,
  queueUrl,
} from "../src/apps/music/playback/pod-queue";
import { type QueueSync, syncQueue } from "../src/apps/music/playback/resume";

const root = "https://music.test/listener/";
const owner = `${root}profile/card#me`;
const folder = playbackFolder(root);
const file = queueUrl(root);
const account = {
  webId: owner,
  storageUrl: root,
  displayName: "Lee",
  mode: "demo",
  reset: async () => {},
  fetch: vi.fn(),
  subscribe: () => () => {},
} satisfies PodSession;
const queue: SavedQueue = {
  tracks: ["one", "two", "one"].map((id) => `${root}music/tracks/${id}.ttl#it`),
  index: 2,
  elapsed: 77,
  repeat: "one",
  order: [1, 2, 0],
};
const edit = (id: string, value: SavedQueue | null = queue): QueueChange => ({
  version: 1,
  owner,
  id,
  queue: value,
});
const signal = new AbortController().signal;
const devices: QueueSync[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  for (const device of devices.splice(0)) device.dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function setup() {
  const { fetch, subscribe } = createDemoPod({ root });
  const session: PodSession = { ...account, fetch, subscribe };
  await provision(fetch, root, session);
  const saved = podQueue(() => session);
  return { fetch, session, saved };
}

it("writes a small conditional document, reads it elsewhere, and keeps the cleared version", async () => {
  const { saved, session, fetch } = await setup();
  expect(await saved.read(signal)).toBeNull();
  const first = await saved.write(edit("first"), null, signal);
  expect(first.etag).toBeTruthy();
  const other = podQueue(() => ({ ...session }));
  expect(await other.read(signal)).toEqual(first);
  await expect(other.write(edit("duplicate"), null, signal)).rejects.toBeInstanceOf(QueueChanged);
  const cleared = await other.write(edit("second", null), first.etag, signal);
  expect(cleared.etag).not.toBe(first.etag);
  await expect(saved.write(edit("old"), first.etag, signal)).rejects.toBeInstanceOf(QueueChanged);
  expect(await saved.read(signal)).toEqual(cleared);
  const scan = vi.fn(fetch);
  await loadLibrary(scan, root);
  expect(scan.mock.calls.some(([url]) => String(url).startsWith(folder))).toBe(false);
});

it("recognises only this person's supported queue and valid occurrences and places", () => {
  expect(queueChange({ ...edit("ok"), extra: "not carried" }, owner)).toEqual(edit("ok"));
  for (const value of [
    null,
    {},
    { ...edit("ok"), version: 2 },
    { ...edit("ok"), owner: "someone else" },
    edit("../file"),
    edit(""),
    ...[
      { repeat: "no" },
      { tracks: [] },
      { tracks: [1] },
      { tracks: [""] },
      { tracks: ["a".repeat(4097)] },
      { tracks: Array.from({ length: 501 }, () => "a") },
      { index: -1 },
      { index: 0.5 },
      { index: 3 },
      { elapsed: -1 },
      { elapsed: Number.NaN },
      { order: [1, 1, 0] },
      { order: [1, 2] },
      { order: [0, 1, 3] },
      { order: null },
    ].map((fields) => ({ ...edit("ok"), queue: { ...queue, ...fields } })),
  ])
    expect(() => queueChange(value, owner)).toThrow(UnknownQueue);
});

it("refuses a corrupt, foreign, unsupported or unversioned file without writing over it", async () => {
  const { fetch, saved, session } = await setup();
  await saved.write(edit("ok"), null, signal);
  for (const body of [
    "not JSON",
    JSON.stringify({ ...edit("good"), owner: "else" }),
    JSON.stringify({ ...edit("new"), version: 2 }),
  ]) {
    await fetch(file, { method: "PUT", body, headers: { "content-type": "application/json" } });
    await expect(saved.read(signal)).rejects.toBeInstanceOf(UnknownQueue);
    expect(await (await fetch(file)).text()).toBe(body);
  }
  await expect(
    saved.write(
      edit("big", { ...queue, tracks: new Array(200).fill("x".repeat(4096)), order: undefined }),
      null,
      signal,
    ),
  ).rejects.toBeInstanceOf(UnknownQueue);
  await expect(saved.write(edit("star"), "*", signal)).rejects.toBeInstanceOf(UnknownQueue);
  for (const invalid of ["", 'W/"one"', '"one", *', '"one", "two"', "one"]) {
    await expect(saved.write(edit("new"), invalid, signal)).rejects.toBeInstanceOf(UnknownQueue);
  }
  const noTag = podQueue(() => ({
    ...session,
    fetch: async (input, init) => {
      const reply = await fetch(input, init);
      if (String(input) === file) reply.headers.delete("etag");
      return reply;
    },
  }));
  await expect(noTag.read(signal)).rejects.toBeInstanceOf(UnknownQueue);
});

it("does not read or replace the file if a separate rule makes it readable by someone else", async () => {
  const { saved, fetch } = await setup();
  const first = await saved.write(edit("first"), null, signal);
  const added = await setGrants(
    [file],
    [
      { agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: file },
      {
        agent: { type: "webid", id: "https://friend.test/#me" },
        role: "viewer",
        inherited: false,
        source: file,
      },
    ],
    { fetch, root, webId: owner, kind: "resource", ownOnly: true },
  );
  expect(added.failed).toEqual([]);
  await expect(saved.read(signal)).rejects.toBeInstanceOf(PrivateContainerError);
  await expect(saved.write(edit("other"), first.etag, signal)).rejects.toBeInstanceOf(
    PrivateContainerError,
  );
  expect(await (await fetch(file)).json()).toEqual(first.change);
  // An access document may also outlive the resource that it governs.
  const rule = await (await fetch(`${file}.acl`)).text();
  await fetch(file, { method: "DELETE" });
  await fetch(`${file}.acl`, {
    method: "PUT",
    body: rule,
    headers: { "content-type": "text/turtle" },
  });
  expect((await fetch(file)).status).toBe(404);
  await expect(saved.write(edit("other"), null, signal)).rejects.toBeInstanceOf(
    PrivateContainerError,
  );
});

it("stops on failure to verify either container, create the folder, check the child or send the queue", async () => {
  for (const [method, url] of [
    ["HEAD", musicRoot(root)],
    ["HEAD", folder],
    ["PUT", folder],
    ["GET", `${file}.acl`],
    ["PUT", file],
  ]) {
    const { session, fetch } = await setup();
    const requests: string[] = [];
    const guarded = podQueue(() => ({
      ...session,
      fetch: (input, options) => {
        const address = String(input);
        const verb = options?.method ?? "GET";
        requests.push(`${verb} ${address}`);
        if (address === url && verb === method)
          return Promise.resolve(new Response(null, { status: 403 }));
        return fetch(input, options);
      },
    }));
    await expect(guarded.write(edit("one"), null, signal), `${method} ${url}`).rejects.toThrow();
    expect(requests).toContain(`${method} ${url}`);
    if (url !== file) expect(requests).not.toContain(`PUT ${file}`);
    expect((await fetch(file)).status).toBe(404);
  }
});

it("refuses another root, a denied lookup and an unverified demo folder", async () => {
  const { session, saved, fetch } = await setup();
  await saved.write(edit("one"), null, signal);
  const nested = podQueue(() => ({ ...session, storageUrl: musicRoot(root) }));
  await expect(nested.read(signal)).rejects.toBeInstanceOf(PrivateContainerError);
  const blocked = (target: string) =>
    podQueue(() => ({
      ...session,
      fetch: async (input, init) =>
        String(input) === target && init?.method === "HEAD"
          ? new Response(null, { status: 403 })
          : fetch(input, init),
    }));
  await expect(blocked(file).read(signal)).rejects.toMatchObject({ status: 403 });
  await expect(blocked(folder).read(signal)).rejects.toBeInstanceOf(PrivateContainerError);
});

it("rechecks the queue after a write with a weak version in the response", async () => {
  const { session, saved, fetch } = await setup();
  const receipts: string[] = [];
  const guarded = podQueue(() => ({
    ...session,
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (String(input) === file) {
        receipts.push(init?.method ?? "GET");
        if (init?.method === "PUT") response.headers.set("etag", 'W/"weak"');
      }
      return response;
    },
  }));
  const version = await guarded.write(edit("first"), null, signal);
  expect(receipts.indexOf("GET")).toBeGreaterThan(receipts.indexOf("PUT"));
  expect(await saved.read(signal)).toEqual(version);
});

it("doesn't claim another writer's version when the pod omits the version in a save reply", async () => {
  const { session, saved, fetch } = await setup();
  const other = edit("elsewhere", null);
  const guarded = podQueue(() => ({
    ...session,
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (String(input) === file && init?.method === "PUT") {
        response.headers.delete("etag");
        await fetch(file, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(other),
        });
      }
      return response;
    },
  }));
  await expect(guarded.write(edit("first"), null, signal)).rejects.toBeInstanceOf(QueueChanged);
  expect((await saved.read(signal))?.change).toEqual(other);
});

it("honours cancellation and an account change before any write", async () => {
  const { session, fetch } = await setup();
  let current: PodSession = session;
  const target = podQueue(() => current);
  await expect(target.read(AbortSignal.abort())).rejects.toThrow();
  current = { ...session, active: () => false };
  await expect(target.write(edit("one"), null, signal)).rejects.toThrow("account");
  current = { ...session, webId: "https://another.test/#me" };
  await expect(target.read(signal)).rejects.toThrow("account");
  current = {
    ...session,
    fetch: async (input, options) => {
      const reply = await fetch(input, options);
      if (String(input) === folder && options?.method === "PUT")
        current = { ...session, storageUrl: "https://else.test/" };
      return reply;
    },
  };
  await expect(target.write(edit("one"), null, signal)).rejects.toThrow("account");
  expect((await fetch(file)).status).toBe(404);
});

function bank(first: QueueChange | null = null) {
  let latest = first;
  const version = (): QueueVersion | null =>
    latest ? { change: latest, etag: `"${latest.id}"` } : null;
  const read = vi.fn<PodQueue["read"]>(async () => version());
  const write = vi.fn<PodQueue["write"]>(async (change, etag) => {
    if (etag !== (version()?.etag ?? null)) throw new QueueChanged();
    latest = change;
    return version() as QueueVersion;
  });
  return {
    read,
    write,
    version,
    set: (change: QueueChange | null) => {
      latest = change;
    },
  };
}
function start(
  pod: PodQueue,
  session: () => PodSession = () => account,
  install = vi.fn<Parameters<QueueSync["connect"]>[0]>(() => "ready"),
) {
  const device = syncQueue(session, pod);
  devices.push(device);
  device.connect(install);
  const has = async (status: ReturnType<QueueSync["getSnapshot"]>["status"]) => {
    await vi.waitFor(() => expect(device.getSnapshot().status).toBe(status), { interval: 5 });
  };
  return { device, install, has };
}

it("carries the queue and its place to a second device, then closes it there too", async () => {
  const { session } = await setup();
  const one = start(
    podQueue(() => session),
    () => session,
  );
  one.device.save(queue);
  await one.has("saved");
  expect(queueMemory(account).load()).toEqual(queue);
  one.device.dispose();
  localStorage.clear();
  const two = start(
    podQueue(() => session),
    () => session,
  );
  await two.has("saved");
  expect(two.install).toHaveBeenCalledExactlyOnceWith(queue, false);
  two.device.clear();
  await two.has("saved");
  expect(two.device.load()).toBeUndefined();
  two.device.dispose();
  localStorage.setItem(queueKey(account), JSON.stringify(edit("old")));
  const three = start(
    podQueue(() => session),
    () => session,
  );
  await three.has("saved");
  expect(three.install).toHaveBeenCalledExactlyOnceWith(null, false);
  expect(three.device.load()).toBeUndefined();
});

it("does not send every tick, does send a pause or seek, and does not send the same position twice", async () => {
  const pod = bank(edit("start"));
  const { device, has } = start(pod);
  await has("saved");
  const at = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(at + 6_000);
  device.save({ ...queue, elapsed: 83 }, true);
  expect(device.load()?.elapsed).toBe(83);
  expect(pod.write).not.toHaveBeenCalled();
  clock.mockReturnValue(at + 16_000);
  device.save({ ...queue, elapsed: 93 }, true);
  await has("saved");
  expect(pod.write).toHaveBeenCalledTimes(1);
  device.save({ ...queue, elapsed: 94 }, true);
  expect(pod.write).toHaveBeenCalledTimes(1);
  device.save({ ...queue, elapsed: 94 });
  await has("saved");
  device.save({ ...queue, elapsed: 94 });
  expect(pod.write).toHaveBeenCalledTimes(2);
  expect(pod.version()?.change.queue?.elapsed).toBe(94);
});

it("clears a cached queue after the saved file disappears, asking first if music is playing", async () => {
  const pod = bank(edit("previous"));
  const { device, install, has } = start(pod);
  await has("saved");
  device.connect(install);
  expect(pod.read).toHaveBeenCalledOnce();
  install.mockReturnValueOnce("busy");
  pod.set(null);
  device.refresh();
  await has("changed");
  expect(device.getSnapshot().other).toBeNull();
  expect(device.load()).toEqual(queue);
  device.keepHere(device.getSnapshot());
  await has("saved");
  expect(pod.write.mock.calls[0]?.[1]).toBeNull();
  expect(pod.version()?.change.queue).toEqual(queue);
  pod.set(null);
  device.refresh();
  await has("empty");
  expect(install).toHaveBeenLastCalledWith(null, false);
  expect(localStorage.getItem(queueKey(account))).toBeNull();
});

it.each([
  false,
  true,
])("can keep this device's choice after an upgrade (old queue: %s)", async (legacy) => {
  if (legacy) queueMemory(account).save(queue);
  const pod = bank(edit("elsewhere", { ...queue, elapsed: 250 }));
  const { device, install, has } = start(pod);
  install.mockReturnValueOnce("busy");
  await has("changed");
  device.keepHere(device.getSnapshot());
  await has("saved");
  expect(pod.version()?.change.queue).toEqual(legacy ? queue : null);
  expect(pod.write).toHaveBeenCalledOnce();
});

it("takes the newest position when another device pauses during the first read", async () => {
  const pod = bank(edit("older"));
  const old = pod.version();
  const opening = Promise.withResolvers<QueueVersion | null>();
  pod.read.mockReturnValueOnce(opening.promise);
  let notify!: (url: string) => void;
  const { device, install, has } = start(pod, () => ({
    ...account,
    subscribe(listener) {
      notify = listener;
      return () => {};
    },
  }));
  const recent = { ...queue, elapsed: 232 };
  pod.set(edit("paused", recent));
  notify(file);
  notify(file);
  opening.resolve(old);
  await has("saved");
  expect(device.load()).toEqual(recent);
  expect(install).toHaveBeenCalledExactlyOnceWith(recent, false);
  expect(pod.read).toHaveBeenCalledTimes(2);
  expect(pod.write).not.toHaveBeenCalled();
});

it("checks a newer change received while the pod is replying to our write", async () => {
  const pod = bank();
  let notify!: (url: string) => void;
  const { device, install, has } = start(pod, () => ({
    ...account,
    subscribe(listener) {
      notify = listener;
      return () => {};
    },
  }));
  await has("empty");
  notify(`${root}music/preferences.json`);
  expect(pod.read).toHaveBeenCalledOnce();
  install.mockReturnValueOnce("busy");
  pod.write.mockImplementationOnce(async (change) => {
    pod.set(change);
    notify(file);
    const reply = pod.version() as QueueVersion;
    pod.set(edit("closed", null));
    notify(file);
    return reply;
  });
  device.save(queue);
  await has("changed");
  expect(device.getSnapshot().other).toEqual(edit("closed", null));
  expect(device.load()).toEqual(queue);
  device.takeSaved(device.getSnapshot());
  expect(device.load()).toBeUndefined();
  expect(pod.read).toHaveBeenCalledTimes(2);
  expect(pod.write).toHaveBeenCalledOnce();
});

it("does not overwrite another device after a late read, even when the user chooses an outdated offer", async () => {
  const pod = bank(edit("first"));
  const { device, has, install } = start(pod);
  device.save({ ...queue, elapsed: 10 });
  await has("changed");
  const choice = device.getSnapshot();
  expect(choice.other?.id).toBe("first");
  expect(pod.write).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
  pod.set(edit("second", null));
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(device.getSnapshot().other?.id).toBe("second"));
  device.takeSaved(choice);
  device.keepHere(choice);
  expect(install).not.toHaveBeenCalled();
  expect(pod.write).not.toHaveBeenCalled();
  device.takeSaved(device.getSnapshot());
  expect(install).toHaveBeenCalledExactlyOnceWith(null, true);
  expect(device.load()).toBeUndefined();
  expect(pod.write).not.toHaveBeenCalled();
});

it("offers the queue from another device without interrupting playback, including after a reload", async () => {
  const pod = bank(edit("first"));
  const { device, has, install } = start(pod);
  await has("saved");
  install.mockReturnValueOnce("busy");
  pod.set(edit("elsewhere", { ...queue, elapsed: 52 }));
  device.refresh();
  await has("changed");
  device.save({ ...queue, elapsed: 99 }, true);
  device.refresh();
  await vi.waitFor(() => expect(pod.read).toHaveBeenCalledTimes(3));
  expect(pod.write).not.toHaveBeenCalled();
  device.dispose();
  const again = start(pod);
  await again.has("changed");
  expect(again.install).not.toHaveBeenCalled();
  expect(again.device.load()?.elapsed).toBe(99);
  again.device.keepHere(again.device.getSnapshot());
  await again.has("saved");
  expect(pod.write).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    '"elsewhere"',
    expect.anything(),
  );
  expect(pod.version()?.change.queue?.elapsed).toBe(99);
});

it("rechecks a version conflict and never uses an old choice for a still newer queue", async () => {
  const pod = bank(edit("start"));
  const { device, install, has } = start(pod);
  await has("saved");
  pod.set(edit("other", null));
  device.clear();
  await has("changed");
  expect(device.getSnapshot().other?.id).toBe("other");
  pod.set(edit("later"));
  device.keepHere(device.getSnapshot());
  await has("changed");
  expect(pod.version()?.change.id).toBe("later");
  expect(device.getSnapshot().other?.id).toBe("later");
  device.takeSaved(device.getSnapshot());
  expect(install).toHaveBeenLastCalledWith(queue, true);
  expect(device.load()).toEqual(queue);
});

it("keeps the edit through a failed conflict check and an unchanged version, backing off on ticks", async () => {
  const pod = bank(edit("original"));
  const { device, has } = start(pod);
  await has("saved");
  pod.write.mockRejectedValueOnce(new QueueChanged()).mockRejectedValueOnce(new QueueChanged());
  pod.read.mockRejectedValueOnce(
    new StorageError("unauthenticated", { url: file, method: "GET", status: 401 }),
  );
  device.save({ ...queue, elapsed: 89 });
  await has("denied");
  device.save({ ...queue, elapsed: 93 }, true);
  expect(pod.write).toHaveBeenCalledOnce();
  device.refresh();
  await has("unavailable");
  expect(pod.version()?.change.queue?.elapsed).toBe(queue.elapsed);
  expect(device.load()?.elapsed).toBe(93);
  device.refresh();
  await has("saved");
  expect(pod.version()?.change.queue?.elapsed).toBe(93);
});

it("uses the newest edit queued behind a failed save and ignores a late failure after sign-out", async () => {
  const pod = bank();
  const { device, has } = start(pod);
  await has("empty");
  const dropped = Promise.withResolvers<QueueVersion>();
  pod.write.mockReturnValueOnce(dropped.promise);
  device.save(queue);
  device.save({ ...queue, elapsed: 123 });
  dropped.reject(new Error("offline"));
  await has("saved");
  expect(pod.version()?.change.queue?.elapsed).toBe(123);
  const late = Promise.withResolvers<QueueVersion>();
  pod.write.mockReturnValueOnce(late.promise);
  device.clear();
  device.signOut();
  late.reject(new Error("signed out"));
  await new Promise((resolve) => setImmediate(resolve));
  expect(device.load()).toBeUndefined();
  expect(pod.write).toHaveBeenCalledTimes(3);
});

it("drops a stale answer during conflict recovery and rechecks the latest version", async () => {
  const pod = bank(edit("original"));
  const { device, has } = start(pod);
  await has("saved");
  const checking = Promise.withResolvers<QueueVersion | null>();
  pod.read.mockReturnValueOnce(checking.promise);
  const earlier = pod.version();
  pod.set(edit("changed"));
  device.save({ ...queue, elapsed: 5 });
  await vi.waitFor(() => expect(pod.read).toHaveBeenCalledTimes(2));
  const latest = edit("closed", null);
  pod.set(latest);
  device.refresh();
  checking.resolve(earlier);
  await has("changed");
  expect(device.getSnapshot().other).toEqual(latest);
  expect(pod.write).toHaveBeenCalledOnce();
});

it("keeps an offline edit private and retries with the last observed version after reopening", async () => {
  const pod = bank(edit("start"));
  const { device, has } = start(pod);
  await has("saved");
  pod.write.mockRejectedValueOnce(new Error("no connection"));
  device.save({ ...queue, elapsed: 30 });
  await has("unavailable");
  expect(pod.version()?.change.id).toBe("start");
  device.dispose();
  const again = start(pod);
  await again.has("saved");
  expect(pod.write).toHaveBeenCalledTimes(2);
  expect(pod.version()?.change.queue?.elapsed).toBe(30);
  expect(again.install).not.toHaveBeenCalled();
});

it("acknowledges a lost reply and keeps any edits that came in during the write", async () => {
  const pod = bank(edit("start"));
  const { device, has } = start(pod);
  await has("saved");
  const lost = Promise.withResolvers<QueueVersion>();
  pod.write.mockImplementationOnce((change) => {
    pod.set(change);
    return lost.promise;
  });
  device.save({ ...queue, elapsed: 12 });
  const sent = pod.version()?.etag;
  device.save({ ...queue, elapsed: 14 }, true);
  lost.reject(new Error("reply lost"));
  await has("unavailable");
  window.dispatchEvent(new Event("online"));
  await has("saved");
  expect(pod.write).toHaveBeenCalledTimes(2);
  expect(pod.write.mock.calls[1]?.[1]).toBe(sent);
  expect(pod.version()?.change.queue?.elapsed).toBe(14);
  pod.write.mockImplementationOnce(async (change) => {
    pod.set(change);
    throw new Error("reply lost");
  });
  device.clear();
  await has("unavailable");
  device.refresh();
  await has("saved");
  expect(pod.write).toHaveBeenCalledTimes(3);
  expect(pod.version()?.change.queue).toBeNull();
});

it("orders writes and signs out without clearing the other device or caching a late reply", async () => {
  const pod = bank();
  const sent = Promise.withResolvers<QueueVersion>();
  pod.write.mockImplementationOnce((change) => {
    pod.set(change);
    return sent.promise;
  });
  const { device, has } = start(pod);
  const listener = vi.fn();
  const stop = device.subscribe(listener);
  device.save(queue);
  await has("saving");
  device.save({ ...queue, index: 1 });
  expect(pod.write).toHaveBeenCalledTimes(1);
  const first = pod.version() as QueueVersion;
  sent.resolve(first);
  await has("saved");
  expect(pod.write.mock.calls[1]?.[1]).toBe(first.etag);
  expect(pod.version()?.change.queue?.index).toBe(1);
  expect(listener).toHaveBeenCalled();
  stop();
  const late = Promise.withResolvers<QueueVersion>();
  pod.write.mockReturnValueOnce(late.promise);
  device.save({ ...queue, index: 0 });
  device.signOut();
  expect(pod.write.mock.calls[2]?.[2].aborted).toBe(true);
  late.resolve(first);
  device.clear();
  window.dispatchEvent(new Event("online"));
  await Promise.resolve();
  expect(device.load()).toBeUndefined();
  expect(localStorage.length).toBe(0);
  expect(pod.write).toHaveBeenCalledTimes(3);
  expect(pod.version()?.change.queue?.index).toBe(1);
});

it("will not resume or send anything after a switch to another account", async () => {
  const pod = bank(edit("start"));
  let session: PodSession = account;
  const { device, install } = start(pod, () => session);
  session = { ...account, webId: "https://other.test/#me" };
  await Promise.resolve();
  device.save(queue);
  device.refresh();
  expect(install).not.toHaveBeenCalled();
  expect(pod.write).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it("does not erase a queue whose song is missing, and can try the updated library", async () => {
  const pod = bank(edit("saved"));
  localStorage.setItem(queueKey(account), JSON.stringify(edit("saved")));
  const { device, install, has } = start(pod);
  install.mockReturnValueOnce("missing");
  await has("missing");
  expect(pod.write).not.toHaveBeenCalled();
  device.refresh();
  await has("saved");
  expect(install).toHaveBeenCalledTimes(2);
  expect(device.load()).toEqual(queue);
});

it("distinguishes denied access and a full pod from a dropped connection, preserving the queue", async () => {
  const pod = bank();
  queueMemory(account).save(queue);
  pod.read.mockRejectedValueOnce(
    new StorageError("forbidden", { url: file, method: "HEAD", status: 403 }),
  );
  const { device, has } = start(pod);
  await has("denied");
  expect(device.load()).toEqual(queue);
  expect(pod.write).not.toHaveBeenCalled();
  pod.read.mockRejectedValueOnce(
    new StorageError("server", { url: file, method: "GET", status: 503 }),
  );
  device.refresh();
  await has("unavailable");
  expect(device.load()).toEqual(queue);
  device.refresh();
  await has("empty");
  pod.write.mockRejectedValueOnce(
    new StorageError("insufficient-storage", { url: file, method: "PUT", status: 507 }),
  );
  const here = { ...queue, elapsed: 30 };
  device.save(here);
  await has("full");
  expect(device.load()).toEqual(here);
  device.refresh();
  await has("saved");
  expect(pod.version()?.change.queue).toEqual(here);
});

it("keeps a local queue until the pod is readable, private and understood", async () => {
  const pod = bank();
  queueMemory(account).save(queue);
  pod.read
    .mockRejectedValueOnce(new PrivateContainerError("Music"))
    .mockRejectedValueOnce(new UnknownQueue())
    .mockRejectedValueOnce(new Error("offline"));
  const { device, has } = start(pod);
  await has("private");
  expect(device.load()).toEqual(queue);
  device.refresh();
  await has("invalid");
  device.refresh();
  await has("unavailable");
  expect(pod.write).not.toHaveBeenCalled();
  device.refresh();
  await has("empty");
  expect(device.load()).toEqual(queue);
  device.save({ ...queue, elapsed: 2 });
  await has("saved");
  expect(pod.version()?.change.queue?.elapsed).toBe(2);
});

it("a late read in a second tab cannot erase the only offline copy of a queue", async () => {
  const pod = bank(edit("first"));
  const opening = Promise.withResolvers<QueueVersion | null>();
  pod.read.mockReturnValueOnce(opening.promise);
  const late = start(pod);
  const here = start(pod);
  await here.has("saved");
  pod.write.mockRejectedValueOnce(new TypeError("offline"));
  here.device.save({ ...queue, index: 1, elapsed: 21 });
  await here.has("unavailable");
  opening.resolve(pod.version());
  await late.has("saved");
  expect(queueMemory(account).load()).toMatchObject({ index: 1, elapsed: 21 });
  late.device.dispose();
  here.device.dispose();
  const again = start(pod);
  await again.has("saved");
  expect(pod.version()?.change.queue).toMatchObject({ index: 1, elapsed: 21 });
});

it("a late acknowledgement cannot discard a newer pending clear in another tab", async () => {
  const pod = bank(edit("first"));
  const here = start(pod);
  await here.has("saved");
  const saving = Promise.withResolvers<QueueVersion>();
  pod.write.mockImplementationOnce((change) => {
    pod.set(change);
    return saving.promise;
  });
  here.device.save({ ...queue, index: 1, elapsed: 21 });
  const saved = pod.version() as QueueVersion;
  const other = start(pod);
  await other.has("saved");
  pod.write.mockRejectedValueOnce(new TypeError("offline"));
  other.device.clear();
  await other.has("unavailable");
  saving.resolve(saved);
  await here.has("saved");
  expect(queueMemory(account).load()).toBeUndefined();
  here.device.dispose();
  other.device.dispose();
  const again = start(pod);
  await again.has("saved");
  expect(pod.version()?.change.queue).toBeNull();
});

it.each([
  "missing",
  "different",
  "same ID",
])("verifies the queue that actually arrived after a successful reply (%s)", async (failure) => {
  const { session, fetch } = await setup();
  const guarded = podQueue(() => ({
    ...session,
    fetch: async (input, init) => {
      if (String(input) === file && init?.method === "PUT") {
        if (failure === "missing")
          return new Response(null, { status: 201, headers: { etag: '"not-written"' } });
        const replacement = edit(failure === "same ID" ? "here" : "other", null);
        const response = await fetch(input, { ...init, body: JSON.stringify(replacement) });
        if (failure === "same ID") response.headers.delete("etag");
        return response;
      }
      return fetch(input, init);
    },
  }));
  await expect(guarded.write(edit("here"), null, signal)).rejects.toBeInstanceOf(QueueChanged);
});

it("rejects a stale choice when another client updates a queue in place", async () => {
  const pod = bank(edit("first"));
  const { device, has } = start(pod);
  await has("saved");
  pod.set(edit("other", null));
  device.save({ ...queue, elapsed: 2 });
  await has("changed");
  const choice = device.getSnapshot();
  expect(choice.other?.queue).toBeNull();
  const latest = edit("other", { ...queue, elapsed: 55 });
  pod.set(latest);
  device.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  device.keepHere(choice);
  expect(pod.version()?.change).toEqual(latest);
  expect(device.getSnapshot().other).toEqual(latest);
  device.takeSaved(device.getSnapshot());
  expect(device.load()?.elapsed).toBe(55);
});

it("does not take the same ID with a different queue for a lost save reply", async () => {
  const pod = bank(edit("first"));
  const { device, has } = start(pod);
  await has("saved");
  pod.write.mockImplementationOnce(async (change) => {
    pod.set(edit(change.id, null));
    throw new Error("lost reply");
  });
  device.save({ ...queue, elapsed: 42 });
  await has("unavailable");
  device.dispose();
  const again = start(pod);
  await new Promise((resolve) => setImmediate(resolve));
  expect(again.device.getSnapshot()).toMatchObject({ status: "changed", other: { queue: null } });
  expect(again.device.load()?.elapsed).toBe(42);
  expect(pod.write).toHaveBeenCalledOnce();
});

it("doesn't overwrite a changed base with an offline edit when the version changes but its ID is reused", async () => {
  const pod = bank(edit("first"));
  const { device, has } = start(pod);
  await has("saved");
  pod.write.mockRejectedValueOnce(new Error("offline"));
  device.save({ ...queue, elapsed: 42 });
  await has("unavailable");
  device.dispose();
  const latest = edit("first", null);
  pod.read.mockResolvedValueOnce({ change: latest, etag: '"changed"' });
  const again = start(pod);
  await new Promise((resolve) => setImmediate(resolve));
  expect(again.device.getSnapshot()).toEqual({ status: "changed", other: latest });
  expect(pod.write).toHaveBeenCalledOnce();
  expect(again.device.load()?.elapsed).toBe(42);
});

it.each([
  "cold start",
  "failed refresh",
  "open choice",
])("keeps the last confirmed queue version through %s", async (when) => {
  const pod = bank(edit("same-id"));
  let here = start(pod);
  await here.has("saved");
  const cleared = edit("same-id", null);
  const later = { change: cleared, etag: '"new-version"' };
  if (when === "failed refresh") {
    pod.read.mockRejectedValueOnce(new Error("offline"));
    here.device.refresh();
    await here.has("unavailable");
  }
  pod.read.mockResolvedValue(later);
  pod.write.mockImplementation(async (change, etag) => {
    if (etag !== later.etag) throw new QueueChanged();
    return { change, etag: '"overwritten"' };
  });
  if (when === "cold start") {
    here.device.dispose();
    here = start(pod);
  }
  if (when === "open choice") {
    here.install.mockReturnValueOnce("busy");
    here.device.refresh();
    await here.has("changed");
  }
  here.device.save({ ...queue, elapsed: 81 });
  here.device.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  expect(pod.write).not.toHaveBeenCalled();
  expect(here.device.getSnapshot()).toEqual({ status: "changed", other: cleared });
  expect(here.device.load()?.elapsed).toBe(81);
  here.device.takeSaved(here.device.getSnapshot());
  expect(here.device.load()).toBeUndefined();
});

it.each([
  "read",
  "write",
  "conflict",
])("lets the person sync again after a %s ignores the playback timeout", async (where) => {
  const pod = bank(edit("start"));
  const { device, has } = start(pod);
  await has("saved");
  const delayed = Promise.withResolvers<QueueVersion>();
  const limit = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  if (where === "write") pod.write.mockReturnValueOnce(delayed.promise);
  else pod.read.mockReturnValueOnce(delayed.promise);
  if (where === "conflict") pod.write.mockRejectedValueOnce(new QueueChanged());
  if (where === "read") device.refresh();
  else device.save({ ...queue, elapsed: 42 });
  await new Promise((resolve) => setImmediate(resolve));
  limit.abort();
  await new Promise((resolve) => setImmediate(resolve));
  expect(device.getSnapshot().status).toBe("unavailable");
  expect(device.load()?.elapsed).toBe(where === "read" ? 77 : 42);
  vi.restoreAllMocks();
  device.refresh();
  await has("saved");
  delayed.resolve({ change: edit("late", null), etag: '"late"' });
  await new Promise((resolve) => setImmediate(resolve));
  expect(device.getSnapshot().status).toBe("saved");
  expect(device.load()?.elapsed).toBe(where === "read" ? 77 : 42);
  expect(pod.version()?.change.queue).toEqual(device.load());
});

it("waits to say saved until the last playback tick has reached the pod", async () => {
  const pod = bank(edit("start"));
  const { device, has } = start(pod);
  await has("saved");
  vi.useFakeTimers();
  device.save({ ...queue, elapsed: 88 }, true);
  expect(device.getSnapshot().status).toBe("saving");
  expect(pod.write).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(device.getSnapshot().status).toBe("saved");
  expect(pod.version()?.change.queue?.elapsed).toBe(88);
  device.save({ ...queue, elapsed: 99 }, true);
  device.signOut();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(pod.write).toHaveBeenCalledOnce();
  expect(device.load()).toBeUndefined();
});

it.each([
  false,
  true,
])("checks the earlier send before resuming a later edit after a crash (changed: %s)", async (changed) => {
  const pod = bank(edit("start"));
  const { device, has } = start(pod);
  await has("saved");
  const lost = Promise.withResolvers<QueueVersion>();
  pod.write.mockImplementationOnce((change) => {
    pod.set(changed ? edit(change.id, null) : change);
    return lost.promise;
  });
  device.save({ ...queue, elapsed: 12 });
  device.save({ ...queue, elapsed: 14 }, true);
  device.dispose();
  lost.reject(new Error("lost reply"));
  const again = start(pod);
  await new Promise((resolve) => setImmediate(resolve));
  expect(again.device.getSnapshot().status).toBe(changed ? "changed" : "saved");
  expect(pod.write).toHaveBeenCalledTimes(changed ? 1 : 2);
  expect(again.device.load()?.elapsed).toBe(14);
  expect(pod.version()?.change.queue).toEqual(changed ? null : { ...queue, elapsed: 14 });
});
