// AUTHORED-BY Claude Opus 5.6
/**
 * A long report's text is one value of more than 1 MB, the usual limit for reading one. Bringing it
 * back to a new address has to rewrite it. It was taken for some other file and moved unchanged:
 * Trash said "Restored", and the document could never be opened again.
 */
import { expect, it } from "vitest";
import { deleteDocument, restoreDocument } from "../src/apps/docs/editor/operations";
import { buildDocument, createDocsStore, serializeTurtle } from "../src/apps/docs/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const ROOT = "https://docs-trash.test/alice/";
const DOC = `${ROOT}docs/report.ttl`;
const TREE = `${ROOT}docs/report/`;
const body = `<p>${"The ferry left on time. ".repeat(55_000)}</p>`;

it.each([
  ["its own address", false, DOC],
  ["a new address when its own is taken", true, `${ROOT}docs/report%20(restored).ttl`],
])("restores a document of over 1 MB to %s", async (_, taken, expected) => {
  expect(body.length).toBeGreaterThan(1024 * 1024);
  const text = await serializeTurtle(
    buildDocument(DOC, { title: "Report", body, updateLog: `${TREE}updates/` }),
  );
  const pod = createDemoPod({
    root: ROOT,
    seed: [
      { path: "docs/report.ttl", body: text, contentType: "text/turtle" },
      { path: "docs/report/assets/a.png", body: "image", contentType: "image/png" },
    ],
  });
  const session = { storageUrl: ROOT, webId: `${ROOT}profile#me`, fetch: pod.fetch } as PodSession;
  const trashed = await deleteDocument(DOC, session);
  expect(trashed.failed).toEqual([]);
  if (taken)
    await pod.fetch(DOC, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTurtle(buildDocument(DOC, { title: "Another" })),
    });
  const restored = await restoreDocument(trashed.done, session);
  expect(restored.failed).toEqual([]);
  const store = createDocsStore({ podRoot: ROOT, webId: session.webId, fetchImpl: pod.fetch });
  expect((await store.read(expected))?.data.body).toBe(body);
});
