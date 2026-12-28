// AUTHORED-BY Claude Opus 5.6
import { type DeckRepository, isUploadedTo } from "@jeswr/solid-slides";
import { createConcurrentMapper } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import type { SlidesStore } from "../state/slides-store";
import { loadPicture, picturePlace } from "./data/pictures";

/** The most that copying one presentation adds to the reader's pod. */
export const COPY_PICTURES = 200;
export const COPY_BYTES = 200 * 1024 * 1024;

/**
 * The pictures a copy needs its own files of: those kept with another person's presentation, where
 * access can end, and those uploaded to this one, which are shared and withdrawn along with it.
 */
export function picturesToCopy(
  session: PodSession,
  from: string,
  images: readonly (string | undefined)[],
): string[] {
  return [...new Set(images)].filter(
    (image) =>
      image !== undefined &&
      (picturePlace(session, from, "image", image) === "beside" || isUploadedTo(from, image)),
  ) as string[];
}
/**
 * Gives the presentation at `to`, a copy of the one at `from`, its own files for these pictures.
 * Answers how many it couldn't: those still show for as long as the originals do.
 */
export async function copyPictures(
  {
    store,
    repository,
    session,
  }: {
    store: Pick<SlidesStore, "whenSaved"> & {
      /** Drive collects replacements to save later. Only the editor reports pictures in use. */
      replacePictures:
        | SlidesStore["replacePictures"]
        | ((url: string, copies: ReadonlyMap<string, string>) => void);
    };
    repository: DeckRepository;
    session: PodSession;
  },
  from: string,
  to: string,
  pictures: readonly string[],
  /** Told the new files, once the slides show them. */
  copied?: (pictures: readonly string[]) => void,
): Promise<number> {
  const deck = await store.whenSaved(to);
  if (deck === undefined) return pictures.length;
  const copies = new Map<string, string>();
  let bytes = 0;
  await createConcurrentMapper(3)(pictures.slice(0, COPY_PICTURES), async (image) => {
    try {
      const place = picturePlace(session, from, "image", image);
      const { picture } = await loadPicture(session, place, "image", image);
      bytes += picture.size;
      if (bytes > COPY_BYTES) return;
      const name = `picture.${picture.type.split("/")[1]}`;
      copies.set(image, await repository.uploadImage(picture, name, deck));
    } catch {
      // Counted below.
    }
  });
  const added = store.replacePictures(deck, copies);
  if (added?.length) copied?.(added);
  return pictures.length - copies.size;
}
