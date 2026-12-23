// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (one Add menu)
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { FolderOpen, History, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { DriveAudio } from "../lib/data/owned";
import { audioType } from "../lib/data/owned";
import { useMusic } from "../state/music-context";
import { returnTo } from "./track-dialogs";

/** Everything that brings music in: atop the sidebar, and floating where a phone hides that. */
export function AddMenu({ floating = false }: { floating?: boolean }) {
  const { snapshot } = useMusic();
  const [open, setOpen] = useState<"files" | "drive">();
  const trigger = useRef<HTMLButtonElement>(null);
  const choose = (dialog: "files" | "drive") => () => setTimeout(() => setOpen(dialog), 0);
  const dialog = {
    onOpenChange: (next: boolean) => {
      if (!next) setOpen(undefined);
    },
    returnFocus: () => trigger.current,
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            className={floating ? "mus-fab" : "mus-add"}
            disabled={!snapshot}
            {...(floating ? { "aria-label": "Add music" } : {})}
          >
            <Plus size={floating ? 24 : 16} aria-hidden="true" />
            {!floating && "Add music"}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={floating ? "end" : "start"}>
          <DropdownMenuItem onSelect={choose("files")}>
            <Upload size={16} aria-hidden="true" />
            Music files…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={choose("drive")}>
            <FolderOpen size={16} aria-hidden="true" />
            From Drive…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link className="mus-menu-link" href="/music/import">
              <History size={16} aria-hidden="true" />
              Listening history
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open === "files"} onOpenChange={dialog.onOpenChange}>
        <FilesDialog returnFocus={dialog.returnFocus} />
      </Dialog>
      <Dialog open={open === "drive"} onOpenChange={dialog.onOpenChange}>
        <DriveDialog returnFocus={dialog.returnFocus} />
      </Dialog>
    </>
  );
}
/** The same dialog behind its own button, for places that have no music yet. */
export function AddMusicFiles() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Upload size={16} aria-hidden="true" />
          Add music files
        </Button>
      </DialogTrigger>
      <FilesDialog />
    </Dialog>
  );
}
type ReturnFocus = { returnFocus?: () => HTMLElement | null };
function FilesDialog({ returnFocus }: ReturnFocus) {
  const music = useMusic();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return (
    <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(returnFocus)}>
      <DialogHeader>
        <DialogTitle>Add music files</DialogTitle>
        <DialogDescription>
          Choose MP3, M4A, FLAC, Ogg, WAV or WebM files. Include a same-named .lrc file for synced
          lyrics.
        </DialogDescription>
      </DialogHeader>
      <div className="mus-form">
        <label htmlFor="mus-audio-files">Choose audio files and lyrics</label>
        <input
          id="mus-audio-files"
          type="file"
          multiple
          accept="audio/mpeg,audio/mp4,audio/flac,audio/ogg,audio/wav,audio/webm,.mp3,.m4a,.flac,.ogg,.wav,.webm,.lrc"
          disabled={busy}
          aria-describedby={error ? "mus-upload-error" : undefined}
          onChange={async (event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (!files.length) return;
            setError("");
            setMessage("");
            const audio = files.filter((file) => audioType(file.name, file.type));
            if (
              !audio.length ||
              files.some((file) => !audioType(file.name, file.type) && !/\.lrc$/iu.test(file.name))
            ) {
              setError("Choose audio files, with optional matching .lrc lyrics.");
              return;
            }
            setBusy(true);
            let added = 0;
            let existing = 0;
            try {
              for (const file of audio) {
                setMessage(`Adding ${added + existing + 1} of ${audio.length}: ${file.name}`);
                const lrc = files.find(
                  (sidecar) =>
                    sidecar.name.toLocaleLowerCase() ===
                    file.name.replace(/\.[^.]+$/u, ".lrc").toLocaleLowerCase(),
                );
                const ok = await music.importFile({
                  name: file.name,
                  type: file.type,
                  bytes: await file.arrayBuffer(),
                  ...(lrc ? { lyrics: await lrc.text() } : {}),
                });
                if (!ok)
                  throw new Error(
                    "Couldn't add this file. Check the save message for details, then retry.",
                  );
                if (ok.status === "already-owned") existing++;
                else added++;
              }
              setMessage(
                existing
                  ? `Added ${added} ${added === 1 ? "song" : "songs"}. Already in your library: ${existing}.`
                  : `Added ${added} ${added === 1 ? "song" : "songs"}.`,
              );
            } catch (error) {
              setError(error instanceof Error ? error.message : "Couldn't read this file.");
              setMessage(
                `Added ${added} of ${audio.length} songs. Already in your library: ${existing}.`,
              );
            } finally {
              setBusy(false);
            }
          }}
        />
        <p role="status">{message}</p>
        {error && (
          <p id="mus-upload-error" role="alert" className="mus-import-error">
            {error}
          </p>
        )}
      </div>
    </DialogContent>
  );
}
function DriveDialog({ returnFocus }: ReturnFocus) {
  const music = useMusic();
  const [files, setFiles] = useState<DriveAudio[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function load() {
    setStatus("loading");
    setMessage("");
    try {
      setFiles(await music.driveFiles());
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }
  const start = useRef(load);
  useEffect(() => void start.current(), []);
  return (
    <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(returnFocus)}>
      <DialogHeader>
        <DialogTitle>Add from Drive</DialogTitle>
        <DialogDescription>
          Play audio that is already in your Drive. The files stay where they are.
        </DialogDescription>
      </DialogHeader>
      {status === "loading" ? (
        <LoadingSkeleton preset="list" label="Finding audio in Drive" />
      ) : status === "error" ? (
        <div>
          <p role="alert">Couldn't open Drive.</p>
          <Button onClick={() => void load()}>Retry</Button>
        </div>
      ) : files.length ? (
        <ul className="mus-drive-files">
          {files.map((file) => (
            <li key={file.url}>
              <span>{file.name}</span>
              <Button
                variant="outline"
                disabled={busy}
                aria-label={`Add ${file.name} from Drive`}
                onClick={async () => {
                  setBusy(true);
                  const ok = await music.fromDrive(file.url);
                  setMessage(
                    ok
                      ? `Added ${file.name}`
                      : `Couldn't add ${file.name}. Check the file and try again.`,
                  );
                  setBusy(false);
                }}
              >
                Add
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="No audio files in Drive"
          body="Upload audio to Drive, or add music files from this device."
        />
      )}
      <p role="status">{message}</p>
    </DialogContent>
  );
}
