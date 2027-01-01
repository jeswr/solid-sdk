// AUTHORED-BY GPT-6.3 Astra
import { buildDocument, parseDocument } from "@jeswr/solid-docs/document";
import { docContainerUrls } from "@jeswr/solid-docs/layout";
import { afterEach, expect, it, vi } from "vitest";
import { serializeTurtle } from "@/apps/docs/lib/model/rdf-io";
import {
  applyDocumentSharing,
  loadDocumentSharing,
} from "@/apps/docs/lib/sharing/document-sharing";
import { listDocuments } from "@/apps/drive/lib/documents/documents";
import { applyToDocuments, folderDocuments } from "@/apps/drive/lib/documents/folder-sharing";
import { placeDocument } from "@/apps/drive/lib/documents/shortcuts";
import { placementRetries, retryEntries } from "@/apps/drive/state/folder-retries";
import { placeNewDocument } from "@/apps/drive/state/place-new";
import {
  closePlacement,
  currentPlacement,
  updatePlacementTitle,
} from "@/apps/drive/state/placement-offers";
import { sharePlacement } from "@/apps/drive/state/share-placement";
import { createSheetStorage } from "@/apps/sheets/lib/model";
import { connectSlides } from "@/apps/slides/lib/data/connect";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/types";
import { brief, signal, story, viewer, webId } from "./drive-folder-pod";

let account: PodSession | undefined;
afterEach(() => {
  const offer = account && currentPlacement(account);
  if (offer) closePlacement(offer);
  account = undefined;
});

async function fixture() {
  const env = await story();
  const { client, session, grant, folder, writes, role } = env;
  account = session;
  const file = await client.readRdf(brief);
  const original = file && parseDocument(brief, file.dataset);
  if (!original?.instanceId || original.creator !== session.webId)
    throw new Error("Missing identity");
  const layout = docContainerUrls(brief);
  const replace = async (instanceId: string | undefined, creator = session.webId) => {
    const body = await serializeTurtle(
      buildDocument(brief, {
        ...layout,
        instanceId,
        creator,
        title: "A different plan",
        body: "Only for me",
      }),
    );
    const response = await session.fetch(brief, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body,
    });
    expect(response.ok).toBe(true);
    writes.length = 0;
  };
  const privateDocument = async () => {
    expect(await role(brief)).toBeUndefined();
    expect(await role(layout.container)).toBeUndefined();
    expect(writes).toEqual([]);
  };
  await grant("viewer");
  writes.length = 0;
  return { ...env, original, replace, privateDocument, layout, folder };
}

it.each([
  "replacement",
  "different creator",
  "unknown identity",
])("shares only the document selected on first save (%s)", async (kind) => {
  const { session, folder, original, replace, privateDocument } = await fixture();
  await placeNewDocument(session, encodeRef(folder), brief, original.title);
  await vi.waitFor(() => expect(currentPlacement(session)).toBeDefined());
  const offer = currentPlacement(session);
  if (!offer) throw new Error("Missing offer");
  if (kind === "different creator") await replace(original.instanceId, webId);
  else await replace(kind === "replacement" ? "replacement" : undefined);
  await sharePlacement(session, offer, new Set([webId]), false);
  await privateDocument();
  expect(currentPlacement(session)?.retry?.[0]?.documents).toEqual(offer.documents);
});

it("keeps the original document identity through a folder retry in a new tab", async () => {
  const { client, session, folder, replace, privateDocument } = await fixture();
  await placeDocument(client, folder, { url: brief });
  const documents = await folderDocuments(client, folder);
  const entries = JSON.parse(JSON.stringify(retryEntries([{ change: viewer, documents }])));
  const [retried] = placementRetries({ ...session }, folder, entries);
  if (!retried) throw new Error("Missing retry");
  await replace("replacement");
  const result = await applyToDocuments(session, client, folder, retried, signal());
  await privateDocument();
  expect(result.failed).toEqual(retried.documents);
});

it("leaves a document alone when an earlier retry recorded only addresses", async () => {
  const { client, session, folder, privateDocument, writes } = await fixture();
  const { url: shortcut } = await placeDocument(client, folder, { url: brief });
  writes.length = 0;
  const [retry] = placementRetries(session, folder, [{ ...viewer, files: [[shortcut, brief]] }]);
  if (retry) await applyToDocuments(session, client, folder, retry, signal());
  await privateDocument();
});

it("checks the same instance immediately before writing a companion grant", async () => {
  const { client, session, folder, replace, privateDocument, layout } = await fixture();
  await placeDocument(client, folder, { url: brief });
  const documents = await folderDocuments(client, folder);
  let reads = 0;
  const raced = {
    ...session,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await session.fetch(input, init);
      // The access adapter checks the companion policy again as it prepares the write.
      if (
        String(input) === `${layout.container}.acl` &&
        (init?.method ?? "GET") === "GET" &&
        ++reads === 2
      )
        await replace("replacement");
      return response;
    },
  };
  const inviting = new Set<string>();
  const result = await applyToDocuments(
    raced,
    client,
    folder,
    { change: viewer, documents },
    signal(),
    inviting,
  );
  expect(reads).toBeGreaterThanOrEqual(2);
  await privateDocument();
  expect(result.failed).toEqual(documents);
  expect(result.unconfirmed).toEqual([brief]);
  expect(inviting.size).toBe(0);
});

it.each([
  "removed shortcut",
  "unreadable document",
])("explains an unconfirmed %s without inviting anyone", async (cause) => {
  const { client, session, folder, denied, privateDocument, writes } = await fixture();
  const { url } = await placeDocument(client, folder, { url: brief });
  const documents = await folderDocuments(client, folder);
  if (cause === "removed shortcut")
    expect((await session.fetch(url, { method: "DELETE" })).ok).toBe(true);
  else denied.add(`GET ${brief}`);
  writes.length = 0;
  const result = await applyToDocuments(
    session,
    client,
    folder,
    { change: viewer, documents },
    signal(),
  );
  denied.clear();
  await privateDocument();
  expect(result.unconfirmed).toEqual([brief]);
  expect(result.added).toEqual([]);
});

it.each([
  "notes",
  "sheets",
  "slides",
])("pins the %s item listed for a folder grant", async (app) => {
  const { client, session, folder, grant, run, writes, role } = await story();
  const item = (await listDocuments(client)).items.find((item) => item.app === app);
  if (!item) throw new Error("Missing item");
  const { url } = item;
  await placeDocument(client, folder, { url });
  const documents = await folderDocuments(client, folder);
  expect(documents.map((document) => document.url)).toEqual([url]);
  await grant("viewer");
  if (app === "notes") {
    const body = await serializeTurtle(
      buildDocument(url, {
        title: "New note",
        instanceId: crypto.randomUUID(),
        creator: session.webId,
      }),
    );
    expect(
      (
        await session.fetch(url, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body,
        })
      ).ok,
    ).toBe(true);
  } else if (app === "sheets") {
    const storage = createSheetStorage(session.fetch, session.storageUrl);
    const { value, etag } = await storage.loadSnapshot(url);
    if (!etag) throw new Error("Missing version");
    await storage.saveSnapshot(url, { ...value, id: crypto.randomUUID() }, { ifMatch: etag });
  } else {
    const repository = await connectSlides(session);
    const before = await repository.read(url);
    await repository.save(before, {
      ...before.deck,
      name: "New presentation",
      created: new Date(),
    });
  }
  writes.length = 0;
  const result = await run(viewer, documents);
  expect(await role(url)).toBeUndefined();
  expect(writes).toEqual([]);
  expect(result.failed).toEqual(documents);
});

it("checks an open Share dialog against the document it showed", async () => {
  const { session, replace, privateDocument } = await fixture();
  const snapshot = await loadDocumentSharing(session, brief);
  await replace("replacement");
  await expect(
    applyDocumentSharing(session, snapshot, {
      ...snapshot.state,
      people: [...snapshot.state.people, { webId, role: "viewer" }],
    }),
  ).rejects.toThrow();
  await privateDocument();
});

it("keeps the title and grant with a renamed instance at the same address", async () => {
  const { session, folder, replace, original, role } = await fixture();
  await placeNewDocument(session, encodeRef(folder), brief, original.title);
  await vi.waitFor(() => expect(currentPlacement(session)).toBeDefined());
  await replace(original.instanceId);
  updatePlacementTitle(session, brief, "A different plan", original.instanceId);
  updatePlacementTitle(session, brief, "A replacement title", "replacement");
  const offer = currentPlacement(session);
  if (!offer) throw new Error("Missing offer");
  expect(offer.documents[0]?.name).toBe("A different plan");
  await sharePlacement(session, offer, new Set([webId]), false);
  expect(await role(brief)).toBe("viewer");
});
