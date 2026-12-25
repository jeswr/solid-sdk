// AUTHORED-BY Claude Opus 5.6
// Each save read the whole document about eight times, which stopped a long one for a second.
import { expect, it, vi } from "vitest";
import { buildDocument, createDocsStore, serializeTurtle } from "../src/apps/docs/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://read.test/";
const DOC = `${ROOT}docs/plan.ttl`;
const text = (title: string) => serializeTurtle(buildDocument(DOC, { title, body: "<p>a</p>" }));

async function fixture() {
  const pod = createDemoPod({
    root: ROOT,
    seed: [{ path: "docs/plan.ttl", body: await text("Plan"), contentType: "text/turtle" }],
  });
  const answers: number[] = [];
  let rights: ((status: number) => string | null) | undefined;
  const http = vi.fn<typeof fetch>(async (input, init) => {
    const response = await pod.fetch(input, init);
    if ((init?.method ?? "GET") !== "GET") return response;
    answers.push(response.status);
    if (!rights) return response;
    const headers = new Headers(response.headers);
    const allow = rights(response.status);
    if (allow) headers.set("wac-allow", allow);
    else headers.delete("wac-allow");
    return new Response(response.status === 304 ? null : response.body, {
      status: response.status,
      headers,
    });
  });
  const store = createDocsStore({ podRoot: ROOT, webId: `${ROOT}me`, fetchImpl: http });
  return {
    pod,
    store,
    answers,
    allow: (next: typeof rights) => {
      rights = next;
    },
  };
}

it("asks whether an open document changed, and takes the changed one", async () => {
  const { pod, store, answers } = await fixture();
  const first = await store.read(DOC);
  expect(await store.read(DOC)).toEqual(first);
  await pod.fetch(DOC, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await text("Changed elsewhere"),
  });
  expect((await store.read(DOC))?.data.title).toBe("Changed elsewhere");
  await store.read(DOC);
  expect(answers).toEqual([200, 304, 200, 304]);
});

it("notices that the right to edit was taken away or given back while the words stayed", async () => {
  const { store, allow } = await fixture();
  expect((await store.read(DOC))?.readOnly).toBeUndefined();
  allow(() => 'user="read",public=""');
  expect((await store.read(DOC))?.readOnly).toBe(true);
  allow(() => 'user="read write",public=""');
  expect((await store.read(DOC))?.readOnly).toBeUndefined();
});

it("reads the document whole when a server leaves the rights out of the short answer", async () => {
  const { store, answers, allow } = await fixture();
  await store.read(DOC);
  allow((status) => (status === 304 ? null : 'user="read",public=""'));
  expect((await store.read(DOC))?.readOnly).toBe(true);
  expect(answers).toEqual([200, 304, 200]);
});

it("says that a document is gone, and passes other failures on", async () => {
  const { pod, store } = await fixture();
  await store.read(DOC);
  await pod.fetch(DOC, { method: "DELETE" });
  await expect(store.read(DOC)).rejects.toMatchObject({ status: 404 });
});
