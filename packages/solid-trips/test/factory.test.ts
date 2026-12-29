// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
import { checkOwnerOnly } from "@jeswr/pod-access";
import { readAccessModes, setGrants } from "@jeswr/pod-access/roles";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createPodClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, expect, it, vi } from "vitest";
import { NOBODY, openTripsStore, TripsPrivacyError, verifiedReaders } from "../src/index.js";

vi.mock("@jeswr/pod-access", () => ({ checkOwnerOnly: vi.fn(), createOwnerOnlySweep: vi.fn() }));
vi.mock("@jeswr/pod-access/roles", () => ({ setGrants: vi.fn(), readAccessModes: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
vi.mock("@jeswr/storage-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
const root = "https://pod.example/",
  owner = `${root}card#me`;
const fetch = vi.fn<typeof globalThis.fetch>();
beforeEach(() => {
  vi.resetAllMocks();
});
async function fixture(
  profile = `<${owner}> <http://www.w3.org/ns/pim/space#preferencesFile> <${root}private/prefs> ; <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${root}private/legacy> .`,
) {
  const storage = createMemoryStorage({ protocol: "solid", root });
  await storage.create(root, null, { name: "private", kind: "container" });
  await storage.create(
    `${root}private/`,
    `<${owner}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${root}private/index> .`,
    { name: "prefs", contentType: "text/turtle" },
  );
  fetch.mockImplementation(
    async () => new Response(profile, { headers: { "Content-Type": "text/turtle" } }),
  );
  vi.mocked(createPodClient).mockResolvedValue({ storage, features: storage.features } as Awaited<
    ReturnType<typeof createPodClient>
  >);
  const register = vi.fn(async () => undefined);
  vi.mocked(createTypeIndex).mockReturnValue({
    register,
    findAll: vi.fn(),
  } as unknown as ReturnType<typeof createTypeIndex>);
  vi.mocked(setGrants).mockResolvedValue({
    applied: [],
    failed: [],
    notification: { requested: false, delivered: false },
  });
  vi.mocked(checkOwnerOnly).mockResolvedValue({ private: true });
  return { storage, register };
}
it("only changes access on Trips folders and verifies shared private documents read-only", async () => {
  const { storage, register } = await fixture();
  const store = await openTripsStore(fetch, root, owner);
  await store.initialise();
  expect(vi.mocked(setGrants).mock.calls.flatMap((call) => call[0])).toEqual([
    `${root}trips/`,
    `${root}trips/reservations/`,
  ]);
  expect(vi.mocked(checkOwnerOnly).mock.calls.map((call) => call[0].url)).toEqual(
    expect.arrayContaining([
      `${root}private/prefs`,
      `${root}private/index`,
      `${root}private/legacy`,
    ]),
  );
  await expect(storage.head(`${root}settings/`)).rejects.toMatchObject({ code: "not-found" });
  expect(register).toHaveBeenCalledOnce();
  expect(checkOwnerOnly).toHaveBeenCalledWith({ storage, url: `${root}trips/`, ownerWebId: owner });
});
it("refuses personal writes when provisioning fails, without treating roles as privacy proof", async () => {
  const { register } = await fixture();
  vi.mocked(setGrants).mockResolvedValue({
    applied: [],
    failed: [{ url: root, error: new Error("No Control") }],
    notification: { requested: false, delivered: false },
  });
  await expect((await openTripsStore(fetch, root, owner)).initialise()).rejects.toThrow(
    "owner-only",
  );
  expect(checkOwnerOnly).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
});
it.each([
  "non-owner",
  "unknown",
  "unrepresentable",
  "unsupported-model",
  "not-storage-root",
] as const)("fails closed on helper refusal: %s", async (reason) => {
  const { register } = await fixture();
  vi.mocked(checkOwnerOnly).mockResolvedValue({
    private: false,
    reasons: [{ subject: "unknown", modes: [], reason }],
  });
  await expect((await openTripsStore(fetch, root, owner)).initialise()).rejects.toThrow(
    "verify owner-only",
  );
  expect(register).not.toHaveBeenCalled();
});
it("propagates helper and access transport failures before writing private data", async () => {
  const { register } = await fixture();
  vi.mocked(checkOwnerOnly).mockRejectedValue(new Error("access unavailable"));
  await expect((await openTripsStore(fetch, root, owner)).initialise()).rejects.toThrow(
    "access unavailable",
  );
  expect(register).not.toHaveBeenCalled();
});
it.each([
  `${root}private/prefs`,
  `${root}private/index`,
  `${root}private/legacy`,
])("does not repair a shared document that fails privacy verification: %s", async (url) => {
  const { register } = await fixture();
  vi.mocked(checkOwnerOnly).mockImplementation(async (options) =>
    options.url === url ? { private: false, reasons: [] } : { private: true },
  );
  const store = await openTripsStore(fetch, root, owner);
  await store.initialise(); // Registration failure is non-fatal: Trips still opens.
  expect(store.registration).toMatchObject({
    status: "failed",
    message: expect.stringContaining("already be owner-only"),
  });
  expect(register).not.toHaveBeenCalled();
  expect(vi.mocked(setGrants).mock.calls.flatMap((call) => call[0])).not.toContain(url);
});
it("refuses unlinked and off-storage preferences without creating settings", async () => {
  const { storage } = await fixture(`<${owner}> <http://schema.org/name> "Example" .`);
  const unlinked = await openTripsStore(fetch, root, owner);
  await unlinked.initialise();
  expect(unlinked.registration).toMatchObject({
    status: "failed",
    message: expect.stringContaining("Set up a private Type Index"),
    cause: { missing: true },
  });
  await expect(storage.head(`${root}settings/`)).rejects.toMatchObject({ code: "not-found" });
  fetch.mockClear();
  const { register } = await fixture(
    `<${owner}> <http://www.w3.org/ns/pim/space#preferencesFile> <https://foreign.example/prefs> .`,
  );
  const offStorage = await openTripsStore(fetch, root, owner);
  await offStorage.initialise();
  expect(offStorage.registration.status).toBe("failed");
  expect(register).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("reads an external identity profile using session fetch and only verifies pod documents", async () => {
  await fixture();
  const identity = "https://id.example/user#me";
  fetch.mockResolvedValue(
    new Response(
      `<${identity}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${root}private/index> .`,
      { headers: { "Content-Type": "text/turtle" } },
    ),
  );
  const store = await openTripsStore(fetch, root, identity);
  await store.initialise();
  expect(fetch).toHaveBeenCalledWith(
    "https://id.example/user",
    expect.objectContaining({ redirect: "error" }),
  );
});
it("propagates storage discovery failure", async () => {
  vi.mocked(createPodClient).mockRejectedValue(new Error("No description"));
  await expect(openTripsStore(fetch, root, owner)).rejects.toThrow("No description");
  expect(setGrants).not.toHaveBeenCalled();
});
it("checks privacy for new trip and booking documents, failing before their content writes", async () => {
  const { storage } = await fixture();
  const store = await openTripsStore(fetch, root, owner);
  await store.initialise();
  vi.mocked(checkOwnerOnly).mockImplementation(async ({ url }) =>
    url.endsWith("/") ? { private: true } : { private: false, reasons: [] },
  );
  const write = vi.spyOn(storage, "write");
  await expect(store.addReservation({ kind: "FlightReservation" })).rejects.toThrow(
    "verify owner-only",
  );
  await expect(
    store.saveTrip({
      id: "pending:new",
      name: "Example",
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      reservations: [],
    }),
  ).rejects.toThrow("verify owner-only");
  expect(write).not.toHaveBeenCalled();
});
// sst-tyyj: an ACP pod works when the deployment supplies a trusted dialect.
it("forwards a trusted ACP dialect to every seal and owner-only verification", async () => {
  const { register } = await fixture();
  const store = await openTripsStore(fetch, root, owner, false, { acpDialect: "ess" });
  await store.initialise();
  expect(vi.mocked(setGrants).mock.calls.length).toBeGreaterThan(0);
  for (const [, , options] of vi.mocked(setGrants).mock.calls)
    expect(options).toMatchObject({ implementation: "ess" });
  expect(vi.mocked(checkOwnerOnly).mock.calls.length).toBeGreaterThan(0);
  for (const [options] of vi.mocked(checkOwnerOnly).mock.calls)
    expect(options).toMatchObject({ acpDialect: "ess" });
  expect(register).toHaveBeenCalledOnce();
});

it("refuses disagreement about the types of readers and who may edit", async () => {
  const { storage } = await fixture();
  const url = `${root}trips/trip.ttl`;
  const read = verifiedReaders(storage, owner, fetch, { editable: () => true, acpDialect: "ess" });
  const webId = "https://traveller.example/#me";
  const reader = { agent: { type: "webid", id: webId }, modes: ["read"] };
  vi.mocked(checkOwnerOnly).mockResolvedValue({
    private: false,
    reasons: [{ subject: "agent", modes: ["read"], reason: "non-owner" }],
  });
  const modes = (resource: unknown[]) =>
    vi
      .mocked(readAccessModes)
      .mockResolvedValue({ resource } as Awaited<ReturnType<typeof readAccessModes>>);
  for (const resource of [
    [{ ...reader, modes: ["control"] }],
    [{ agent: { type: "authenticated" }, modes: ["read"] }],
    [],
    [reader, { agent: { type: "public" }, modes: ["read"] }],
    [{ ...reader, modes: ["read", "write"] }],
  ]) {
    modes(resource);
    await expect(read(url)).rejects.toBeInstanceOf(TripsPrivacyError);
  }
  modes([reader]);
  await expect(read(url)).resolves.toEqual({ people: [webId], link: false, editors: [] });
  expect(readAccessModes).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ implementation: "ess" }),
  );
});
it("only the explicit demo uses its local access rules when present", async () => {
  await fixture();
  const store = await openTripsStore(fetch, root, owner, true);
  const url = `${root}trips/a.ttl`;
  for (const status of [404, 200]) {
    fetch.mockResolvedValueOnce(new Response(null, { status }));
    await store.look([url]);
    expect(store.readers(url)).toEqual(NOBODY);
  }
  expect(checkOwnerOnly).toHaveBeenCalledOnce();
  await store.initialise();
  expect(setGrants).not.toHaveBeenCalled();
  const friend = "https://reader.example/#me";
  vi.mocked(checkOwnerOnly).mockResolvedValue({
    private: false,
    reasons: [{ subject: "agent", reason: "non-owner", modes: ["read", "write"] }],
  });
  vi.mocked(readAccessModes).mockResolvedValue({
    resource: [{ agent: { type: "webid", id: friend }, modes: ["read", "write"] }],
  } as Awaited<ReturnType<typeof readAccessModes>>);
  await store.look([url]);
  expect(store.readers(url)?.editors).toEqual([friend]);
  vi.mocked(checkOwnerOnly).mockRejectedValue(new Error("fixture"));
  await store.look([url]);
  expect(store.readers(url)).toEqual(NOBODY);
});
