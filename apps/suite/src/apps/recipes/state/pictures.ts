// AUTHORED-BY Claude Opus 5.6
import { createGuardedFetch } from "@jeswr/guarded-fetch";
import type { RecipeStore } from "@jeswr/solid-recipe";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";

export interface RecipePictures {
  /** Whether a picture is in the person's own pod, so that showing it contacts nobody else. */
  owned(url: string): boolean;
  /** A picture in the person's own pod, as the file it is. */
  read(url: string): Promise<Blob>;
  /** An address for an <img>. Each picture is fetched once while Recipes is open. */
  show(url: string): Promise<string>;
  /** Fetch a picture from another website. Only after the person asked for it. */
  fetchWeb(url: string): Promise<Blob>;
  dispose(): void;
}

export function createPictures(
  store: Pick<RecipeStore, "ownsPicture" | "readPicture">,
  webFetch: typeof fetch = (input, init) => globalThis.fetch(input, init),
): RecipePictures {
  const shown = new Map<string, Promise<string>>();
  const created: string[] = [];
  let live = true;
  const guarded = createGuardedFetch({
    fetch: webFetch,
    dnsLookup: null,
    maxBytes: 10_485_760,
    maxRedirects: 0,
    timeoutMs: 15_000,
    allowedContentTypes: ["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"],
  });
  const fetchWeb = async (url: string) => {
    const response = await guarded(url, {
      credentials: "omit",
      mode: "cors",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Couldn't load the picture");
    }
    return response.blob();
  };
  return {
    owned: store.ownsPicture,
    read: store.readPicture,
    fetchWeb,
    show(url) {
      const known = shown.get(url);
      if (known) return known;
      const loading = (store.ownsPicture(url) ? store.readPicture(url) : fetchWeb(url)).then(
        (blob) => {
          if (!live) throw new Error("Recipes was closed");
          const address = rasterBlobUrl(blob);
          created.push(address);
          return address;
        },
      );
      shown.set(url, loading);
      // A failure is not remembered, so that opening the recipe again tries again.
      loading.catch(() => shown.delete(url));
      return loading;
    },
    dispose() {
      live = false;
      for (const address of created) URL.revokeObjectURL(address);
    },
  };
}
