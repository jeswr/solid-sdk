// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { availableForms } from "../src/apps/forms/lib/data/browse";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { buildForm } from "../src/apps/forms/lib/templates";
import { BOB, createWacPod, ROOT } from "./forms-pod";

beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

async function setup() {
  const pod = createWacPod();
  await pod.ready;
  const session = pod.session();
  return { ...pod, session };
}
const form = (label: string) =>
  buildForm("https://example.org/new.ttl#form", { label }, [["text", "What would you like?"]]);
it("leaves storage untouched where the person has never used Forms", async () => {
  const { session, requests } = await setup();
  expect(await availableForms(session)).toEqual({ forms: [], incomplete: false });
  // The SDK probes the storage root once with OPTIONS when the account is cold.
  expect(
    requests
      .filter(({ method }) => method !== "HEAD" && method !== "GET")
      .map(({ method, url }) => ({ method, url })),
  ).toEqual([{ method: "OPTIONS", url: ROOT }]);
});
it("offers only forms already taking answers from anyone, with no writes or reads of marks or answers", async () => {
  const { session, requests } = await setup();
  const { store, access } = await openForms(session);
  const made = await store.create(form("Suggestions"));
  const quiz = await store.create({ ...form("A quick quiz"), quiz: { shown: false } });
  const closed = await store.create(form("Closed"));
  const invite = await store.create(form("By invitation"));
  const old = await store.create({ ...form("Completed"), closes: "2001-02-03" });
  const deleted = await store.create({ ...form("Removed"), deleted: new Date().toISOString() });
  await store.create(form("Draft"));
  const all = { kind: "anyone" } as const;
  for (const entry of [made, old, closed, quiz, deleted]) await access.open(entry.model.shape, all);
  await access.close(closed.model.shape);
  await access.open(invite.model.shape, { kind: "people", webIds: [BOB] });
  requests.length = 0;
  expect(await availableForms(session)).toEqual({
    forms: [
      { label: "A quick quiz", shape: quiz.model.shape },
      { label: "Suggestions", shape: made.model.shape },
    ],
    incomplete: false,
  });
  expect(requests.filter(({ method }) => !["GET", "HEAD"].includes(method))).toEqual([]);
  expect(
    requests.filter(({ url }) => url.includes("/marks/") || /-answers\/[^.]/.test(url)),
  ).toEqual([]);
  expect(
    requests
      .filter(({ url }) => url === invite.url || url === closed.url)
      .every(({ method }) => method === "HEAD"),
  ).toBe(true);
});

it("reports unavailable documents separately while keeping the rest of the list", async () => {
  const { session, requests, pod } = await setup();
  const { store, access } = await openForms(session);
  const broken = await store.create(form("One"));
  const kept = await store.create(form("Two"));
  for (const entry of [broken, kept]) await access.open(entry.model.shape, { kind: "anyone" });
  await pod.fetch(broken.url, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "unavailable",
  });
  requests.length = 0;
  const listed = await availableForms(session);
  expect(listed.incomplete).toBe(true);
  expect(listed.forms).toEqual([{ shape: kept.model.shape, label: "Two" }]);
  expect(
    requests.filter(({ url }) => !url.startsWith(ROOT)).map(({ method, url }) => ({ method, url })),
  ).toEqual([]);
});
it("can try again after the forms folder could not be listed", async () => {
  const { session } = await setup();
  const fetch: typeof globalThis.fetch = async (input, init) =>
    String(input) === `${ROOT}forms/`
      ? new Response(null, { status: 503 })
      : session.fetch(input, init);
  await expect(availableForms({ ...session, fetch })).rejects.toThrow();
});

it("lists a form with a blank title while leaving unrelated documents out", async () => {
  const { session, pod } = await setup();
  const { store, access } = await openForms(session);
  const made = await store.create(form("  "));
  await access.open(made.model.shape, { kind: "anyone" });
  await pod.fetch(`${store.formsFolder}notes.txt`, { method: "PUT", body: "unrelated" });
  expect(await availableForms(session)).toEqual({
    forms: [{ label: "Untitled form", shape: made.model.shape }],
    incomplete: false,
  });
});
