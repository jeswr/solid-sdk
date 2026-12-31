// AUTHORED-BY Codex GPT-6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Download, ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { saveBlob, saveMimeType } from "@/lib/native/save-file";
import { boundedRead } from "@/lib/session/bounded-read";
import "./unplayable-media.css";

/** The verified local copy, or the same scoped read as the player, on request only. */
export type MediaOriginal = {
  name: string;
  active?: (() => boolean) | undefined;
} & (
  | { blob: Blob; url: string; downloadAs?: string }
  | { read(signal: AbortSignal): Promise<Response> }
);

const native = () => process.env.NEXT_PUBLIC_SUITE_TARGET === "native";

type Player = "Photos" | "Drive" | "Music";
type Kind = "video" | "audio" | "song";

export function playbackProblem(app: Player, kind: Kind) {
  const who = native() ? app : "This browser";
  const what = kind === "audio" ? "audio file" : kind;
  return `${who} can't play this ${what}.`;
}

function canOpen(file: File | undefined) {
  if (native()) return true;
  try {
    return (
      typeof navigator.share === "function" &&
      typeof navigator.canShare === "function" &&
      (!file || navigator.canShare({ files: [file] }))
    );
  } catch {
    return false;
  }
}

const asFile = (blob: Blob, name: string) =>
  new File([blob], name.replace(/[/\\\p{Cc}]/gu, "_"), { type: saveMimeType(blob.type) });

async function originalFile(
  original: Extract<MediaOriginal, { read: unknown }>,
  video: boolean,
  signal: AbortSignal,
) {
  const response = await original.read(signal);
  const type = saveMimeType(response.headers.get("content-type") ?? undefined);
  if (
    signal.aborted ||
    response.status !== 200 ||
    !(video ? type.startsWith("video/") : type.startsWith("audio/") || type === "application/ogg")
  ) {
    void response.body?.cancel().catch(() => {});
    throw response;
  }
  const blob = await response.blob();
  if (!blob.size) throw new Error("Empty file");
  return asFile(blob, original.name);
}

/** The system picker receives just a file, never a pod address, sign-in or player URL. */
export function UnplayableMedia({
  app,
  kind,
  startFailed,
  original,
  children,
}: {
  app: Player;
  kind: Kind;
  startFailed?: boolean | undefined;
  original: MediaOriginal;
  children?: ReactNode;
}) {
  const local = "blob" in original ? original : undefined;
  const [prepared, setPrepared] = useState<File>();
  const source = useMemo(
    () => ("blob" in original ? asFile(original.blob, original.name) : (prepared ?? original)),
    [original, prepared],
  );
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"reading" | "saving">();
  const work = useRef<AbortController>(undefined);
  useEffect(
    () => () => {
      work.current?.abort();
      work.current = undefined;
    },
    [],
  );

  const act = async (open: boolean) => {
    if (work.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    work.current = controller;
    setMessage("");
    let picking = false;
    try {
      if (original.active?.() === false) return setMessage("This file is no longer available.");
      let ready: File;
      if (source instanceof File) ready = source;
      else {
        setBusy("reading");
        setMessage("Getting the file…");
        ready = await boundedRead(
          () => originalFile(source, kind === "video", signal),
          120_000,
          signal,
        );
        signal.throwIfAborted();
        if (original.active?.() === false) return setMessage("This file is no longer available.");
        setPrepared(ready);
        setMessage("");
      }
      setBusy("saving");
      if (!open || native()) {
        picking = native();
        await saveBlob(ready, ready.name, ready.type);
      } else if (!canOpen(ready)) {
        setMessage("Download the file to open it in another app.");
      } else if (source !== ready && !navigator.userActivation?.isActive) {
        // Fetching a long recording can outlast the tap that started the read.
        setMessage("File ready. Choose Open in another app again to pick a player.");
      } else {
        picking = true;
        await navigator.share({ files: [ready] });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (picking && error instanceof DOMException && error.name === "AbortError") return;
      if (error instanceof Response) {
        if (error.status === 401) return setMessage("Sign in again to access this file.");
        if (error.status === 403) return setMessage("You don’t have access to this file.");
      }
      setMessage(
        open
          ? "Couldn’t open this file. Try downloading it instead."
          : "Couldn’t download the file. Please try again.",
      );
    } finally {
      if (work.current === controller) {
        work.current = undefined;
        setBusy(undefined);
      }
      controller.abort();
    }
  };
  const download = (
    <>
      <Download size={16} aria-hidden="true" /> Download {kind}
    </>
  );
  return (
    <div className="su-unplayable">
      <p role="alert">
        {playbackProblem(app, kind)}
        {startFailed && " If playback was blocked, try again."}
      </p>
      <div className="su-unplayable-actions">
        {local ? (
          <Button asChild variant="outline">
            <a
              href={local.url}
              download={local.downloadAs ?? local.name}
              onClick={(event) => {
                if (native() || local.active?.() === false) {
                  event.preventDefault();
                  void act(false);
                }
              }}
            >
              {download}
            </a>
          </Button>
        ) : (
          <Button variant="outline" aria-disabled={!!busy} onClick={() => void act(false)}>
            {download}
          </Button>
        )}
        {canOpen(source instanceof File ? source : undefined) ? (
          <Button variant="outline" aria-disabled={!!busy} onClick={() => void act(true)}>
            <ExternalLink size={16} aria-hidden="true" /> Open in another app
          </Button>
        ) : (
          <details>
            <summary>Open in another app</summary>
            <p>Download the file. In Downloads, choose “Open with” and select a player.</p>
          </details>
        )}
        {busy === "reading" && (
          <Button
            variant="outline"
            onClick={() => {
              work.current?.abort();
              setMessage("Stopped getting the file.");
            }}
          >
            Stop
          </Button>
        )}
        {children}
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
