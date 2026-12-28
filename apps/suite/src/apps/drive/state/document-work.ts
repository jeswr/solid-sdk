// AUTHORED-BY Claude Opus 5.6
/**
 * What Docs, Sheets and Slides do to a document of theirs, for Drive's own menus: the same code,
 * loaded only when somebody asks for it.
 */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { appFolderFetch } from "@/lib/app-folder";
import type { PodSession } from "@/lib/session/pod-session";
import { type DriveClient, DriveError, type DriveItem } from "../lib/client/client";
import type { ManagedApp } from "../lib/documents/rules";

async function docs(session: PodSession) {
  const { createDocsStore } = await import("../../docs/lib/model");
  return createDocsStore({
    podRoot: session.storageUrl,
    webId: session.webId,
    fetchImpl: appFolderFetch(session, "docs"),
  });
}
export async function sheetsService(session: PodSession) {
  const { createWorkbookService } = await import("../../sheets/lib/workbook");
  return createWorkbookService({
    fetch: appFolderFetch(session, "sheets"),
    podRoot: session.storageUrl,
    webId: session.webId,
  });
}
async function slides(session: PodSession) {
  const { connectSlides } = await import("../../slides/lib/data/connect");
  return connectSlides(session);
}
const gone = (url: string) => new DriveError("not-found", 404, url);

export async function renameDocument(
  session: PodSession,
  app: ManagedApp,
  url: string,
  title: string,
): Promise<void> {
  if (app === "docs") {
    const store = await docs(session);
    const stored = await store.read(url);
    if (!stored) throw gone(url);
    await store.save(stored, { title });
  } else if (app === "sheets") {
    const service = await sheetsService(session);
    const { version } = await service.open(url);
    await service.rename(url, title, version);
  } else {
    const repository = await slides(session);
    const stored = await repository.read(url);
    await repository.save(stored, { ...stored.deck, name: title });
  }
}

/** Answers the copy's address, and how many of its pictures still belong to the original. */
export async function copyDocument(
  session: PodSession,
  app: ManagedApp,
  url: string,
  title: string,
): Promise<{ url: string; title: string; missing: number }> {
  if (app === "docs") {
    const store = await docs(session);
    const stored = await store.read(url);
    if (!stored) throw gone(url);
    const { copyDocument } = await import("../../docs/editor/copy");
    const copy = await copyDocument(store, stored, session);
    return { url: copy.url, title: copy.data.title ?? title, missing: 0 };
  }
  const named = `${title} (copy)`;
  if (app === "sheets")
    return {
      url: (await (await sheetsService(session)).copy(url, named)).container,
      title: named,
      missing: 0,
    };
  const repository = await slides(session);
  await repository.initialise({ deferRegistration: true });
  const { deck } = await repository.read(url);
  const now = new Date();
  let copy = await repository.create({
    ...deck,
    name: named,
    created: now,
    modified: now,
  });
  const { movePictures, slidePictures } = await import("@jeswr/solid-slides");
  const { copyPictures, picturesToCopy } = await import("../../slides/lib/copy");
  const pictures = picturesToCopy(session, url, deck.slides.flatMap(slidePictures));
  if (pictures.length === 0) return { url: copy.url, title: named, missing: 0 };
  let replaced: ReadonlyMap<string, string> = new Map();
  const missing = await copyPictures(
    {
      session,
      repository,
      store: {
        whenSaved: async () => copy.url,
        replacePictures: (_url, copies) => {
          replaced = copies;
        },
      },
    },
    url,
    copy.url,
    pictures,
  );
  if (replaced.size > 0)
    copy = await repository.save(copy, {
      ...copy.deck,
      slides: copy.deck.slides.map((slide) => movePictures(slide, replaced)),
    });
  return { url: copy.url, title: named, missing };
}

/** Make an empty spreadsheet or presentation. Docs makes its own once something is written. */
export async function createDocument(
  session: PodSession,
  app: Exclude<ManagedApp, "docs">,
): Promise<string> {
  if (app === "sheets")
    return (await (await sheetsService(session)).create({ title: "Untitled spreadsheet" }))
      .container;
  const repository = await slides(session);
  await repository.initialise({ deferRegistration: true });
  const { blankDeck } = await import("../../slides/lib/templates");
  return (await repository.create(blankDeck())).url;
}

/**
 * A presentation's pictures and comments stay where they are when it goes to Trash. As when Slides
 * deletes one, only their owner can open them from then on.
 */
export async function closeDeleted(
  session: PodSession,
  decks: readonly { url: string; name: string }[],
): Promise<void> {
  const [{ closeDeckParts }, { tellStillOpen }] = await Promise.all([
    import("../../slides/lib/data/trash"),
    import("../../slides/components/delete-deck"),
  ]);
  const uploads = async (deck: string) => (await slides(session)).pictures(deck);
  for (const { url, name } of decks)
    await closeDeckParts(session, url, name, uploads, tellStillOpen);
}

/**
 * What has to move to Trash for this item to be gone whole. A document in Docs has a folder
 * beside it with its comments, versions and pictures, and its log of edits is joined up first, so
 * that there are few files to move.
 */
export async function wholeDocument(
  client: DriveClient,
  session: PodSession,
  item: DriveItem,
): Promise<DriveItem[]> {
  const { docContainerUrls } = await import("@jeswr/solid-docs/layout");
  const layout = docContainerUrls(item.url);
  const [document, companion] = await Promise.all([
    client.stat(item.url),
    client.stat(layout.container).catch((error: unknown) => {
      if (error instanceof DriveError && error.kind === "not-found") return undefined;
      throw error;
    }),
  ]);
  const whole: DriveItem = { ...document, app: "docs", name: item.name };
  if (!companion) return [whole];
  const { compactDocumentLog } = await import("../../docs/editor/compact");
  await compactDocumentLog(
    client,
    layout.updateLog,
    createPodScopedFetch(session.storageUrl, { fetch: session.fetch }),
  );
  return [whole, companion];
}
