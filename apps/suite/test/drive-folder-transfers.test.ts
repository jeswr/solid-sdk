// AUTHORED-BY Codex GPT-6
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { afterEach, expect, it, vi } from "vitest";
import { privateAcl } from "../src/apps/drive/lib/client/access";
import { createSolidDriveClient, DriveError } from "../src/apps/drive/lib/client/client";
import { commitHttp } from "../src/apps/drive/lib/client/commit";
import { containerVersions } from "../src/apps/drive/lib/client/container-versions";
import { restoreItems, trashItems } from "../src/apps/drive/lib/operations/operations";
import { accessCheck, wacView } from "../src/lib/wac-view";
import { OWNER, ROOT, turtle, wacPod } from "./drive-wac-pod";
import { ROOT as ACP_ROOT, ALICE, BOB, createWacPod, overAcp } from "./forms-pod";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("never borrows another guard's discovery when combining parent checks", async () => {
  const http = vi.fn<typeof fetch>();
  const folder = `${ROOT}drive/`;
  const remove = commitHttp({
    http,
    url: `${folder}item`,
    init: { method: "DELETE", headers: { "if-match": '"item"' } },
    verifyHeaders: () => undefined,
    policyGuards: [{ url: folder, etag: '"parent"' }],
    accessLinks: [{ url: folder, verifyHeaders: () => undefined }],
    error: (status, url) => new DriveError("missing-validator", status, url),
    response: async (response) => response,
  });
  await expect(remove).rejects.toMatchObject({ status: 428, url: folder });
  expect(http).not.toHaveBeenCalled();
});

it("advances only connected parent receipts, even when a later version repeats", () => {
  const versions = containerVersions(vi.fn<typeof fetch>(), () => () => undefined);
  versions.track(ROOT);
  const tag = (n: number) => `"${n}"`;
  const read = (n: number) => versions.current(ROOT, tag(n));
  for (let i = 0; i < 10_000; i++) versions.advance(ROOT, tag(i), tag(i + 1));
  versions.advance(ROOT, tag(-1), tag(-2));
  expect(read(0)).toBe(tag(10_000));
  expect(read(-1)).toBe(tag(-2));
  versions.advance(ROOT, tag(10_000), tag(-2));
  versions.advance(ROOT, tag(-2), tag(-3));
  expect([read(0), read(5000), read(10_000), read(-1)]).toEqual(Array(4).fill(tag(-3)));
  versions.advance(ROOT, tag(5000), tag(-4));
  expect(read(5000)).toBe(tag(-4));
  expect(read(0)).toBe(tag(-3));
});

async function acpPod() {
  const f = createWacPod();
  await f.ready;
  const send = f.session().fetch;
  const fetch = overAcp(async (input, init) => {
    const response = await send(input, init);
    // Like drive-acp-shared-meanwhile, model a server returning the receipt
    // with the PUT. Computing its own ETag is internal to the test server.
    if (response.ok && init?.method === "PUT") {
      const saved = await f.pod.fetch(input, { method: "HEAD" });
      response.headers.set("etag", saved.headers.get("etag") as string);
    }
    return response;
  });
  return { pod: f.pod, fetch };
}

it.each([
  "new check",
  "write",
  "clock changed",
  "unrelated read",
] as const)("shares an ACP ancestor only within one check (%s)", async (boundary) => {
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  const { pod, fetch } = await acpPod();
  const parent = `${ACP_ROOT}drive/`;
  const child = `${parent}note.txt`;
  const write = async (file: string, shared = false) => {
    const data = privateAcl(file, ALICE);
    if (shared)
      for (const rule of new AclResource(data, DataFactory).authorizations) rule.agent.add(BOB);
    const answer = await pod.fetch(`${file}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await turtle(data),
    });
    expect(answer.ok).toBe(true);
  };
  await write(parent);
  await write(child);
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  const calls: string[] = [];
  const view = wacView(async (input, init) => {
    calls.push(String(input));
    return fetch(input, init);
  }, ACP_ROOT);
  const check = {};
  const read = async (file: string, group = check) => {
    const init = { cache: "no-store", redirect: "manual", [accessCheck]: group } as const;
    await view(file, { ...init, method: "HEAD" });
    const response = await view(`${file}.acl`, { ...init, headers: { accept: "text/turtle" } });
    expect(response.ok).toBe(true);
    return response.text();
  };
  const asked = () => calls.filter((url) => url === `${parent}.acr`).length;
  expect(await read(parent)).not.toContain(BOB);
  expect(await read(child)).not.toContain(BOB);
  expect(asked()).toBe(1);
  await write(parent, true);
  switch (boundary) {
    case "write":
      await view(child, { method: "PUT", body: "edited" });
      break;
    case "clock changed":
      vi.setSystemTime(Date.now() + 2_001);
      break;
    case "unrelated read":
      await view(`${child}.acl`, { method: "HEAD", cache: "no-store" });
      break;
  }
  expect(await read(child, boundary === "new check" ? {} : check)).toContain(BOB);
  expect(asked()).toBeGreaterThan(1);
});

/** Count at the HTTP transport, below the WAC view and the server compatibility
 * layer. Include unauthenticated checks above the storage root on ACP. */
async function setup(acp: boolean, size: number) {
  const root = acp ? ACP_ROOT : ROOT;
  const drive = `${root}drive/`;
  const source = `${drive}private/`;
  const target = `${drive}moved/`;
  const webId = acp ? ALICE : OWNER;
  const { pod, fetch } = acp ? await acpPod() : await wacPod();
  if (acp)
    await pod.fetch(`${source}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await turtle(privateAcl(source, webId)),
    });
  // wacPod already has one file in private/.
  for (let i = acp ? 0 : 1; i < size; i++)
    await pod.fetch(`${source}f${i}.txt`, {
      method: "PUT",
      body: `file ${i}`,
      headers: { "content-type": "text/plain" },
    });
  const calls: string[] = [];
  vi.stubGlobal("fetch", async () => {
    calls.push("public");
    return new Response(null, { status: 401 });
  });
  const client = createSolidDriveClient({
    storageUrl: root,
    webId,
    fetch: async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      const answer = await fetch(input, init);
      await after?.(String(input), init?.method ?? "GET", answer);
      return answer;
    },
  });
  let after: ((url: string, method: string, answer: Response) => Promise<void>) | undefined;
  return {
    client,
    source,
    target,
    webId,
    drive,
    calls,
    pod,
    intercept: (work: NonNullable<typeof after>) => {
      after = work;
    },
  };
}

async function measure(acp: boolean, size: number) {
  const { client, source, target, webId, drive, calls, pod } = await setup(acp, size);
  const used = (from: string) => {
    const requests = calls.splice(0);
    const removals = requests.flatMap((call, i) =>
      call.startsWith(`DELETE ${from}`) && !call.endsWith("/") ? [i] : [],
    );
    expect(removals).toHaveLength(size);
    // In addition to the full-operation limits, bound every individual
    // proof after the first file, including the following DELETE.
    const gap = Math.max(...removals.slice(1).map((at, i) => at - (removals[i] as number)));
    expect(gap, `Requests between file deletions from ${from}`).toBeLessThanOrEqual(acp ? 25 : 14);
    return requests.length;
  };
  const moved = await client.move(source, target, { kind: "confirm-move" });
  expect(moved.tree).toHaveLength(size + 1);
  expect(pod.has(source)).toBe(false);
  const move = used(source);
  const deletion = await trashItems(client, drive, [await client.stat(target)], { webId });
  expect(deletion.failed).toEqual([]);
  expect(deletion.done).toHaveLength(1);
  expect(pod.has(target)).toBe(false);
  const trash = used(target);
  const recovery = await restoreItems(client, drive, deletion.done);
  expect(recovery.failed).toEqual([]);
  expect(recovery.done).toHaveLength(1);
  expect(pod.has(target)).toBe(true);
  const restore = used(deletion.done[0]?.url as string);
  expect(await client.list(target)).toHaveLength(size);
  return { move, trash, restore };
}

it.each([
  "WAC",
  "ACP",
])("keeps folder requests linear on %s at 5, 20 and 50 files", async (model) => {
  // Compare like with like. A timer-driven index renewal on a busy test
  // runner is not file work. Sleep and renewal have separate fault tests.
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const acp = model === "ACP";
  const five = await measure(acp, 5);
  const twenty = await measure(acp, 20);
  const fifty = await measure(acp, 50);
  // Count everything, including the protected placeholders and archive.
  // The separate bound above catches any sibling work in the delete loop.
  const limit = acp
    ? { move: 3300, trash: 8650, restore: 7150 }
    : { move: 2200, trash: 3750, restore: 3400 };
  for (const operation of ["move", "trash", "restore"] as const) {
    const first = twenty[operation] - five[operation];
    const next = fifty[operation] - twenty[operation];
    const detail = `${operation} on ${model}: ${five[operation]}, ${twenty[operation]}, ${fifty[operation]}`;
    expect(first, detail).toBeGreaterThan(0);
    // Twice as many extra files should add twice the requests. Allow
    // a small fixed number of requests for additional groups of reads.
    expect(next, detail).toBeLessThanOrEqual(2 * first + 15);
    expect(fifty[operation], detail).toBeLessThanOrEqual(limit[operation]);
  }
}, 180_000);

it.each([
  "grant",
  "link",
  "refusal",
] as const)("rechecks the ACP ancestors of the second file after a %s change", async (fault) => {
  const { client, source, target, drive, calls, pod, intercept } = await setup(true, 3);
  let between = 0;
  intercept(async (url, method, response) => {
    if (method === "DELETE" && url === `${source}f0.txt` && response.ok) {
      between = calls.length;
      if (fault === "grant") {
        const updated = privateAcl(drive, ALICE);
        for (const rule of new AclResource(updated, DataFactory).authorizations)
          rule.agent.add(BOB);
        await pod.fetch(`${drive}.acl`, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body: await turtle(updated),
        });
      }
    }
    if (!between) return;
    if (fault === "link" && url === drive && method === "HEAD")
      response.headers.set("link", `<${drive}another.acr>; rel="acl"`);
    if (fault === "refusal" && url === `${drive}.acr`) throw new Error("Access refused");
  });
  await expect(client.move(source, target, { kind: "confirm-move" })).rejects.toMatchObject({
    kind: "partial-failure",
    deletedSources: [`${source}f0.txt`],
  });
  expect(between).toBeGreaterThan(0);
  expect(calls.slice(between)).toContain(`GET ${drive}.acr`);
  expect(calls.slice(between).some((call) => call.startsWith(`DELETE ${source}`))).toBe(false);
  expect(await (await pod.fetch(`${source}f1.txt`)).text()).toBe("file 1");
  expect(await (await pod.fetch(`${source}f2.txt`)).text()).toBe("file 2");
});

it.each([
  false,
  true,
])("reads independent siblings together and drains a failed batch (failure %s)", async (fail) => {
  const { client, source, target, calls, intercept, pod } = await setup(false, 12);
  let reading = 0;
  let peak = 0;
  let pendingAtWrite = 0;
  intercept(async (url, method) => {
    if (method === "PUT" || method === "DELETE") pendingAtWrite += reading;
    if (method !== "GET" || !url.startsWith(source) || !url.endsWith(".txt")) return;
    peak = Math.max(peak, ++reading);
    try {
      if (fail && url === `${source}f1.txt`) throw new Error("Lost the file");
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      --reading;
    }
  });
  const rules: { stage: string; done: number; total?: number }[] = [];
  const moved = client.move(
    source,
    target,
    { kind: "confirm-move" },
    {
      watch: { onStage: (event) => rules.push(event) },
    },
  );
  if (fail) {
    await expect(moved).rejects.toThrow("Lost the file");
    expect(pod.has(source)).toBe(true);
    expect(calls.some((call) => /^(PUT|DELETE) /.test(call))).toBe(false);
  } else {
    expect((await moved).tree).toHaveLength(13);
    expect(pod.has(source)).toBe(false);
    for (const stage of ["sharing", "confirming-sharing"]) {
      const progress = rules.filter((event) => event.stage === stage);
      expect(progress.length).toBeGreaterThan(1);
      expect(progress[0]?.done).toBeLessThan(progress[0]?.total as number);
      expect(progress.at(-1)?.done).toBe(progress.at(-1)?.total);
    }
  }
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(8);
  expect(reading).toBe(0);
  expect(pendingAtWrite).toBe(0);
});
