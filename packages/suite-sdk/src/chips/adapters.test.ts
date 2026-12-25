// AUTHORED-BY Codex GPT-6.1-Sol
import { afterEach, expect, it, vi } from "vitest";
import { createChipPeople, createChipSearch } from "./adapters.js";
import { type ChipRef, chipHref } from "./core.js";

const bob: ChipRef = { iri: "https://bob.example/#me", label: "Bob", kind: "person" };
afterEach(() => vi.useRealTimers());
it("loads own identity, contacts and known WebIDs once per loader, then expires", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const fetch = vi.fn(
    async () =>
      new Response(`<${bob.iri}> <http://xmlns.com/foaf/0.1/knows> <https://cat.example/#me>.`, {
        headers: { "content-type": "text/turtle" },
      }),
  );
  const contacts = vi.fn(async () => [{ ...bob, iri: "https://dana.example/#me", label: "Dana" }]);
  const people = createChipPeople({ fetch, webId: bob.iri, displayName: bob.label, contacts });
  expect(await people()).toEqual(
    expect.arrayContaining([
      bob,
      { iri: "https://cat.example/#me", label: "https://cat.example/#me", kind: "person" },
      { ...bob, iri: "https://dana.example/#me", label: "Dana" },
    ]),
  );
  await people();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(contacts).toHaveBeenCalledTimes(1);
  vi.setSystemTime(30_001);
  await people();
  expect(fetch).toHaveBeenCalledTimes(2);
  await createChipPeople({ fetch, webId: bob.iri, displayName: bob.label, contacts })();
  expect(fetch).toHaveBeenCalledTimes(3);
});
it("keeps identity when contact/profile loading fails or the profile has no known people", async () => {
  for (const fetch of [
    async () => {
      throw new Error("offline");
    },
    async () => new Response("", { headers: { "content-type": "text/turtle" } }),
  ]) {
    expect(
      await createChipPeople({
        fetch,
        webId: bob.iri,
        displayName: bob.label,
        contacts: async () => {
          throw new Error("denied");
        },
      })(),
    ).toEqual([bob]);
  }
});
it("adapts shell search types and combines contacts, including an absent source", async () => {
  const signal = new AbortController().signal;
  expect(await createChipSearch()("", signal)).toEqual([]);
  expect(await createChipSearch(null, async () => [bob])("", signal)).toEqual([bob]);
  const search = vi.fn(async () => ({
    source: "local" as const,
    results: [
      ...["calendar", "notes", "sheets", "docs", "tasks", "contacts", "drive"].map((app) => ({
        id: `https://pod.example/${app}`,
        title: app,
        type: "file",
        app,
      })),
      {
        id: "https://pod.example/link",
        title: "Link",
        type: "link",
        parent: "https://pod.example/",
      },
    ],
  }));
  const refs = await createChipSearch({ search })("", signal);
  expect(refs.map((ref) => ref.kind).sort()).toEqual(
    ["event", "note", "sheet", "doc", "task", "person", "file", "link"].sort(),
  );
  expect(search).toHaveBeenCalledWith("", { signal });
});
it("offers a contact once, by WebID, when search finds their card too", async () => {
  const card = "https://pod.example/contacts/people/bob.ttl";
  const search = async () => ({
    source: "local" as const,
    results: [
      { id: `${card}#it`, title: "Bob", type: "person", app: "contacts" },
      {
        id: "https://pod.example/contacts/people/bo.ttl#it",
        title: "Bo",
        type: "",
        app: "contacts",
      },
    ],
  });
  const refs = await createChipSearch({ search }, async () => [{ ...bob, card: `${card}#this` }])(
    "bo",
    new AbortController().signal,
  );
  expect(refs).toEqual([
    { iri: "https://pod.example/contacts/people/bo.ttl#it", label: "Bo", kind: "person" },
    bob,
  ]);
});
it("names someone from their contact card, however late it loads", async () => {
  const people = createChipPeople({
    fetch: async () =>
      new Response(`<https://me.example/#me> <http://xmlns.com/foaf/0.1/knows> <${bob.iri}>.`, {
        headers: { "content-type": "text/turtle" },
      }),
    webId: "https://me.example/#me",
    displayName: "Me",
    contacts: async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return [bob];
    },
  });
  const refs = await createChipSearch(null, people)("bob", new AbortController().signal);
  expect(refs).toEqual([bob]);
});
it("maps chip routes using the caller's encoder and preserves external and unsafe refs", () => {
  const encode = (iri: string) => `encoded:${iri}`;
  const ref: ChipRef = { iri: "https://pod.example/report#it", label: "Report", kind: "doc" };
  for (const [kind, route] of [
    ["doc", "/docs/d/"],
    ["note", "/notes/n/"],
    ["sheet", "/sheets/s/"],
    ["event", "/calendar/e/"],
    ["file", "/drive/p/"],
  ] as const)
    expect(chipHref({ ...ref, kind }, encode)).toBe(`${route}encoded:https://pod.example/report`);
  expect(chipHref({ ...ref, kind: "file", iri: "https://pod.example/folder/" }, encode)).toBe(
    "/drive/f/encoded:https://pod.example/folder/",
  );
  expect(chipHref({ ...ref, kind: "task" }, encode)).toBe(
    "/tasks/inbox?task=encoded:https://pod.example/report#it",
  );
  for (const kind of ["person", "link", "place"] as const)
    expect(chipHref({ ...ref, kind }, encode)).toBe(ref.iri);
  expect(chipHref({ ...ref, iri: "bad" }, encode)).toBe("#");
  for (const iri of ["javascript:alert(1)", "https://user:pw@pod.example/x", "/relative"]) {
    expect(chipHref({ ...ref, kind: "link", iri }, encode)).toBe("#");
    expect(chipHref({ ...ref, kind: "person", iri }, encode)).toBe("#");
  }
  expect(chipHref({ ...ref, kind: "link", app: "docs" }, encode)).toContain("/docs/d/");
  expect(chipHref({ ...ref, app: "unknown" }, encode)).toContain("/docs/d/");
});
it("asks again while the pod is still being read and nothing was found", async () => {
  const { signal } = new AbortController();
  const report = { id: "https://pod.example/Report.pdf", title: "Report.pdf", type: "file" };
  const other = { ...report, id: "https://pod.example/a.txt", title: "a.txt" };
  const page = (results: (typeof report)[], indexing = true) => ({
    source: "local" as const,
    results,
    indexing,
  });
  const search = vi
    .fn()
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([other]))
    .mockResolvedValue(page([other, report]));
  const found = await createChipSearch({ search })("Report", signal);
  expect(found.map(({ label }) => label)).toEqual(["Report.pdf"]);
  expect(search).toHaveBeenCalledTimes(3);
  // Once all of it was read, nothing is the answer. A person who is known already doesn't wait.
  const none = vi.fn(async () => page([], none.mock.calls.length < 2));
  expect(await createChipSearch({ search: none })("Report", signal)).toEqual([]);
  expect(none).toHaveBeenCalledTimes(2);
  const busy = vi.fn(async () => page([]));
  expect(await createChipSearch({ search: busy }, async () => [bob])("bo", signal)).toEqual([bob]);
  expect(busy).toHaveBeenCalledTimes(1);
  // Nor does it go on for a picker that was closed.
  const closed = new AbortController();
  const slow = vi.fn(async () => {
    closed.abort();
    return page([]);
  });
  await expect(createChipSearch({ search: slow })("Report", closed.signal)).rejects.toThrow();
  expect(slow).toHaveBeenCalledTimes(1);
});
