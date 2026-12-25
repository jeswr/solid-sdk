// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { Button } from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { decodeRef } from "@/lib/refs";
import { usePodSessionState } from "@/lib/session/pod-session";
import { fileDelimiter, importTitle, readDelimitedText } from "../lib/csv/import";
import { useWorkbookService } from "../state/service";
import { workbookHref } from "./sheets-sidebar";

/** The file to import: a base64url ref or an address, or undefined when it is neither. */
function sourceUrl(src: string): URL | undefined {
  try {
    const url = new URL(/^https?:\/\//.test(src) ? src : decodeRef(src));
    return /^https?:$/.test(url.protocol) ? url : undefined;
  } catch {
    return undefined;
  }
}

function inStorage(storage: string, url: URL): boolean {
  try {
    assertWithinPodScope(storage, url.href);
    return true;
  } catch {
    return false;
  }
}

export function NewSpreadsheet({ src }: { src?: string }) {
  const service = useWorkbookService();
  const session = usePodSessionState();
  const router = useRouter();
  const creation = useRef<Promise<string> | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [agreed, setAgreed] = useState<string>();
  const url = useMemo(() => (src ? sourceUrl(src) : undefined), [src]);
  const storage = session.status === "ready" ? session.session.storageUrl : undefined;
  // A file outside the account's own storage is read only once the person has asked for it.
  const ask =
    url !== undefined && storage !== undefined && agreed !== url.href && !inStorage(storage, url);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries creation
  useEffect(() => {
    if (session.status !== "ready" || ask) return;
    let live = true;
    setError(false);
    creation.current ??= (async () => {
      if (!src) return (await service.create({ title: "Untitled spreadsheet" })).container;
      if (!url) throw new Error("Invalid CSV URL");
      const response = await session.session.fetch(url.href);
      if (!response.ok) throw new Error("Couldn't read this CSV");
      const file = await response.blob();
      const name = decodeURIComponent(url.pathname.split("/").at(-1) || "Imported spreadsheet");
      const { container } = await service.createFromCsv({
        title: importTitle(name),
        csv: await readDelimitedText(file),
        delimiter: fileDelimiter(name, file.type),
      });
      return container;
    })();
    void creation.current.then(
      (container) => {
        if (live) router.replace(workbookHref(container));
      },
      () => {
        if (live) setError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [service, session, router, src, url, ask, attempt]);
  if (ask)
    return (
      <div className="sht-state">
        <h1>Make a spreadsheet from this file?</h1>
        <p>It isn't in your own storage. Its rows will be copied into a new spreadsheet there.</p>
        <p className="sht-source">{url.href}</p>
        <Button onClick={() => setAgreed(url.href)}>Create spreadsheet</Button>
        <Link href="/sheets">Back to spreadsheets</Link>
      </div>
    );
  return (
    <div className="sht-state">
      {error ? (
        <>
          <h1>Couldn't create this spreadsheet</h1>
          <Button
            onClick={() => {
              creation.current = null;
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </Button>
          <Link href="/sheets">Back to spreadsheets</Link>
        </>
      ) : (
        <p role="status">Creating your spreadsheet…</p>
      )}
    </div>
  );
}
