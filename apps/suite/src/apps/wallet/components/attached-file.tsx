// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { Button, ErrorState, LoadingSkeleton, PreviewPane } from "@jeswr/suite-ui";
import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import { ZoomIn } from "lucide-react";
import { useEffect, useState } from "react";
import { useWallet } from "../state/wallet-context";
import { usePodAccess } from "./use-pod-access";

/** A local address for a picture, released when it changes or goes. */
export function useBlobUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    let live = true;
    let shown: string | undefined;
    imageBlobUrl(blob).then(
      (next) => {
        if (!live) return URL.revokeObjectURL(next);
        shown = next;
        setUrl(next);
      },
      () => {},
    );
    return () => {
      live = false;
      setUrl(undefined);
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [blob]);
  return url;
}
export function useAttachment(file: string | undefined) {
  const { state } = useWallet();
  const { online } = usePodAccess();
  const [result, setResult] = useState<{ file?: string; blob?: Blob; error?: boolean }>({});
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries the authenticated read
  useEffect(() => {
    // A file never changes, so what has been read stays when the connection goes.
    if (result.blob && result.file === file) return;
    let live = true;
    setResult({});
    if (file && online)
      state.repository.preview(file).then(
        (blob) => live && setResult({ file, blob }),
        () => live && setResult({ error: true }),
      );
    return () => {
      live = false;
    };
  }, [file, state, attempt, online]);
  const { blob, error } = result;
  return {
    blob,
    error,
    /** It has not been read, and there is no connection to read it with. */
    needsConnection: !!file && !blob && !online,
    retry: () => setAttempt((value) => value + 1),
  };
}
export function AttachedFile({ item }: { item: WalletRecord }) {
  const { blob, error, needsConnection, retry } = useAttachment(item.file);
  const image = blob?.type.startsWith("image/") ? blob : undefined;
  const url = useBlobUrl(image);
  const [zoom, setZoom] = useState(false);
  return (
    <section aria-label="Attached file" className="wallet-attachment">
      {needsConnection ? (
        <p role="status" className="wallet-muted">
          The attached file isn't saved on this device. Opening it needs a connection.
        </p>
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
    </section>
  );
}
