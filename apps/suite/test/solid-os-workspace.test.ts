// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { addIriTriple } from "@jeswr/rdf-serialize/wrapper";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { DataFactory, Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import { buildPad, changePad, NOTEPAD, padKind, readPad } from "../src/apps/notes/lib/solid-os-pad";
import { Fields, TYPE } from "../src/lib/solid-os/graph";
import { openWorkspace } from "../src/lib/solid-os/workspace";

const root = "https://pod.example/alice/";
const webId = `${root}profile/card#me`;
const index = `${root}settings/privateTypeIndex.ttl`;
const publicIndex = `${root}settings/publicTypeIndex.ttl`;
const solid = "http://www.w3.org/ns/solid/terms#";
const folder = `${root}Wetland%20diary/`;
const url = `${folder}index.ttl`;
const id = `${url}#this`;
const sample = readFileSync(new URL("./fixtures/solid-os/pad.ttl", import.meta.url), "utf8");
const kind = {
  type: NOTEPAD,
  path: "notes/notepads/",
  file: "index.ttl",
  fragment: "#this",
} as const;

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  before: vi.fn(),
  after: vi.fn(),
  ensure: vi.fn(),
  profile: vi.fn(),
}));
vi.mock("@jeswr/storage-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/storage-client")>()),
  createPodClient: mocks.client,
}));
vi.mock("@jeswr/pod-access", () => ({
  createOwnerOnlyDestinationChecks: (options: { openStorage(): unknown }) => {
    expect(options.openStorage()).toBeDefined();
    expect(options).toMatchObject({ checkPresetAccess: true, acpDialect: "detect" });
    return { verifyPrivateDestination: mocks.before, confirmPrivateWrite: mocks.after };
  },
}));
vi.mock("../src/apps/docs/lib/model/type-index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/apps/docs/lib/model/type-index")>()),
  ensureTypeRegistrations: mocks.ensure,
  discoverProfileLinks: mocks.profile,
}));

const session = {
  webId,
  storageUrl: root,
  fetch: vi.fn(async () => new Response("", { headers: { "content-type": "text/turtle" } })),
};
const turtle = { contentType: "text/turtle" };
const makeContainer = (
  storage: ReturnType<typeof createMemoryStorage>,
  parent: string,
  name: string,
) => storage.create(parent, null, { kind: "container", name });

async function setup() {
  const storage = createMemoryStorage({ root, protocol: "solid" });
  await makeContainer(storage, root, "Wetland diary");
  await storage.create(folder, sample, { name: "index.ttl", ...turtle });
  await makeContainer(storage, root, "settings");
  await storage.create(`${root}settings/`, "", { name: "privateTypeIndex.ttl", ...turtle });
  await storage.create(`${root}settings/`, "", { name: "publicTypeIndex.ttl", ...turtle });
  mocks.client.mockResolvedValue({ storage });
  const workspace = await openWorkspace(session);
  return { storage, workspace };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.profile.mockResolvedValue({ privateIndexes: [index], publicIndexes: [publicIndex] });
  mocks.ensure.mockResolvedValue({ indexUrl: index });
  mocks.before.mockResolvedValue(true);
  mocks.after.mockResolvedValue(true);
});

it("finds the unregistered pad made in mashlib, even if profile discovery fails", async () => {
  const { workspace } = await setup();
  mocks.profile.mockRejectedValueOnce(new Error("No profile"));
  expect((await workspace.find(kind)).map((item) => item.id)).toEqual([id]);
  expect((await workspace.open(kind, folder)).id).toBe(id);
  expect((await workspace.open(kind, id)).id).toBe(id);
  expect((await workspace.open(kind, url)).id).toBe(id);
  await expect(workspace.open(kind, `${url}#unknown`)).rejects.toThrow();
});

it("reads private and public registrations, including SolidOS's untyped Private link", async () => {
  const { workspace, storage } = await setup();
  const nested = (await makeContainer(storage, folder, "second")).url;
  const targets = [
    `${nested}one.ttl#thisPad`,
    `${nested}two.ttl#this`,
    `${nested}three.ttl#this`,
  ] as const;
  for (const name of ["one", "two", "three"]) {
    const address = `${nested}${name}.ttl`;
    await storage.create(nested, "", { name: `${name}.ttl`, ...turtle });
    const { etag } = await storage.head(address);
    await storage.writeRdf(
      address,
      buildPad(`${address}#${name === "one" ? "thisPad" : "this"}`, name, [name], webId),
      { ifMatch: etag as string },
    );
  }
  for (const [address, links] of [
    [
      index,
      [
        ["id1798674156877", targets[0]],
        ["coincidence", targets[2]],
        ["id456", "https://elsewhere.example/data.ttl"],
      ],
    ],
    [
      publicIndex,
      [
        ["normal", targets[1]],
        ["not-a-pad", url],
      ],
    ],
  ] as const) {
    const { dataset, etag } = await storage.readRdf(address);
    for (const [fragment, target] of links) {
      const registration = new Fields(`${address}#${fragment}`, dataset, DataFactory);
      if (address === publicIndex) addIriTriple(registration, TYPE, `${solid}TypeRegistration`);
      addIriTriple(
        registration,
        `${solid}forClass`,
        fragment === "not-a-pad" ? "urn:Other" : NOTEPAD,
      );
      addIriTriple(registration, `${solid}instance`, target);
    }
    await storage.writeRdf(address, dataset, { ifMatch: etag as string });
  }
  const read = vi.spyOn(storage, "readRdf");
  expect((await workspace.find(kind)).map((item) => item.id).sort()).toEqual(
    [id, ...targets.slice(0, 2)].sort(),
  );
  expect(read.mock.calls.every(([address]) => address.startsWith(root))).toBe(true);
  const { dataset, etag } = await storage.readRdf(publicIndex);
  const registration = new Fields(`${publicIndex}#collection`, dataset, DataFactory);
  addIriTriple(registration, TYPE, `${solid}TypeRegistration`);
  addIriTriple(registration, `${solid}forClass`, NOTEPAD);
  addIriTriple(registration, `${solid}instanceContainer`, nested);
  addIriTriple(registration, `${solid}instanceContainer`, "https://elsewhere.example/");
  await storage.create(nested, "", { name: "birds.txt", contentType: "text/plain" });
  await storage.writeRdf(publicIndex, dataset, { ifMatch: etag as string });
  expect((await workspace.find(kind)).map((item) => item.id).sort()).toEqual(
    [id, ...targets].sort(),
  );
});

it("edits just one line with the original version, never blindly retries, and ignores a no-op", async () => {
  const { workspace, storage } = await setup();
  const file = await workspace.open(kind, url);
  const patch = vi.spyOn(storage, "patch");
  await workspace.save(file, new Store([...file.dataset]));
  expect(patch).not.toHaveBeenCalled();
  const changed = changePad(readPad(file), { lines: ["Waders", "A curlew on the bank"] }, webId);
  await workspace.save(file, changed);
  expect(patch).toHaveBeenCalledWith(
    url,
    { kind: "rdf", inserts: [expect.anything()], deletes: [expect.anything()] },
    { ifMatch: file.etag },
  );
  const updated = await workspace.open(kind, url);
  expect(readPad(updated).lines[0]?.text).toBe("Waders");
  expect([...file.dataset].filter((q) => !updated.dataset.has(q))).toHaveLength(1);
  await expect(workspace.save(file, changed)).rejects.toThrow();
  await expect(workspace.save({ ...updated, etag: null }, changed)).rejects.toThrow();
  expect(patch).toHaveBeenCalledTimes(2);
});

it("checks the selected pod, the target class and the file address", async () => {
  const { workspace, storage } = await setup();
  const read = vi.spyOn(storage, "readRdf");
  for (const unsafe of [
    `${root}settings/index.ttl`,
    `${url}.acl`,
    `${url}?x=1`,
    "https://elsewhere.example/index.ttl",
  ])
    await expect(workspace.open(kind, unsafe)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  await expect(workspace.open({ ...kind, type: "urn:Other" }, url)).rejects.toThrow();
  mocks.client.mockResolvedValueOnce({ storage: createMemoryStorage({ protocol: "lws", root }) });
  await expect(openWorkspace(session)).rejects.toThrow();
  await expect(
    openWorkspace({ ...session, storageUrl: "https://elsewhere.example/" }),
  ).rejects.toThrow();
});

async function prepare() {
  const { workspace, storage } = await setup();
  const home = (await makeContainer(storage, root, "notes")).url;
  const pads = (await makeContainer(storage, home, "notepads")).url;
  mocks.before.mockImplementation(async (address: string) => {
    const parent = new URL(".", address).href;
    if (!(await storage.list(pads)).items.some((item) => item.url === parent))
      await makeContainer(storage, pads, parent.slice(pads.length, -1));
    return true;
  });
  return { workspace, storage, pads };
}

const build = (subject: string) => buildPad(subject, "Count", ["Heron"], webId);

it("creates a private pad and registers the subject, keeping the old registration", async () => {
  const { workspace, storage, pads } = await prepare();
  const { file, registered } = await workspace.create(kind, build);
  expect([file.url.startsWith(pads), registered]).toEqual([true, true]);
  expect(file.id).toBe(`${file.url}#this`);
  expect(readPad(file).lines[0]?.text).toBe("Heron");
  expect(mocks.before).toHaveBeenCalledWith(file.url);
  expect(mocks.after).toHaveBeenCalledWith(file.url, { etag: file.etag });
  expect(mocks.ensure).toHaveBeenCalledWith({
    webId,
    podRoot: root,
    fetchImpl: session.fetch,
    registrations: [],
  });
  const second = await workspace.create(kind, build);
  const privateData = (await storage.readRdf(index)).dataset;
  expect(
    [...privateData]
      .filter((q) => q.predicate.value === `${solid}instance`)
      .map((q) => q.object.value)
      .sort(),
  ).toEqual([file.id, second.file.id].sort());
  expect(privateData.size).toBe(6);
  expect((await storage.readRdf(publicIndex)).dataset.size).toBe(0);
  expect((await workspace.find(kind)).map((item) => item.id).sort()).toEqual(
    [id, file.id, second.file.id].sort(),
  );
});

it("refuses an unverified destination and does not publish an unconfirmed write", async () => {
  const { workspace, storage, pads } = await prepare();
  mocks.before.mockResolvedValueOnce(false);
  await expect(workspace.create(kind, build)).rejects.toThrow();
  expect((await storage.list(pads)).items).toHaveLength(0);
  mocks.after.mockResolvedValueOnce(false);
  await expect(workspace.create(kind, build)).rejects.toThrow();
  expect(mocks.ensure).not.toHaveBeenCalled();
});

it("can still find a saved pad by its folder if the private index is unavailable", async () => {
  const { workspace } = await prepare();
  mocks.ensure.mockRejectedValueOnce(new Error("Private index unavailable"));
  const { file, registered } = await workspace.create(kind, build);
  expect(registered).toBe(false);
  expect((await workspace.find(kind)).some((item) => item.id === file.id)).toBe(true);
});

it("keeps looking past missing indexes and other files in the pod root", async () => {
  const { workspace, storage } = await setup();
  await storage.create(root, "", { name: "other.ttl", ...turtle });
  mocks.profile.mockResolvedValue({
    privateIndexes: [`${root}gone.ttl`],
    publicIndexes: [publicIndex],
  });
  expect((await workspace.find(kind)).map((item) => item.id)).toEqual([id]);
});

it("does not patch an unversioned index or delete a file without its own version", async () => {
  const { workspace, storage } = await prepare();
  const head = await storage.head(index);
  vi.spyOn(storage, "head").mockResolvedValueOnce({ ...head, etag: null });
  const patch = vi.spyOn(storage, "patch");
  expect((await workspace.create(kind, build)).registered).toBe(false);
  expect(patch).not.toHaveBeenCalled();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (...args) => ({
    ...(await create(...args)),
    etag: null,
  }));
  const remove = vi.spyOn(storage, "delete");
  mocks.after.mockResolvedValueOnce(false);
  await expect(workspace.create(kind, build)).rejects.toThrow();
  expect(remove).not.toHaveBeenCalled();
});

it("discovers the real Shared Notes tool from a nested, privately linked SolidOS meeting", async () => {
  const { workspace, storage } = await setup();
  const meeting = (await makeContainer(storage, folder, "Estuary meeting")).url;
  const notes = (await makeContainer(storage, meeting, "SharedNotes")).url;
  const readFixture = (name: string) =>
    readFileSync(new URL(`./fixtures/solid-os/${name}.ttl`, import.meta.url), "utf8");
  await storage.create(meeting, readFixture("meeting-tools"), { name: "index.ttl", ...turtle });
  await storage.create(notes, readFixture("shared-notes"), { name: "index.ttl", ...turtle });
  const { dataset, etag } = await storage.readRdf(index);
  const row = new Fields(`${index}#id1798674156877`, dataset, DataFactory);
  const mtg = "http://www.w3.org/ns/pim/meeting#";
  addIriTriple(row, `${solid}forClass`, `${mtg}Meeting`);
  addIriTriple(row, `${solid}instance`, `${meeting}index.ttl#this`);
  await storage.writeRdf(index, dataset, { ifMatch: etag as string });
  const read = vi.spyOn(storage, "readRdf");
  const request = padKind;
  const matches = await workspace.find(request);
  expect(matches.map((f) => f.id).sort()).toEqual([id, `${notes}index.ttl#this`].sort());
  expect(matches.map(readPad).flatMap((p) => p.lines.map((l) => l.text))).toContain(
    "Low tide at six",
  );
  expect(read.mock.calls.every(([url]) => url.startsWith(root))).toBe(true);
  const current = await storage.readRdf(`${meeting}index.ttl`);
  const subject = new Fields(`${meeting}index.ttl#this`, current.dataset, DataFactory);
  addIriTriple(subject, `${mtg}sharedNotes`, "https://elsewhere.example/private.ttl");
  subject.values(`${mtg}sharedNotes`).add(DataFactory.literal("a label"));
  await storage.writeRdf(current.url, current.dataset, { ifMatch: current.etag as string });
  expect((await workspace.find(request)).map((f) => f.id).sort()).toEqual(
    matches.map((f) => f.id).sort(),
  );
  expect(read.mock.calls.every(([url]) => url.startsWith(root))).toBe(true);
});
