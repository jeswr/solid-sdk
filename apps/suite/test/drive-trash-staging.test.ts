// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { trashItems } from "../src/apps/drive/lib/operations/operations";
import { aclBody, DRIVE, OWNER, PRIVATE, ROOT, wacPod } from "./drive-wac-pod";

const trash = `${DRIVE}.trash/`;
const source = `${PRIVATE}secret`;
const archive = "/.access.json";
const copy = "/secret";

async function fixture() {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const item = await client.stat(source);
  const move = () => trashItems(client, DRIVE, [item], { webId: OWNER });
  const kept = async () => {
    expect(pod.calls).not.toContainEqual({ method: "DELETE", url: source });
    expect(await (await pod.pod.fetch(source)).text()).toBe("secret contents");
  };
  return { ...pod, client, move, kept };
}

it("secures the slot first, then prepares both empty siblings together and fills the archive first", async () => {
  const f = await fixture();
  const placeholders: string[] = [];
  const filled: string[] = [];
  const secured: string[] = [];
  let answer!: () => void;
  const started = new Promise<void>((resolve) => {
    answer = resolve;
  });
  f.intercept(async (url, init) => {
    if (init?.method !== "PUT" || !url.startsWith(trash)) return;
    if (url.endsWith(".policy")) secured.push(url);
    if (!url.endsWith(archive) && !url.endsWith(copy)) return;
    const headers = new Headers(init.headers);
    if (init.body === "") {
      expect(headers.get("if-none-match")).toBe("*");
      expect(secured).toContain(`${new URL(".", url).href}.policy`);
      placeholders.push(url);
      if (placeholders.length === 2) answer();
      await started;
    } else {
      expect(headers.has("if-match")).toBe(true);
      expect(placeholders).toHaveLength(2);
      for (const sibling of placeholders) expect(secured).toContain(`${sibling}.policy`);
      filled.push(url);
    }
  });
  const result = await f.move();
  expect(result.failed).toEqual([]);
  expect(result.done).toHaveLength(1);
  const destination = result.done[0]?.url as string;
  const receipt = new URL(".access.json", destination).href;
  expect(filled).toEqual([receipt, destination]);
  expect(await (await f.pod.fetch(destination)).text()).toBe("secret contents");
  expect((await f.anonymous(receipt)).status).toBe(403);
  expect((await f.anonymous(destination)).status).toBe(403);
});

it.each(
  [archive, copy].flatMap((name) =>
    ["empty file", "ACL", "ACL check", "payload", "payload check"].map((step) => ({ name, step })),
  ),
)("keeps the original when $name fails at $step", async ({ name, step }) => {
  const f = await fixture();
  const payloads: string[] = [];
  let policySent = false;
  let refused = false;
  f.intercept(async (url, init) => {
    if (!url.startsWith(trash)) return;
    const put = init?.method === "PUT";
    const policy = url.endsWith(`${name}.policy`);
    const file = url.endsWith(name);
    if (put && init.body && (url.endsWith(copy) || url.endsWith(archive))) payloads.push(url);
    if (policy && put) policySent = true;
    if (refused) return;
    if (
      (step === "empty file" && file && put && init.body === "") ||
      (step === "ACL" && policy && put) ||
      (step === "ACL check" && policy && policySent && !put) ||
      (step === "payload" && file && put && init.body) ||
      (step === "payload check" && file && init?.method === "HEAD" && payloads.includes(url))
    ) {
      refused = true;
      return new Response(null, { status: 403 });
    }
  });
  const result = await f.move();
  expect(refused).toBe(true);
  expect(result.failed).toHaveLength(1);
  expect(result.done).toEqual([]);
  if (name === archive || !step.startsWith("payload"))
    expect(payloads.some((url) => url.endsWith(copy))).toBe(false);
  if (!step.startsWith("payload")) expect(payloads).toEqual([]);
  await f.kept();
});

it("refuses a change to the permission archive's own rules while checking the copy", async () => {
  const f = await fixture();
  let stored = "";
  let changed = false;
  f.intercept(async (url, init) => {
    if (url.endsWith(archive) && init?.method === "PUT" && init.body) stored = url;
    if (stored && url.endsWith(copy) && init?.method === "PUT" && init.body) {
      f.policies.set(`${stored}.policy`, await aclBody(stored, true));
      changed = true;
    }
  });
  const result = await f.move();
  expect(changed).toBe(true);
  expect(result.failed).toHaveLength(1);
  await f.kept();
});

it("refuses a demo access response for the archive of a protected file", async () => {
  const f = await fixture();
  f.after(async (url, method, response) => {
    if (url.endsWith(archive) && method === "HEAD")
      response.headers.set("x-solid-demo-access-control", "none");
    return response;
  });
  const result = await f.move();
  expect(result.failed).toHaveLength(1);
  expect(f.calls.some(({ url, method }) => method === "PUT" && url.endsWith(archive))).toBe(false);
  await f.kept();
});

it("never takes a file named like the policy archive for its own archive", async () => {
  const f = await fixture();
  const url = `${PRIVATE}.access.json`;
  await f.pod.fetch(url, { method: "PUT", body: "personal data" });
  const result = await trashItems(f.client, DRIVE, [await f.client.stat(url)], { webId: OWNER });
  expect(result.failed).toHaveLength(1);
  expect(await (await f.pod.fetch(url)).text()).toBe("personal data");
  expect(f.calls.some(({ url, method }) => method === "PUT" && url.endsWith(archive))).toBe(false);
});

it.each([
  archive,
  copy,
])("keeps an unanswered empty %s private and pending, never a replacement for the original", async (name) => {
  const f = await fixture();
  let unresolved = "";
  f.after(async (url, method, response) => {
    if (!unresolved && url.startsWith(trash) && url.endsWith(name) && method === "PUT") {
      unresolved = url;
      throw new TypeError("response lost");
    }
    return response;
  });
  expect((await f.move()).failed).toHaveLength(1);
  expect(unresolved).not.toBe("");
  expect(f.pod.has(unresolved)).toBe(true);
  expect((await f.anonymous(unresolved)).status).toBe(403);
  expect(await (await f.pod.fetch(unresolved)).text()).toBe("");
  await expect(f.client.read(unresolved)).rejects.toMatchObject({
    kind: "private-access-unavailable",
  });
  await f.kept();
});

it.each([
  archive,
  copy,
])("keeps the original if the empty %s cannot be cleaned up after its sibling fails", async (name) => {
  const f = await fixture();
  let retained = "";
  const other = name === archive ? copy : archive;
  f.intercept(async (url, init) => {
    if (!url.startsWith(trash)) return;
    if (url.endsWith(other) && init?.method === "PUT") return new Response(null, { status: 403 });
    if (url.endsWith(name) && init?.method === "DELETE") {
      retained = url;
      return new Response(null, { status: 403 });
    }
  });
  const result = await f.move();
  expect(result.done).toEqual([]);
  expect(result.failed).toHaveLength(1);
  expect(retained).not.toBe("");
  expect((await f.anonymous(retained)).status).toBe(403);
  expect(await (await f.pod.fetch(retained)).text()).toBe("");
  await f.kept();
});
