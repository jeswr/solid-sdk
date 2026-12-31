// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { serialize } from "@jeswr/rdf-serialize";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { createFetchPodWriter } from "../core/pod-writer.js";
import {
  createMemoryPod,
  TEST_WEBID as ME,
  TEST_PROFILE_DOC as PROFILE,
  TEST_POD_ROOT as ROOT,
} from "../core/testing.js";
import {
  ProfileTypeIndexAnchor,
  TypeIndexDataset,
  TypeIndexDocument,
  type TypeRegistration,
} from "./type-index.js";
import { ensureTypeRegistrations } from "./type-index-write.js";

const BOOK = "http://www.w3.org/2006/vcard/ns#AddressBook";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const PUBLIC = `${ROOT}settings/publicTypeIndex.ttl`;
const PREFS = `${ROOT}settings/prefs.ttl`;
const PRIVATE = `${ROOT}settings/privateTypeIndex.ttl`;
const contacts = `${ROOT}integrations/google-contacts/contacts/`;
const orchard = `${ROOT}Orchard/`;
const original = readFileSync(
  new URL(
    "../../../../apps/suite/test/fixtures/contacts/solidos-private-index.ttl",
    import.meta.url,
  ),
  "utf8",
);
const registrations = [{ forClass: BOOK, container: contacts }];

function setup() {
  const pod = createMemoryPod();
  const fetchImpl = vi.fn(pod.fetch);
  const put = async (url: string, data: Store | string) =>
    pod.fetch(url, {
      method: "PUT",
      body: typeof data === "string" ? data : await serialize([...data]),
    });
  async function links(
    url: string,
    publicIndex: string | undefined,
    privateIndex?: string,
    prefs?: string,
  ) {
    const data = pod.dataset(url);
    const anchor = new ProfileTypeIndexAnchor(ME, data, DataFactory);
    const add = (property: string, target: string) =>
      SetFrom.subjectPredicate(anchor, property, NamedNodeAs.string, NamedNodeFrom.string).add(
        target,
      );
    if (publicIndex) add(`${SOLID}publicTypeIndex`, publicIndex);
    if (privateIndex) anchor.privateIndex = privateIndex;
    if (prefs) add("http://www.w3.org/ns/pim/space#preferencesFile", prefs);
    await put(url, data);
  }
  const register = (container = contacts) =>
    ensureTypeRegistrations({
      webId: ME,
      podRoot: ROOT,
      profileDocumentUrl: PROFILE,
      registrations: [{ forClass: BOOK, container }],
      fetchImpl,
    });
  return { pod, fetchImpl, put, links, register };
}

describe("private address book registrations", () => {
  it("finds the untyped SolidOS 4.1.0 instance in preferences and keeps both forms without duplicates", async () => {
    const { pod, put, links, register } = setup();
    const hidden = `${ROOT}settings/custom.ttl`;
    await links(PROFILE, PUBLIC, undefined, PREFS);
    await links(PREFS, PUBLIC, hidden);
    await put(PUBLIC, new Store());
    await put(hidden, original);
    const before = [PROFILE, PREFS, PUBLIC].map((url) => pod.get(url));
    expect(await register(orchard)).toEqual({ indexUrl: hidden, added: 1, bootstrapped: false });
    expect((await register()).added).toBe(2);
    const count = pod.putCount;
    expect((await register()).added).toBe(0);
    expect(pod.putCount).toBe(count);
    expect([PROFILE, PREFS, PUBLIC].map((url) => pod.get(url))).toEqual(before);
    const graph = pod.dataset(hidden);
    const entries = new TypeIndexDataset(graph, DataFactory).locate(BOOK);
    expect(entries.map((e) => e.instance ?? e.container).sort()).toEqual(
      [orchard, contacts, `${orchard}index.ttl#this`, `${contacts}index.ttl#this`].sort(),
    );
    expect(
      [...pod.dataset(hidden)].filter((q) => q.predicate.value === `${SOLID}instance`),
    ).toHaveLength(2);
    for (const quad of new TypeIndexDataset(graph, DataFactory).registrations)
      expect(quad.forClass).toBe(BOOK);
  });

  it.each([
    true,
    false,
  ])("adds a private link without putting a book in the public index (preferences %s)", async (hasPrefs) => {
    const { pod, put, links, register } = setup();
    await links(PROFILE, PUBLIC, undefined, hasPrefs ? PREFS : undefined);
    if (hasPrefs) await links(PREFS, PUBLIC);
    await put(PUBLIC, new Store());
    const before = pod.get(PUBLIC);
    expect(await register()).toEqual({ indexUrl: PRIVATE, added: 2, bootstrapped: true });
    expect(pod.get(PUBLIC)).toBe(before);
    expect(
      new ProfileTypeIndexAnchor(ME, pod.dataset(hasPrefs ? PREFS : PROFILE), DataFactory)
        .privateIndex,
    ).toBe(PRIVATE);
    expect(
      new TypeIndexDocument(PRIVATE, pod.dataset(PRIVATE), DataFactory).types.has(
        `${SOLID}UnlistedDocument`,
      ),
    ).toBe(true);
  });

  it.each([
    "profile",
    "same",
    "listed",
    "existing",
    "preferences",
    "other public",
    "foreign preferences",
  ])("never writes a book through an unsafe private pointer (%s)", async (kind) => {
    const { pod, put, links, register, fetchImpl } = setup();
    const prefs = ["preferences", "other public"].includes(kind)
      ? PREFS
      : kind === "foreign preferences"
        ? "https://other.test/prefs"
        : undefined;
    const target =
      kind === "profile"
        ? PROFILE
        : kind === "same"
          ? PUBLIC
          : kind === "preferences"
            ? PREFS
            : PRIVATE;
    await links(PROFILE, PUBLIC, prefs || kind === "existing" ? undefined : target, prefs);
    if (prefs === PREFS) await links(PREFS, kind === "other public" ? target : PUBLIC, target);
    if (kind === "listed" || kind === "existing") {
      const graph = new Store();
      new TypeIndexDocument(PRIVATE, graph, DataFactory).types.add(`${SOLID}ListedDocument`);
      await put(PRIVATE, graph);
    }
    await put(PUBLIC, new Store());
    const before = pod.urls().map((url) => [url, pod.get(url)]);
    await expect(register()).rejects.toThrow(/private|outside|escapes/i);
    expect(pod.urls().map((url) => [url, pod.get(url)])).toEqual(before);
    expect(fetchImpl.mock.calls.every(([url]) => String(url).startsWith(ROOT))).toBe(true);
  });

  it("checks private access to the index itself in the import writer", async () => {
    const { pod, links, put } = setup();
    await links(PROFILE, undefined, PRIVATE);
    await put(PRIVATE, original);
    const verify = vi.fn(async (url: string) => url !== PRIVATE);
    const writer = createFetchPodWriter({
      webId: ME,
      podRoot: ROOT,
      profileDocumentUrl: PROFILE,
      adapterId: "google-contacts",
      fetch: pod.fetch,
      verifyPrivateDestination: verify,
    });
    await expect(writer.registerType(registrations)).rejects.toThrow();
    expect(verify).toHaveBeenCalledWith(PRIVATE);
    expect(pod.get(PRIVATE)).toBe(original);
  });

  it("keeps a different registration that already uses the computed fragment", async () => {
    const { pod, put, register } = setup();
    await register();
    const graph = pod.dataset(PRIVATE);
    const entry = [...new TypeIndexDataset(graph, DataFactory).registrations].find(
      (reg) => reg.instanceContainer === contacts,
    ) as TypeRegistration;
    entry.instanceContainer = orchard;
    await put(PRIVATE, graph);
    expect((await register()).added).toBe(1);
    const locations = new TypeIndexDataset(pod.dataset(PRIVATE), DataFactory).locate(BOOK);
    expect(locations.map((location) => location.container)).toContain(orchard);
  });
});
