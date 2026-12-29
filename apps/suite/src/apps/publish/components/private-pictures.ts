// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useEffect, useMemo, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { LARGEST_FILE } from "../lib/pictures";

/** Pictures are private until published, so they are read as their owner and held in memory. */
const read = new WeakMap<PodSession, Map<string, Promise<string>>>();
const ready = new WeakMap<PodSession, Map<string, string>>();
function cached(session: PodSession) {
  let loading = read.get(session);
  let loaded = ready.get(session);
  if (!loading || !loaded) {
    loading = new Map();
    loaded = new Map();
    read.set(session, loading);
    ready.set(session, loaded);
  }
  return { loading, loaded };
}
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
export function loadPicture(session: PodSession, url: string): Promise<string> {
  const { loading, loaded } = cached(session);
  let picture = loading.get(url);
  if (!picture) {
    picture = (async () => {
      const response = await session.fetch(url, {
        redirect: "error",
        headers: { accept: "image/*" },
      });
      if (!response.ok) throw new Error("This picture can't be read.");
      const type = response.headers.get("content-type")?.split(";")[0]?.toLowerCase() ?? "";
      const reader = response.body?.getReader();
      if (!reader) throw new Error("This picture can't be read.");
      const chunks: BlobPart[] = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > LARGEST_FILE) {
          await reader.cancel();
          throw new Error("This picture is too large.");
        }
        chunks.push(value as Uint8Array<ArrayBuffer>);
      }
      const value = await dataUrl(
        new Blob(chunks, {
          type: /^image\/(?:png|jpeg|gif|webp)$/.test(type) ? type : "image/png",
        }),
      );
      loaded.set(url, value);
      return value;
    })();
    picture.catch(() => loading.delete(url));
    loading.set(url, picture);
  }
  return picture;
}
/** Show a picture just added without fetching it back. */
export async function rememberPicture(session: PodSession, url: string, blob: Blob) {
  const { loading, loaded } = cached(session);
  const value = await dataUrl(blob);
  loaded.set(url, value);
  loading.set(url, Promise.resolve(value));
}
/** The pictures that can be shown now; renders again as the others arrive. */
export function usePictures(
  session: PodSession,
  urls: readonly string[],
): { loaded: ReadonlyMap<string, string>; failed: boolean } {
  const wanted = urls.join("\n");
  const [arrivals, setArrivals] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    for (const url of wanted ? wanted.split("\n") : [])
      if (!cached(session).loaded.has(url))
        void loadPicture(session, url).then(
          () => alive && setArrivals((count) => count + 1),
          () => alive && setFailed(true),
        );
    return () => {
      alive = false;
    };
  }, [session, wanted]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a picture's arrival changes the map
  const loaded = useMemo(
    () => new Map([...cached(session).loaded].filter(([url]) => wanted.includes(url))),
    [session, wanted, arrivals],
  );
  return { loaded, failed };
}
