// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import { expect, it, vi } from "vitest";
import {
  accessSummary,
  canWrite,
  FILE_READ_LIMIT,
  isContainer,
  readItem,
} from "../src/apps/home/components/item/data";
import { openShare } from "../src/apps/home/components/item/open-share";
import type { DomainItem } from "../src/apps/home/lib/model/discovery";
import { DOMAINS } from "../src/apps/home/lib/model/domains";
import { JSON_LD_MAX_BYTES } from "../src/apps/home/lib/model/rdf";
import type { AgentRow, PermissionResource } from "../src/apps/home/lib/permissions";
import { itemActions, itemHref } from "../src/apps/home/state/presentation";
import { encodeRef } from "../src/lib/refs";

const root = "https://pod.example/alice/";
const url = `${root}contacts/ada.ttl`;
const owner = `${root}profile/card#me`;
function row(
  kind: AgentRow["kind"],
  id: string,
  resources: Partial<PermissionResource>[] = [{ url }],
  expiresAt?: string,
): AgentRow {
  return {
    key: id,
    id,
    kind,
    name: id,
    lines: [
      {
        key: id,
        dataType: undefined,
        domainId: "socials",
        inherited: false,
        role: "viewer",
        modes: ["read"],
        ...(expiresAt ? { expiresAt } : {}),
        resources: resources.map((resource) => ({
          url,
          isContainer: false,
          inherited: false,
          modes: ["read"],
          source: `${url}.acl`,
          node: "rule",
          ...resource,
        })),
      },
    ],
  };
}
it("summarises only the resource's own effective policy rows without exposing identifiers", () => {
  expect(accessSummary([], url, owner).text).toBe("Only you");
  const rows = [
    row("person", owner),
    row("person", "Ada"),
    row("person", "Bram", [{ url: `${root}contacts/`, isContainer: true, inherited: true }]),
    row("person", "Sibling", [{ url: `${root}contact/`, isContainer: true, inherited: true }]),
    row("person", "Not inherited", [{ url: `${root}contacts/`, isContainer: true }]),
    row("person", "Expired", [{ url }], "2000-01-01T00:00:00Z"),
    row("person", "Write only", [{ modes: ["write"] }]),
    row("app", "App"),
  ];
  const summary = accessSummary(rows, url, owner);
  expect(summary.text).toBe("You and 2 people");
  expect(summary.people.map((person) => person.id)).toEqual(["Ada", "Expired"]);
  expect(summary.apps).toHaveLength(1);
  expect(accessSummary([...rows, row("authenticated", "Signed in")], url, owner).text).toBe(
    "Anyone signed in",
  );
  expect(accessSummary([...rows, row("public", "Public")], url, owner).text).toBe(
    "Anyone with the link",
  );
  expect(openShare(url)).toBe(`/permissions?item=${encodeRef(url)}`);
});
it("lets WAC-Allow override the storage fallback and distinguishes append from write", () => {
  expect(canWrite(url, root, null)).toBe(true);
  expect(canWrite("https://foreign.example/x", root, null)).toBe(false);
  expect(canWrite(url, root, 'user="read",public="write"')).toBe(false);
  expect(canWrite(url, root, 'user="read append"')).toBe(false);
  expect(canWrite(url, root, 'public="", user="read write"')).toBe(true);
  expect(canWrite(url, root, "malformed")).toBe(false);
});
it("shares primary-subject routes and carries a non-primary profile subject", async () => {
  const dataset = await parseRdf(
    '<#it> <https://schema.org/name> "Primary". <#contact> <https://schema.org/name> "Contact".',
    "text/turtle",
    { baseIRI: url },
  );
  const item = {
    url,
    subject: DataFactory.namedNode(`${url}#contact`),
    dataset,
    domain: DOMAINS[0],
    title: "Contact",
    containerUrl: root,
    etag: '"1"',
  } as DomainItem;
  expect(itemHref(item)).toBe(
    `/home/personal/i/${encodeRef(url)}?s=${encodeRef(`${url}#contact`)}`,
  );
  expect(itemActions(item, root)[1]?.href).toBe(`${itemHref(item)}#access`);
  expect(itemActions(item, root).find((action) => action.id === "edit")?.href).toBe(
    `${itemHref(item)}&edit=1`,
  );
  expect(itemActions(item, root, false).map((action) => action.id)).toEqual([
    "open",
    "access",
    "copy",
  ]);
  for (const type of [
    `${NS.LDP}Container`,
    `${NS.LDP}BasicContainer`,
    `${NS.POD_DRIVE}DriveRoot`,
  ]) {
    item.dataset = await parseRdf(`<#contact> a <${type}>.`, "text/turtle", { baseIRI: url });
    expect(isContainer(item)).toBe(true);
    expect(itemActions(item, root).some((action) => action.id === "delete")).toBe(false);
  }
  expect(
    itemActions({ ...item, dataset: new Store(), url: `${root}folder/` }, root).some(
      (action) => action.id === "delete",
    ),
  ).toBe(false);
});
it("reads the primary subject and validators, refuses foreign credentials, and exposes 404", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response('<#it> <https://schema.org/name> "Ada".', {
        headers: { "content-type": "text/turtle", etag: '"v1"' },
      }),
  );
  const session = {
    fetch,
    storageUrl: root,
    webId: owner,
    mode: "demo",
    displayName: "Alice",
    subscribe: () => () => {},
    reset: async () => {},
  } as const;
  const read = await readItem(session, url);
  expect(read.item.title).toBe("Ada");
  expect(read.item.subject.value).toBe(`${url}#it`);
  expect(read.writable).toBe(true);
  expect(read.size).toBeGreaterThan(0);
  await expect(readItem(session, "https://foreign.example/x")).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(readItem(session, url, `${url}#missing`)).rejects.toMatchObject({ status: 404 });
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(readItem(session, url)).rejects.toMatchObject({ status: 404 });
});

it("streams an RDF item under the RDF byte cap and refuses an oversized one before buffering it", async () => {
  const chunk = new Uint8Array(1024 * 1024).fill(0x20);
  let pulled = 0;
  const oversized = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          // An endless body: only the cap ends the read.
          controller.enqueue(chunk);
        },
      }),
      { headers: { "content-type": "text/turtle" } },
    );
  const fetch = vi.fn<typeof globalThis.fetch>(async () => oversized());
  const session = {
    fetch,
    storageUrl: root,
    webId: owner,
    mode: "demo",
    displayName: "Alice",
    subscribe: () => () => {},
    reset: async () => {},
  } as const;
  await expect(readItem(session, url)).rejects.toMatchObject({ status: 413 });
  expect(pulled).toBeLessThanOrEqual(JSON_LD_MAX_BYTES / chunk.byteLength + 2);
  // Any other body failure (here, bytes that are not UTF-8) is not mislabelled as too large.
  fetch.mockResolvedValueOnce(
    new Response(new Uint8Array([0xff, 0xfe, 0xfd]), {
      headers: { "content-type": "text/turtle" },
    }),
  );
  await expect(readItem(session, url)).rejects.toBeInstanceOf(TypeError);
});

it("never offers Delete for an untyped resource with children and keeps blank subjects out of route queries", async () => {
  const dataset = await parseRdf(
    "<#contact> <http://www.w3.org/ns/ldp#contains> <child>.",
    "text/turtle",
    { baseIRI: url },
  );
  const item = {
    url,
    subject: DataFactory.namedNode(`${url}#contact`),
    dataset,
    domain: DOMAINS[0],
    title: "Folder",
    containerUrl: root,
    etag: '"1"',
  } as DomainItem;
  expect(isContainer(item)).toBe(true);
  expect(itemActions(item, root).some((action) => action.id === "delete")).toBe(false);
  expect(itemHref({ ...item, subject: DataFactory.blankNode("anonymous") })).not.toContain("?s=");
});

it("keeps the combined profile contact-details card distinct from the identity card", () => {
  const item = {
    url: `${root}profile/card`,
    subject: DataFactory.namedNode(owner),
    dataset: new Store(),
    domain: DOMAINS[0],
    dataType: DOMAINS[0]?.dataTypes.find((type) => type.id === "contact-details"),
    title: "Contact details",
    containerUrl: root,
    etag: null,
  } as DomainItem;
  expect(itemHref(item)).toBe(`/home/personal/i/${encodeRef(item.url)}?view=contact-details`);
  expect(itemActions(item, root)[1]?.href).toBe(`${itemHref(item)}#access`);
  const { namedNode, quad, literal } = DataFactory;
  const withPrimary = {
    ...item,
    dataset: new Store([
      quad(namedNode(`${item.url}#it`), namedNode("https://schema.org/name"), literal("Primary")),
    ]),
  };
  expect(itemHref(withPrimary)).toBe(
    `/home/personal/i/${encodeRef(item.url)}?s=${encodeRef(owner)}&view=contact-details`,
  );
});

it("offers deletion and sharing for file cards without treating their listing as an editable document", () => {
  const item = {
    url: `${root}drive/file.txt`,
    subject: DataFactory.namedNode(`${root}drive/file.txt`),
    dataset: new Store(),
    domain: DOMAINS[1],
    dataType: DOMAINS[1]?.dataTypes.find((type) => type.id === "files"),
    title: "file.txt",
    containerUrl: `${root}drive/`,
    etag: null,
  } as DomainItem;
  expect(itemActions(item, root).map((action) => action.id)).toEqual([
    "open",
    "access",
    "delete",
    "copy",
  ]);
});

it("keeps expired consent metadata visible while the public ACL remains active", () => {
  expect(
    accessSummary([row("public", "public", [{ url }], "2000-01-01T00:00:00Z")], url, owner).text,
  ).toBe("Anyone with the link");
});

it("re-resolves a blank-node subject after a reread and saves it without minting a named subject", async () => {
  const { createDemoPod } = await import("../src/lib/demo-pod/pod");
  const { resolveForm } = await import("../src/apps/home/lib/forms/resolve-form");
  const { saveFormEdits } = await import("../src/apps/home/lib/forms/write");
  const { readFieldValue } = await import("../src/apps/home/lib/forms/subject-edit");
  const target = `${root}notes/blank.ttl`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "notes/blank.ttl",
        contentType: "text/turtle",
        body: '[] a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "Before"; <https://schema.org/text> "Body".',
      },
    ],
  });
  const session = {
    fetch: pod.fetch,
    storageUrl: root,
    webId: owner,
    mode: "demo",
    displayName: "Alice",
    subscribe: pod.subscribe,
    reset: async () => {},
  } as const;
  const first = await readItem(session, target);
  expect(first.item.subject.termType).toBe("BlankNode");
  const fields = resolveForm(target, first.item.dataset, first.item.subject).fields;
  const name = fields.find((field) => field.predicate === "https://schema.org/name");
  expect(name && readFieldValue(first.item.dataset, first.item.subject, name)).toBe("Before");
  // A reread parses fresh blank-node labels; the old term must not be used as an IRI.
  const baseline = await readItem(session, target, first.item.subject);
  expect(baseline.item.subject.termType).toBe("BlankNode");
  const result = await saveFormEdits(
    target,
    baseline.item.dataset,
    baseline.item.subject,
    fields,
    {
      [name?.id as string]: "After",
    },
    { etag: baseline.item.etag, fetchImpl: pod.fetch },
  );
  expect(result.ok).toBe(true);
  const saved = await readItem(session, target);
  expect(saved.item.subject.termType).toBe("BlankNode");
  expect(saved.item.title).toBe("After");
  expect([...saved.item.dataset].every((quad) => quad.subject.termType === "BlankNode")).toBe(true);
});

// AUTHORED-BY Claude Opus 5.6
const file = `${root}drive/film.mp4`;
/** A storage with one file in a folder; `serve` answers for the file. */
function fileSession(serve: (method: string) => Response | Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) =>
    String(input) === file
      ? serve(init?.method ?? "GET")
      : new Response(`<${file}> <http://purl.org/dc/terms/title> "film.mp4".`, {
          headers: { "content-type": "text/turtle" },
        }),
  );
  const session = {
    fetch,
    storageUrl: root,
    webId: owner,
    mode: "demo",
    displayName: "Alice",
    subscribe: () => () => {},
    reset: async () => {},
  } as const;
  const methods = () =>
    fetch.mock.calls.flatMap(([input, init]) =>
      String(input) === file ? (init?.method ?? "GET") : [],
    );
  return { session, methods };
}
const video = (size?: number) => ({
  headers: {
    "content-type": "video/mp4",
    etag: '"v1"',
    ...(size === undefined ? {} : { "content-length": String(size) }),
  },
});
/** A body that never ends, and how much of it was asked for. */
function endless() {
  const state = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulled += 1_000_000;
      controller.enqueue(new Uint8Array(1_000_000));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { state, body };
}

it("describes a file over 25 MB from its headers alone, never asking for its contents (sst-97f6)", async () => {
  const size = FILE_READ_LIMIT + 1;
  const { session, methods } = fileSession(() => new Response(null, video(size)));
  const read = await readItem(session, file);
  expect(methods()).toEqual(["HEAD"]);
  expect(read).toMatchObject({ binary: true, size, contentType: "video/mp4", writable: true });
  expect(read).not.toHaveProperty("body");
  expect(read.item).toMatchObject({ url: file, etag: '"v1"', title: "film.mp4" });
});

it("reads a file of up to 25 MB as before, whatever HEAD says", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const heads = [
    () => new Response(null, video(3)),
    () => new Response(null, video()),
    () => new Response(null, { status: 405 }),
    () => Promise.reject(new TypeError("Failed to fetch")),
  ];
  for (const head of heads) {
    const { session, methods } = fileSession((method) =>
      method === "HEAD" ? head() : new Response(bytes, video(3)),
    );
    const read = await readItem(session, file);
    expect(methods()).toEqual(["HEAD", "GET"]);
    expect(read.body).toEqual(bytes);
    expect(read.size).toBe(3);
  }
  const { session } = fileSession(() => new Response(null, video(0)));
  expect(await readItem(session, file)).toMatchObject({ body: new Uint8Array(), size: 0 });
});

it("stops reading a file whose server only gives its size with it, or not at all (sst-97f6)", async () => {
  const named = endless();
  const size = FILE_READ_LIMIT * 3;
  const sized = fileSession((method) =>
    method === "HEAD" ? new Response(null, { status: 405 }) : new Response(named.body, video(size)),
  );
  const read = await readItem(sized.session, file);
  expect(read).toMatchObject({ binary: true, size });
  expect(read).not.toHaveProperty("body");
  expect(named.state.cancelled).toBe(true);
  expect(named.state.pulled).toBeLessThanOrEqual(2_000_000);

  const unnamed = endless();
  const unsized = fileSession((method) =>
    method === "HEAD" ? new Response(null, video()) : new Response(unnamed.body, video()),
  );
  const unknown = await readItem(unsized.session, file);
  expect(unknown).not.toHaveProperty("body");
  expect(unknown).not.toHaveProperty("size");
  expect(unnamed.state.cancelled).toBe(true);
  expect(unnamed.state.pulled).toBeLessThanOrEqual(FILE_READ_LIMIT + 3_000_000);
});

it("asks for a record straight away", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response('<#it> <https://schema.org/name> "Ada".', {
        headers: { "content-type": "text/turtle" },
      }),
  );
  const { session } = fileSession(() => new Response());
  await readItem({ ...session, fetch }, url);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[1]?.method).toBeUndefined();
});
