// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { Button, ErrorState, LoadingSkeleton, PreviewPane } from "@jeswr/suite-ui";
import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import { ZoomIn } from "lucide-react";
import { useEffect, useState } from "react";
import { readFailure } from "@/shell/lib/read-failure";
import { useWallet } from "../state/wallet-context";
import { AccessDenied } from "./access-denied";
import { usePodAccess } from "./use-pod-access";

/** A local address for a picture, released when it changes or goes. */
export function useBlobUrl(blob: Blob | undefined): string | undefined {
  const [shownUrl, setUrl] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) return;
    let live = true;
    let shown: string | undefined;
    imageBlobUrl(blob).then(
      (next) => {
        if (!live) return URL.revokeObjectURL(next);
        shown = next;
        setUrl({ blob, url: next });
      },
      () => {},
    );
    return () => {
      live = false;
      setUrl(undefined);
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [blob]);
  return shownUrl?.blob === blob ? shownUrl?.url : undefined;
}
function hasFileStorage() {
  try {
    return !!globalThis.indexedDB;
  } catch {
    // Some private tabs throw even when checking whether IndexedDB exists.
    return false;
  }
}
export function useAttachment(file: string | undefined) {
  const { state, files } = useWallet();
  const { online } = usePodAccess();
  const [result, setResult] = useState<{
    state: typeof state;
    file: string;
    blob?: Blob;
    error?: ReturnType<typeof readFailure>;
    missing?: boolean;
  }>();
  const current = result?.state === state && result.file === file ? result : undefined;
  const [attempt, setAttempt] = useState(0);
  const [savedHere, setSavedHere] = useState<boolean>();
  const canRead = files && hasFileStorage();
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries the read. Keep a loaded picture through loss of signal.
  useEffect(() => {
    if (!file || (!online && current?.blob)) return;
    let live = true;
    setResult(undefined);
    setSavedHere(undefined);
    const read = online
      ? files
        ? files.preview(file, state.repository.preview, (saved) => {
            if (!live) return;
            setSavedHere(saved);
            if (saved) state.fileCopied(file);
          })
        : state.repository.preview(file)
      : files?.read(file);
    read?.then(
      (blob) => live && setResult({ state, file, ...(blob ? { blob } : { missing: true }) }),
      (reason) => live && setResult({ state, file, error: readFailure(reason) }),
    );
    return () => {
      live = false;
    };
  }, [file, state, attempt, online, files]);
  return {
    blob: current?.blob,
    error: current?.error,
    copyStatus:
      online && files && current?.blob && savedHere !== undefined
        ? savedHere
          ? attempt
            ? "retried"
            : undefined
          : "failed"
        : undefined,
    /** It has not been read, and there is no connection to read it with. */
    needsConnection: !!file && !online && !current?.blob && (!canRead || current?.missing),
    retry: () => setAttempt((value) => value + 1),
  };
}
export function AttachedFile({ item }: { item: WalletRecord }) {
  const { blob, error, needsConnection, retry, copyStatus } = useAttachment(item.file);
  const image = blob?.type.startsWith("image/") ? blob : undefined;
  const url = useBlobUrl(image);
  const [zoom, setZoom] = useState(false);
  return (
    <section aria-label="Attached file" className="wallet-attachment">
      {needsConnection ? (
        <p role="status" className="wallet-muted">
          The attached file isn't saved on this device. Opening it needs a connection.
        </p>
      ) : error === "forbidden" ? (
        <AccessDenied file retry={retry} />
      ) : error ? (
        <ErrorState error="unreachable" actions={{ retry }}>
          <p>Couldn't open the attached file. Check your connection and try again.</p>
        </ErrorState>
      ) : !blob || (image && !url) ? (
        <LoadingSkeleton preset="list" label="Opening the attached file" />
      ) : image && !zoom ? (
        <>
          {/* biome-ignore lint/performance/noImgElement: a private file held in memory, which the image optimiser cannot fetch */}
          <img src={url} alt={item.name} />
          <Button variant="outline" onClick={() => setZoom(true)}>
            <ZoomIn aria-hidden="true" /> Look closer
          </Button>
        </>
      ) : (
        <PreviewPane source={{ name: item.name, blob, contentType: blob.type }} />
      )}
      {copyStatus === "failed" && (
        <>
          <p role="status" className="wallet-muted">
            Couldn't save this file offline. Check that the browser has space.
          </p>
          <Button variant="outline" onClick={retry}>
            Try saving offline again
          </Button>
        </>
      )}
      {copyStatus === "retried" && (
        <p role="status" className="wallet-muted">
          {image ? "Photo" : "PDF"} saved for offline use.
        </p>
      )}
    </section>
  );
}
