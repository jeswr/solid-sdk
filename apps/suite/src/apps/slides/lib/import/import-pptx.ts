// AUTHORED-BY Claude Opus 5.6
/** Turns a PowerPoint file into a presentation in the pod, pictures included. */
import {
  type Deck,
  type DeckRepository,
  type StoredDeck,
  serializeDeck,
} from "@jeswr/solid-slides";
import { createConcurrentMapper } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import { turnedAway } from "../access-error";
import { connectSlides } from "../data/connect";
import { withoutLoneGroups } from "../groups";
import { croppedPicture } from "./crop";
import { ImportFileError, importProblem, type Skipped, skip } from "./files";
import { tooLarge } from "./package";
import { type ImportedPicture, readPptx } from "./pptx-read";

/** How many of a presentation's pictures are saved. */
export type PictureProgress = (done: number, total: number) => void;
export interface ImportedPresentation {
  item: StoredDeck;
  skipped: Skipped;
}
/**
 * The file is read in full before anything is written, so one that can't be read leaves nothing
 * behind. If saving then fails, what was already saved is removed again.
 */
export async function importPptx(
  file: File,
  repository: Pick<
    DeckRepository,
    "create" | "read" | "save" | "remove" | "uploadImage" | "discardImage"
  >,
  progress: PictureProgress = () => {},
): Promise<ImportedPresentation> {
  const problem = importProblem(file);
  if (problem) throw new ImportFileError(problem);
  const { deck, pictures, skipped } = readPptx(new Uint8Array(await file.arrayBuffer()), file.name);
  let item: StoredDeck | undefined;
  const saved = new Map<ImportedPicture, string>();
  const uncut = new Set<ImportedPicture>();
  try {
    // The initial version must also be usable if no picture upload ever finishes.
    const created = await repository.create(withPictures(deck, pictures, saved));
    item = created;
    const wanted = [...new Set(pictures.values())];
    let done = 0;
    await createConcurrentMapper(3)(wanted, async (picture) => {
      progress(done, wanted.length);
      try {
        const { crop, file, name } = picture;
        const cut = crop && (await croppedPicture(file, crop));
        if (crop && !cut) uncut.add(picture);
        saved.set(picture, await repository.uploadImage(cut ?? file, name, created.url));
      } catch {
        // Counted below: the rest of the presentation is still worth having.
      }
      progress(++done, wanted.length);
    });
    if (saved.size) item = await repository.save(created, withPictures(deck, pictures, saved));
  } catch (error) {
    if (item)
      await takeBack(repository, item, withPictures(deck, pictures, saved), [...saved.values()]);
    if (turnedAway(error))
      throw new ImportFileError(
        "You don’t have permission to save this presentation. Check access to your Slides folder and try again.",
      );
    if (error instanceof RangeError) throw tooLarge();
    throw new ImportFileError(
      "The presentation couldn't be saved to your pod. Check your connection and try again.",
    );
  }
  for (const { id, position, objects = [] } of deck.slides) {
    // The slide's own picture may also be one of its objects.
    const shown = new Set(
      [id, ...objects.map((object) => object.id)].map((id) => pictures.get(id)),
    );
    for (const picture of shown) {
      if (!picture) continue;
      if (!saved.has(picture)) skip(skipped, "unsavedPicture", position + 1);
      else if (uncut.has(picture)) skip(skipped, "crop", position + 1);
    }
  }
  return { item, skipped };
}
/** The pictures go only once the presentation has: one left behind must not lose them. */
async function takeBack(
  repository: Pick<DeckRepository, "read" | "remove" | "discardImage">,
  item: StoredDeck,
  attempted: Deck,
  pictures: readonly string[],
) {
  try {
    try {
      await repository.remove(item);
    } catch {
      // The save may have arrived without its answer. Only remove that exact version on retry.
      const current = await repository.read(item.url);
      if (
        (await serializeDeck(item.url, current.deck)) !== (await serializeDeck(item.url, attempted))
      )
        return;
      await repository.remove(current);
    }
  } catch {
    return;
  }
  await Promise.allSettled(pictures.map((url) => repository.discardImage(item.url, url)));
}
const withPictures = (
  deck: Deck,
  pictures: ReadonlyMap<string, ImportedPicture>,
  saved: ReadonlyMap<ImportedPicture, string>,
): Deck => ({
  ...deck,
  slides: deck.slides.map((slide) => {
    const shown = <T extends { id: string }>(holder: T): T => {
      const image = saved.get(pictures.get(holder.id) as ImportedPicture);
      return image ? { ...holder, image } : holder;
    };
    const { objects, ...rest } = shown(slide);
    // One whose picture couldn't be saved would be an empty box.
    const kept = objects?.map(shown).filter(({ id, image }) => image || !pictures.has(id));
    return kept?.length ? { ...rest, objects: withoutLoneGroups(kept) } : rest;
  }),
});

/**
 * For other apps, such as Drive's "Open with Slides": imports a file with only a session, and
 * answers the new presentation's address and what stayed behind (`skippedLines` words it).
 */
export async function importPresentation(
  file: File,
  session: PodSession,
  progress?: PictureProgress,
): Promise<{ url: string; skipped: Skipped }> {
  const repository = await connectSlides(session);
  await repository.initialise({ deferRegistration: true });
  const { item, skipped } = await importPptx(file, repository, progress);
  return { url: item.url, skipped };
}
