// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { normalizePodBase, podScopedUrl, refuseRedirects } from "@jeswr/guarded-fetch";
import { createOwnerOnlyDestinationChecks } from "@jeswr/pod-access";
import { isGrantableTarget } from "@jeswr/pod-access/roles";
import { serialize } from "@jeswr/rdf-serialize";
import { createPodClient } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import { DatasetWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { readRdf } from "@/apps/docs/lib/model/rdf-io";
import {
  discoverProfileLinks,
  ensureTypeRegistrations,
  TypeRegistration,
} from "@/apps/docs/lib/model/type-index";
import { mapConcurrent } from "../parallel";
import type { PodSession } from "../session/types";
import { isStrongEtag } from "../strong-etag";
import { Fields, type SolidOsFile } from "./graph";

export interface SolidOsKind {
  type: string;
  path: string;
  file: string;
  fragment: string;
  via?: { kind: SolidOsKind; predicate: string };
}

type Account = Pick<PodSession, "webId" | "storageUrl" | "fetch"> & { publicFetch?: typeof fetch };
const SOLID = "http://www.w3.org/ns/solid/terms#";
const LIMIT = 60;

class LocalGraph extends DatasetWrapper {
  subjects(type: string) {
    return this.instancesOf(type, Fields);
  }

  *registrations(index: string, type: string) {
    for (const row of this.subjectsOf(`${SOLID}forClass`, TypeRegistration)) {
      if (!row.forClasses.has(type)) continue;
      // solid-ui 5.1.0 login/login.ts:247–254 writes a local #id<time>
      // without rdf:type. Never infer a registration from unrelated subjects.
      if (
        row.types.has(`${SOLID}TypeRegistration`) ||
        (!row.types.size &&
          row.value.startsWith(index) &&
          /^#id\d+$/.test(row.value.slice(index.length)))
      )
        yield row;
    }
  }
}

export async function openWorkspace(account: Account) {
  const { webId, fetch: fetchImpl, publicFetch } = account;
  const root = normalizePodBase(account.storageUrl);
  const { storage } = await createPodClient({ storage: root, fetch: fetchImpl });
  if (storage.protocol !== "solid" || storage.root !== root) throw new Error("Choose a Solid pod.");

  function check(url: string) {
    if (!isGrantableTarget(url, root)) throw new Error("Choose a file on this pod.");
  }

  async function read(url: string): Promise<SolidOsFile> {
    check(url);
    return { ...(await storage.readRdf(url, { revalidate: true })), id: url };
  }

  async function subjects(kind: SolidOsKind, address: string, links?: Set<string>) {
    const target = new URL(address);
    const fragment = target.hash;
    target.hash = "";
    const url = target.href.endsWith("/") ? target.href + kind.file : target.href;
    const file = await read(url);
    const data = new LocalGraph(file.dataset, DataFactory);
    const local = ({ value }: Fields) =>
      fragment ? value === url + fragment : value === url || value.startsWith(`${url}#`);
    // Follow one explicit hop, e.g. meeting-pane 4.1.0 sharedNotes.
    // A target still has to be in this pod and declare the expected class.
    if (links && kind.via) {
      for (const source of [...data.subjects(kind.via.kind.type)].filter(local))
        for (const target of source.values(kind.via.predicate))
          if (target.termType === "NamedNode") links.add(target.value);
    }
    return [...data.subjects(kind.type)].filter(local).map(({ value }) => ({ ...file, id: value }));
  }

  async function open(kind: SolidOsKind, address: string): Promise<SolidOsFile> {
    const matches = await subjects(kind, address);
    if (!matches[0] || matches.length !== 1)
      throw new Error("Check the address, including the part after #.");
    return matches[0];
  }

  async function indexes() {
    const profileFetch = publicFetch ?? refuseRedirects(fetchImpl);
    const profile = await readRdf(webId, profileFetch);
    const links = await discoverProfileLinks(
      webId,
      profile.dataset,
      fetchImpl,
      root,
      false,
      publicFetch,
    );
    return [...links.privateIndexes, ...links.publicIndexes].filter((url) =>
      podScopedUrl(root, url),
    );
  }

  // Besides registered instances, look in our own folder and direct children
  // of the pod root. SolidOS's New menu makes a folder but no registration.
  async function find(kind: SolidOsKind): Promise<SolidOsFile[]> {
    const candidates = new Set<string>();
    const sources = kind.via ? [kind, kind.via.kind] : [kind];
    const folders = new Set(sources.map((source) => root + source.path));
    for (const index of (await indexes().catch(() => [])).slice(0, 8)) {
      const file = await storage.readRdf(index, { revalidate: true }).catch(() => null);
      if (!file) continue;
      const graph = new LocalGraph(file.dataset, DataFactory);
      for (const source of sources)
        for (const row of graph.registrations(index, source.type)) {
          for (const id of row.instances) candidates.add(id);
          for (const folder of row.instanceContainers)
            if (isGrantableTarget(folder, root)) folders.add(folder);
        }
    }
    for (const folder of [...folders].slice(0, 8).concat(root)) {
      const listing = await storage.list(folder, { revalidate: true }).catch(() => null);
      if (!listing) continue;
      for (const item of listing.items) {
        if (item.kind === "container") candidates.add(item.url + kind.file);
        else if (folder !== root && item.url.endsWith(".ttl")) candidates.add(item.url);
      }
    }
    const links = new Set<string>();
    const results = await mapConcurrent(
      [...candidates].slice(0, LIMIT),
      (url) => subjects(kind, url, links).catch(() => []),
      4,
    );
    results.push(
      ...(await mapConcurrent(
        [...links].slice(0, LIMIT),
        (url) => subjects(kind, url).catch(() => []),
        4,
      )),
    );
    return [...new Map(results.flat().map((file) => [file.id, file])).values()];
  }

  async function save(file: SolidOsFile, dataset: DatasetCore) {
    check(file.url);
    if (!isStrongEtag(file.etag)) throw new Error("Reopen the file to check its version.");
    const deletes = [...file.dataset].filter((q) => !dataset.has(q));
    const inserts = [...dataset].filter((q) => !file.dataset.has(q));
    if (inserts.length || deletes.length)
      await storage.patch(file.url, { kind: "rdf", inserts, deletes }, { ifMatch: file.etag });
  }

  async function register(kind: SolidOsKind, id: string) {
    // Bootstrap and verify the private index using the same checks as Docs.
    const { indexUrl } = await ensureTypeRegistrations({
      webId,
      podRoot: root,
      fetchImpl,
      registrations: [],
    });
    const { etag } = await storage.head(indexUrl, { revalidate: true });
    if (!isStrongEtag(etag)) return false;
    const additions = new Store();
    const row = new TypeRegistration(
      `${indexUrl}#id${crypto.randomUUID()}`,
      additions,
      DataFactory,
    );
    row.markRegistration();
    row.forClass = kind.type;
    row.instance = id;
    await storage.patch(
      indexUrl,
      { kind: "rdf", inserts: [...additions], deletes: [] },
      { ifMatch: etag },
    );
    return true;
  }

  async function create(kind: SolidOsKind, build: (id: string) => DatasetCore) {
    const folder = `${root}${kind.path}${crypto.randomUUID()}/`;
    const url = folder + kind.file;
    const id = url + kind.fragment;
    check(url);
    const body = await serialize([...build(id)]);
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId: webId,
      openStorage: () => storage,
      checkPresetAccess: true,
      acpDialect: "detect",
    });
    if (!(await checks.verifyPrivateDestination(url))) throw new Error("Choose a private folder.");
    const receipt = await storage.create(folder, body, {
      contentType: "text/turtle",
      exactUrl: url,
    });
    const version = receipt.etag === null ? {} : { etag: receipt.etag };
    if (!(await checks.confirmPrivateWrite(url, version))) {
      if (receipt.etagSource === "response" && isStrongEtag(receipt.etag))
        await storage.delete(url, { ifMatch: receipt.etag });
      throw new Error("Check who can see the new file.");
    }
    const file = await open(kind, id);
    const registered = await register(kind, id).catch(() => false);
    return { file, registered };
  }

  return { read, open, find, save, create };
}

export type SolidOsWorkspace = Awaited<ReturnType<typeof openWorkspace>>;
