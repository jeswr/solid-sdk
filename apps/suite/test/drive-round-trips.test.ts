// AUTHORED-BY Claude Opus 5.6
// On a distant server a wait is made of round trips in a row, so Drive's checks are counted here
// in rounds: a request that starts only after others have answered begins a new round.
import { expect, it } from "vitest";
import { accessControl, bindAccess } from "../src/apps/drive/lib/client/access";
import {
  createSolidDriveClient,
  discoverContentTargets,
} from "../src/apps/drive/lib/client/client";
import { rdfPod } from "./drive-rdf-pod";
import { DRIVE, OWNER, PRIVATE, PUBLIC, ROOT } from "./drive-wac-pod";

/** Answer requests only once the caller has asked for everything it can, and count how often. */
function inRounds(fetchImpl: typeof fetch) {
  const waiting: (() => void)[] = [];
  const state = { rounds: 0, requests: [] as string[], failing: "" };
  let running = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (running) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (running || !waiting.length) return;
      state.rounds++;
      running = waiting.length;
      for (const go of waiting.splice(0)) go();
    }, 20);
  };
  const counted: typeof fetch = async (input, init) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    state.requests.push(key);
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
      flush();
    });
    try {
      return key === state.failing
        ? new Response(null, { status: 403 })
        : await fetchImpl(input, init);
    } finally {
      running--;
      flush();
    }
  };
  return { fetch: counted, state };
}

it("looks at a whole pod in one round for each level of folders, not one for each item", async () => {
  const f = await rdfPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: f.fetch, webId: OWNER });
  const files = ["a", "b", "c", "d", "e"].map((name) => `${PUBLIC}${name}.txt`);
  for (const url of files)
    await client.write(
      url,
      "text",
      { contentType: "text/plain", ifNoneMatch: "*" },
      { kind: "protect-ancestors" },
    );
  const { fetch, state } = inRounds(f.fetch);
  await discoverContentTargets(fetch, ROOT, accessControl(fetch, ROOT), [`${DRIVE}new/`]);
  // The storage, its listing, Drive's folder, the folders in it, and their files.
  expect(state.rounds).toBe(5);
  for (const url of files) expect(state.requests).toContain(`HEAD ${url}`);
  for (const url of [ROOT, DRIVE, PUBLIC])
    expect(state.requests).toEqual(expect.arrayContaining([`HEAD ${url}`, `GET ${url}`]));

  // One item that cannot be checked still stops the write, wherever it is.
  for (const url of files) {
    state.failing = `HEAD ${url}`;
    await expect(
      discoverContentTargets(fetch, ROOT, accessControl(fetch, ROOT), [`${DRIVE}new/`]),
    ).rejects.toThrow("could not discover the storage's access-control resources");
  }
});

it("refuses a folder whose listing names a different access document than its discovery", async () => {
  const f = await rdfPod();
  f.after(async (url, method, response) => {
    if (url === PUBLIC && method === "GET")
      response.headers.set("link", `<${PUBLIC}other.policy>; rel="acl"`);
    return response;
  });
  await expect(
    discoverContentTargets(f.fetch, ROOT, accessControl(f.fetch, ROOT), [`${DRIVE}new/`]),
  ).rejects.toMatchObject({ cause: { kind: "private-access-unavailable" } });
});

it("leaves no access read behind when one end of a transfer fails", async () => {
  const f = await rdfPod();
  const from = `${PUBLIC}placeholder`;
  let checking = false;
  let running = 0;
  const http: typeof fetch = async (input, init) => {
    if (checking && String(input) === from) return new Response(null, { status: 403 });
    running++;
    if (checking) await new Promise((resolve) => setTimeout(resolve, 10));
    try {
      return await f.fetch(input, init);
    } finally {
      running--;
    }
  };
  const binding = await bindAccess(accessControl(http, ROOT), from, PRIVATE);
  checking = true;
  await expect(binding.recheck()).rejects.toThrow();
  expect(running).toBe(0);
});

it("checks one resource's access once per recheck, and both ends of a transfer together", async () => {
  const f = await rdfPod();
  const { fetch, state } = inRounds(f.fetch);
  const access = accessControl(fetch, ROOT);
  const measure = async (work: () => Promise<unknown>) => {
    state.rounds = 0;
    state.requests.length = 0;
    await work();
    return state.rounds;
  };
  const file = `${PUBLIC}placeholder`;
  const one = await bindAccess(access, file, file, true);
  const alone = await measure(() => one.recheck());
  expect(state.requests.filter((request) => request === `HEAD ${file}`)).toHaveLength(1);
  const both = await bindAccess(access, PUBLIC, file);
  expect(await measure(() => both.recheck())).toBeLessThanOrEqual(alone + 2);

  // Every recheck reads the server again, so a policy that changed in between is still caught.
  f.policies.set(`${PUBLIC}.policy`, f.policies.get(`${DRIVE}private/.policy`) as string);
  await expect(one.recheck()).rejects.toThrow();
  await expect(both.recheck()).rejects.toThrow();
});

// Only a race between two writers used to reach this refusal, and the timing above removed it.
it("does not merge into a folder that someone else filled as it was created", async () => {
  const f = await rdfPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: f.fetch, webId: OWNER });
  const to = `${PUBLIC}merged/`;
  f.after(async (url, method, response) => {
    if (url !== to || method !== "GET" || !response.ok) return response;
    // A server whose folder validator does not change with its members.
    const members = `<${to}> <http://www.w3.org/ns/ldp#contains> <${to}theirs.txt> .`;
    return new Response(members, { status: response.status, headers: response.headers });
  });
  f.calls.length = 0;
  await expect(
    client.mergeContainer(PUBLIC, to, { kind: "preserve-source" }),
  ).rejects.toMatchObject({ kind: "conflict", status: 409, url: to });
  expect(f.calls.filter(({ url, method }) => url === to && method === "PUT")).toHaveLength(1);
  expect(f.calls).not.toContainEqual({ url: to, method: "DELETE" });
});
