// AUTHORED-BY GPT 6.2 Astra (Codex)
import { openProjectDocumentStore } from "@jeswr/pod-media-store/documents";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { createSolidPod } from "@sparq-org/solid-server";
import { expect, it, vi } from "vitest";
import { podFetch } from "./targets/sparq-solid.js";

it("gets the project on sparq and revalidates its negotiated RDF representation", async () => {
  const root = "http://sparq-solid.example/";
  const profile = `${root}profile/card#me`;
  const pod = await createSolidPod({ baseUrl: root, ownerWebid: profile, oidc: false });
  try {
    const transport = vi.fn(podFetch(pod));
    // This regression exercises the Solid backend over an explicitly provisioned Solid pod.
    const storage = createSolidBackend({ root, fetch: transport });
    const seeded = await transport(root, {
      method: "PUT",
      headers: {
        "Content-Type": "text/turtle",
        "If-None-Match": "*",
        Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
      body: "",
    });
    expect(seeded.status).toBe(201);
    const library = await storage.create(root, null, { name: "media", kind: "container" });
    await storage.create(root, null, { name: "profile", kind: "container" });
    await storage.create(`${root}profile/`, "<#me> a <http://xmlns.com/foaf/0.1/Person>.", {
      name: "card",
      contentType: "text/turtle",
    });
    const typeIndex = createTypeIndex({ storage, features: storage.features, profile });
    const opened = openProjectDocumentStore({
      storage,
      typeIndex,
      libraryUrl: library.url,
      exposure: async () => "private",
    });
    expect.assert(opened.ok);
    const date = new Date("2026-01-01T00:00:00Z");
    const saved = await opened.value.put({
      localId: "first-copy",
      name: "Board",
      dateCreated: date,
      dateModified: date,
      hasPart: [],
      json: '{"onPod":true}',
    });
    expect(saved).toMatchObject({ ok: true });
    expect.assert(saved.ok);
    transport.mockClear();
    expect(await opened.value.get(saved.value)).toMatchObject({
      ok: true,
      value: { content: { onPod: true }, version: saved.value.version },
    });
    const reads = transport.mock.calls
      .filter(([url]) => String(url) === saved.value.descriptionUrl)
      .map(([, init]) => {
        const headers = new Headers(init?.headers);
        return [init?.method, headers.get("accept"), headers.get("if-none-match")];
      });
    expect(reads).toEqual([
      ["GET", "text/turtle, application/ld+json;q=0.9", null],
      ["GET", "text/turtle, application/ld+json;q=0.9", saved.value.version.descriptionEtag],
    ]);
  } finally {
    pod.free();
  }
});
