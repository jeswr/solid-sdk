// AUTHORED-BY Codex

import { RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { SolidPersistence } from "@jeswr/y-solid";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { generateHTML, getSchema, type JSONContent } from "@tiptap/react";
import {
  prosemirrorJSONToYDoc,
  prosemirrorToYXmlFragment,
  yDocToProsemirrorJSON,
} from "@tiptap/y-tiptap";
import { DataFactory, Store } from "n3";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import type { PodSession } from "@/lib/session/pod-session";
import { trashIndexFrom } from "../../drive/lib/operations/trash-index";
import {
  embedFootnotes,
  footnotesOf,
  withFootnotes,
  writeFootnotes,
} from "../lib/editor/footnotes";
import { wordCount } from "../lib/editor/logic";
import {
  embeddedPageSetup,
  embedPageSetup,
  type PageSetup,
  readPageSetup,
  writePageSetup,
} from "../lib/editor/page-setup";
import {
  type CopyState,
  DOCUMENT_BUDGET,
  type DocsStore,
  docContainerUrls,
  isDirectChild,
  parseDocument,
  readRdf,
  type StoredDocument,
  serializeTurtle,
} from "../lib/model";
import { DocumentReplacedError, sameIncarnation } from "../lib/model/incarnation";
import { type DocumentVersion, DocumentVersionStore } from "../lib/model/versions";
import { documentScopedFetch } from "./document-fetch";
import { baseExtensions } from "./extensions";
import { loadDocument } from "./persistence";
import { pendingPictures, pictureOwner, readPicture } from "./picture-queue";
import { pictureUpload } from "./picture-uploads";
import { DocumentUpdateStore } from "./update-store";
import { relocateAttributes } from "./url-attributes";

/** Resolve only a reciprocal trash pair belonging to the retired incarnation. */
async function trashedAssets(
  stored: StoredDocument,
  session: PodSession,
): Promise<string | undefined> {
  const http = createPodScopedFetch(session.storageUrl, { fetch: session.fetch });
  const trash = new URL("drive/.trash/", session.storageUrl).href;
  const inSlot = (url: string) => {
    const folder = new URL(".", url).href;
    const slot = url.endsWith("/") ? new URL("..", url).href : folder;
    return (
      isDirectChild(slot.slice(0, -1), trash) &&
      isDirectChild(url.endsWith("/") ? url.slice(0, -1) : url, slot)
    );
  };
  try {
    const { dataset } = await readRdf(`${trash}index.ttl`, http);
    const index = trashIndexFrom(dataset);
    for (const record of index.records) {
      if (record.originalLocation !== stored.url || !inSlot(record.value)) continue;
      const pair = record.pairedWith;
      if (!pair || !inSlot(pair)) continue;
      const companion = index.record(pair);
      if (
        companion.originalLocation !== docContainerUrls(stored.url).container ||
        companion.pairedWith !== record.value ||
        !pair.endsWith("/")
      )
        continue;
      const snapshot = parseDocument(
        stored.url,
        (await readRdf(record.value, http, DOCUMENT_BUDGET)).dataset,
      );
      if (snapshot?.instanceId && snapshot.instanceId === stored.data.instanceId)
        return `${pair}assets/`;
    }
  } catch (error) {
    if (!(error instanceof RdfFetchError && [403, 404, 410].includes(error.status ?? 0)))
      throw error;
  }
  return undefined;
}

export async function copyDocument(
  store: DocsStore,
  stored: StoredDocument,
  session: PodSession,
  live?: JSONContent,
  options: Pick<CopyState, "reservation" | "onReserved"> & {
    /** The header, footer and page numbers, when newer than what the document last took. */
    page?: PageSetup;
    recovery?: {
      update: number[] | undefined;
      onUpdate: (update: number[]) => Promise<void>;
    };
  } = {},
) {
  const extensions = baseExtensions(session.fetch);
  const source = live
    ? { json: live, page: embeddedPageSetup(stored.data.body) }
    : await loadDocument(stored.url, session, stored);
  const captured = structuredClone(source.json);
  const page = options.page ?? source.page;
  const assets: string[] = [];
  function visit(node: JSONContent, mapping?: ReadonlyMap<string, string>) {
    // A copy owns a fresh comments container. Keep the text without links to old threads.
    if (node.marks) node.marks = node.marks.filter((mark) => mark.type !== "comment");
    if (node.type === "image" && node.attrs?.src) {
      const source = String(node.attrs.src);
      if (mapping?.get(source) === "") {
        const alt = String(node.attrs.alt ?? "");
        node.type = "paragraph";
        delete node.attrs;
        node.content = [{ type: "text", text: `[Image unavailable${alt ? `: ${alt}` : ""}]` }];
      } else if (!mapping && isDirectChild(source, docContainerUrls(stored.url).assets))
        assets.push(source);
    }
    node.content?.forEach((child) => {
      visit(child, mapping);
    });
  }
  visit(captured);
  const historyAssets = new Set<string>();
  const missingHistoryAssets = new Set<string>();
  function visitHistory(node: JSONContent) {
    if (node.type === "image" && node.attrs?.src) {
      const source = String(node.attrs.src);
      if (isDirectChild(source, docContainerUrls(stored.url).assets)) historyAssets.add(source);
    }
    node.content?.forEach(visitHistory);
  }
  let trash: Promise<string | undefined> | undefined;
  const sourceVersions = docContainerUrls(stored.url).versions;
  let historyContainer: string | undefined = sourceVersions;
  if (options.recovery) {
    let active: StoredDocument | undefined;
    try {
      active = await store.read(stored.url);
    } catch (error) {
      if (!(error instanceof RdfFetchError && [403, 404, 410].includes(error.status ?? 0)))
        throw error;
    }
    if (!active || !sameIncarnation(stored, active)) {
      // A replacement at the old slug owns a different history. Prefer the
      // retired incarnation's reciprocal trash record, just as for its assets.
      trash = trashedAssets(stored, session);
      const assets = await trash;
      historyContainer = assets ? new URL("../versions/", assets).href : undefined;
    }
  }
  const historical: { version: DocumentVersion; json: JSONContent; page: PageSetup }[] = [];
  if (historyContainer) {
    const physical = historyContainer;
    const historyHttp: typeof fetch = async (input, init) => {
      const url = String(input);
      if (physical !== sourceVersions && isDirectChild(url, physical) && url.endsWith(".ttl")) {
        // Archived metadata retains its original subject and binary links. Rebase
        // only the in-memory read, leaving Drive's archived payload untouched.
        const { dataset } = await readRdf(url, session.fetch);
        const relocated = new Store();
        const relocate = (iri: string) =>
          iri.startsWith(sourceVersions) ? physical + iri.slice(sourceVersions.length) : iri;
        for (const quad of dataset) {
          const subject =
            quad.subject.termType === "NamedNode"
              ? DataFactory.namedNode(relocate(quad.subject.value))
              : quad.subject;
          const object =
            quad.object.termType === "NamedNode"
              ? DataFactory.namedNode(relocate(quad.object.value))
              : quad.object;
          SetFrom.subjectPredicate(
            new TermWrapper(subject, relocated, DataFactory),
            quad.predicate.value,
            TermAs.term,
            TermFrom.itself,
          ).add(object);
        }
        return new Response(await serializeTurtle(relocated), {
          headers: { "content-type": "text/turtle" },
        });
      }
      return session.fetch(input, init);
    };
    const history = new DocumentVersionStore(physical, historyHttp);
    // History is best effort: an unreadable, corrupt or foreign version is left
    // behind rather than blocking the copy (or a recovery of unsaved edits).
    const versions = await history.list().catch((error: unknown) => {
      console.warn("Couldn't read version history for the copy", error);
      return [];
    });
    for (const version of versions) {
      let snapshot: Doc;
      try {
        snapshot = await history.load(version, stored.data.instanceId as string);
      } catch (error) {
        console.warn("Skipped an unreadable version while copying", error);
        continue;
      }
      try {
        const json = withFootnotes(yDocToProsemirrorJSON(snapshot) as JSONContent, snapshot);
        visitHistory(json);
        historical.push({ version, json, page: readPageSetup(snapshot) });
      } finally {
        snapshot.destroy();
      }
    }
    // Images only an old version uses may have been deleted since; they become
    // placeholders in that version instead of failing a normal copy.
    await Promise.all(
      [...historyAssets]
        .filter((asset) => !assets.includes(asset))
        .map(async (asset) => {
          const response = await session
            .fetch(asset, { method: "HEAD", redirect: "error" })
            .catch(() => undefined);
          if (response?.ok) assets.push(asset);
          else missingHistoryAssets.add(asset);
        }),
    );
  }
  const remap = (mapping: ReadonlyMap<string, string>) => {
    const json = structuredClone(captured);
    visit(json, mapping);
    return relocateAttributes(json, (iri) => mapping.get(iri) || iri);
  };
  let merged: { json: JSONContent; page: PageSetup } | undefined;
  const recoveryFetch = createPodScopedFetch(session.storageUrl, { fetch: session.fetch });
  const readRetired = async (asset: string) => {
    // Prefer this incarnation's recorded assets even if its old URLs now
    // return a replacement document's images with the same filenames.
    trash ??= trashedAssets(stored, session);
    const folder = await trash;
    if (folder) return recoveryFetch(`${folder}${new URL(asset).pathname.split("/").at(-1)}`);
    // Once trash is gone, a new occupant's identically named asset is
    // not a substitute for the retired document's uploaded image.
    try {
      const active = await store.read(stored.url);
      if (!active || !sameIncarnation(stored, active)) return new Response(null, { status: 404 });
    } catch (error) {
      if (error instanceof RdfFetchError && [403, 404, 410].includes(error.status ?? 0))
        return new Response(null, { status: 404 });
      throw error;
    }
    // The opened document may be in someone else's pod: its own folder is in scope too.
    const picture = await documentScopedFetch(session, () => stored.url)(asset);
    // A picture that may no longer be read doesn't hold back the words around it.
    return picture.status === 403 ? new Response(null, { status: 404 }) : picture;
  };
  const owner = pictureOwner(session, stored);
  const local = new Map<string, Blob>();
  if (owner && assets.length) {
    const needed = new Set(assets);
    for (const { url, instanceId, src } of await pendingPictures(owner)) {
      if (url !== owner.url || instanceId !== owner.instanceId || !needed.has(src)) continue;
      const pending = await readPicture(owner, src);
      if (pending) local.set(src, pending.file);
    }
  }
  return store.makeCopy(stored, {
    ...options,
    mergeExisting: !!options.recovery,
    assets,
    // One picture that never reached the pod doesn't hold back the words around it.
    allowMissingAssets: true,
    readAsset: (asset: string) => {
      const unsent = pictureUpload(asset, owner)?.file ?? local.get(asset);
      if (unsent)
        return Promise.resolve(new Response(unsent, { headers: { "content-type": unsent.type } }));
      return options.recovery ? readRetired(asset) : undefined;
    },
    snapshot: (mapping) => {
      const json = merged?.json ?? remap(mapping);
      return {
        body: embedPageSetup(
          embedFootnotes(generateHTML(json, extensions), footnotesOf(json)),
          merged?.page ?? page,
        ),
        format: "text/html",
        wordCount: wordCount(json).words,
      };
    },
    persistFullState: async (container, fetchImpl, mapping, instanceId) => {
      const doc = new Doc();
      const url = `${container.slice(0, -"/updates/".length)}.ttl`;
      const provider = new SolidPersistence({
        doc,
        store: new DocumentUpdateStore(
          container,
          fetchImpl,
          async () => {
            const remote = await store.read(url);
            if (
              !remote ||
              !sameIncarnation({ url, data: { instanceId } }, remote) ||
              remote.data.updateLog !== container
            )
              throw new DocumentReplacedError();
          },
          true,
          instanceId,
        ),
      });
      try {
        await provider.whenSynced;
        if (instanceId) doc.getMap("document").set("instanceId", instanceId);
        const content = remap(mapping);
        const fragment = doc.getXmlFragment("prosemirror");
        if (options.recovery) {
          // Translate local intent on its own durable CRDT, never on the copy's
          // live history. Retries reuse these identities and append commutative
          // updates, retaining edits made to the visible copy by other clients.
          const intent = new Doc();
          try {
            if (options.recovery.update)
              applyUpdate(intent, new Uint8Array(options.recovery.update));
            prosemirrorToYXmlFragment(
              getSchema(extensions).nodeFromJSON(content),
              intent.getXmlFragment("prosemirror"),
            );
            writeFootnotes(intent, footnotesOf(content));
            writePageSetup(intent, page);
            if (instanceId) intent.getMap("document").set("instanceId", instanceId);
            const update = encodeStateAsUpdate(intent);
            // Persist before the append: a lost acknowledgement must not cause
            // the next attempt to seed fresh identities and duplicate content.
            await options.recovery.onUpdate(Array.from(update));
            applyUpdate(doc, update);
          } finally {
            intent.destroy();
          }
        } else if (!fragment.length) {
          const seed = prosemirrorJSONToYDoc(getSchema(extensions), content, "prosemirror");
          writeFootnotes(seed, footnotesOf(content));
          writePageSetup(seed, page);
          applyUpdate(doc, encodeStateAsUpdate(seed));
          seed.destroy();
        }
        await provider.persistFullState();
        const target = docContainerUrls(url).versions;
        const versionStore = new DocumentVersionStore(target, fetchImpl);
        const historyMapping = new Map(mapping);
        for (const asset of missingHistoryAssets) historyMapping.set(asset, "");
        for (const { version, json, page: versionPage } of historical) {
          const content = structuredClone(json);
          visit(content, historyMapping);
          const relocated = relocateAttributes(content, (iri) => mapping.get(iri) || iri);
          const snapshot = prosemirrorJSONToYDoc(getSchema(extensions), relocated);
          try {
            writeFootnotes(snapshot, footnotesOf(relocated));
            writePageSetup(snapshot, versionPage);
            snapshot.getMap("document").set("instanceId", instanceId);
            // Keep the source names so a resumed copy rewrites (412) rather than duplicates.
            await versionStore.write(
              {
                url: `${target}${version.url.split("/").at(-1)}`,
                snapshot: `${target}${version.snapshot.split("/").at(-1)}`,
                created: version.created,
                kind: version.kind,
                name: version.name,
                creator: version.creator,
              },
              encodeStateAsUpdate(snapshot),
            );
          } finally {
            snapshot.destroy();
          }
        }
        if (options.recovery)
          merged = {
            json: withFootnotes(yDocToProsemirrorJSON(doc) as JSONContent, doc),
            page: readPageSetup(doc),
          };
      } finally {
        provider.destroy();
        doc.destroy();
      }
    },
  });
}
