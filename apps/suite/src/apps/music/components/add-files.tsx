// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (one Add menu, whole folders, progress and a file-by-file result)
"use client";
import {
  Button,
  captureDrop,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  type DroppedFile,
  EmptyState,
  filesFromPicker,
  LoadingSkeleton,
  Progress,
  readDrop,
  toast,
} from "@jeswr/suite-ui";
import { FileMusic, FolderOpen, FolderUp, History, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { type ChosenMusic, chosenMusic } from "../lib/data/chosen";
import type { ImportProblem, MusicFile } from "../lib/data/import";
import { type DriveAudio, drivePath } from "../lib/data/owned";
import { playlistHref } from "../lib/navigation";
import { smartId } from "../lib/smart/saved";
import { counted } from "../lib/words";
import type { Added } from "../playback/adding";
import { useMusic } from "../state/music-context";
import { returnTo } from "./track-dialogs";

type Source = "files" | "drive";
interface AddMusic {
  /** Open the dialog that adds music; closing it gives the focus back to `from`. */
  open(source: Source, from: HTMLElement | null): void;
  close(): void;
  /** Add songs that were chosen somewhere else than in the dialog. */
  bring(files: readonly MusicFile[]): void;
  readonly shown: boolean;
}
const Context = createContext<AddMusic | undefined>(undefined);
export function useAddMusic(): AddMusic {
  const value = useContext(Context);
  if (!value) throw new Error("AddMusicProvider is required");
  return value;
}

/** Everything that brings music in: atop the sidebar, and floating where a phone hides that. */
export function AddMenu({ floating = false }: { floating?: boolean }) {
  const { snapshot } = useMusic();
  const add = useAddMusic();
  const trigger = useRef<HTMLButtonElement>(null);
  const choose = (source: Source) => () => setTimeout(() => add.open(source, trigger.current), 0);
  return (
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
  );
}
/** The same dialog behind its own button, for places that have no music yet. */
export function AddMusicFiles() {
  const add = useAddMusic();
  return (
    <Button variant="outline" onClick={(event) => add.open("files", event.currentTarget)}>
      <Upload size={16} aria-hidden="true" />
      Add music files
    </Button>
  );
}

const songs = (count: number) => counted(count, "song");
/** One line that says how it went. */
export function addedSummary({
  added,
  existing,
  failed,
  left,
  unsupported,
  retained,
}: Added): string {
  const missed = failed.length + unsupported.length;
  return [
    added.length || !(existing.length || missed || left.length)
      ? `Added ${songs(added.length)}.`
      : "",
    existing.length && `Already in your library: ${existing.length}.`,
    missed && `Couldn’t add ${counted(missed, "file")}.`,
    left.length && `Stopped before ${songs(left.length)}.`,
    retained?.length &&
      `Music couldn’t safely remove ${counted(retained.length, "file")} from your pod.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Holds the dialogs, takes files dropped anywhere on Music, and says how an addition goes. */
export function AddMusicProvider({ children }: { children: ReactNode }) {
  const music = useMusic();
  const accounts = useOptionalAccounts();
  // Leaving Music is fine. A result or a Details action can outlive the account.
  const active = () =>
    !accounts ||
    (accounts.active && accounts.isActiveAccount(accounts.active.id, accounts.sessionVersion));
  const [source, setSource] = useState<Source>();
  const from = useRef<HTMLElement | null>(null);
  const router = useRouter();
  /** Whether the dialog says how it goes, which it doesn't once Music has closed. */
  const shown = useRef(false);
  const mounted = useRef(false);
  shown.current = source !== undefined;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const value = useMemo<Pick<AddMusic, "open" | "close">>(
    () => ({
      open(next, element) {
        from.current = element;
        setSource(next);
      },
      close: () => setSource(undefined),
    }),
    [],
  );
  const { showResult } = music;
  useEffect(() => {
    if (showResult) value.open("files", null);
  }, [showResult, value]);
  async function add(chosen: ChosenMusic) {
    if (music.adding || !active()) return;
    const result = await music.addFiles(chosen.files, chosen.unsupported);
    if (!active() || (mounted.current && shown.current)) return;
    // The dialog was closed meanwhile, or never opened.
    const details = () => {
      if (!active()) return;
      if (mounted.current) return value.open("files", null);
      music.showWhenOpened();
      router.push("/music");
    };
    const show = { action: { label: "Details", onClick: details } };
    if (result.failed.length || result.unsupported.length || result.retained?.length)
      toast.error(addedSummary(result), show);
    else if (result.left.length) toast(addedSummary(result), show);
    else toast.success(addedSummary(result));
  }
  /** Files from elsewhere than the dialog, or why not now. */
  const accepts = () => {
    if (music.adding) toast.error("Wait until the songs before these have been added.");
    else if (!music.snapshot) toast.error("Your library couldn’t be opened yet. Try again soon.");
    else return true;
    return false;
  };
  const bring = useRef((_files: readonly MusicFile[]) => {});
  /** Songs that were chosen while the library was still opening. */
  const early = useRef<readonly MusicFile[]>([]);
  bring.current = (files) => {
    if (!music.snapshot && !music.error) {
      if (!early.current.length) toast("Your library is still opening. The songs are added next.");
      early.current = [...early.current, ...files];
    } else if (accepts()) void add({ files, unsupported: [] });
  };
  const opened = Boolean(music.snapshot || music.error);
  useEffect(() => {
    if (!opened || !early.current.length) return;
    const files = early.current;
    early.current = [];
    bring.current(files);
  }, [opened]);
  const context = useMemo<AddMusic>(
    () => ({ ...value, bring: (files) => bring.current(files), shown: source !== undefined }),
    [value, source],
  );
  return (
    <Context value={context}>
      {children}
      <DropMusic
        onFiles={(files) => {
          const chosen = chosenMusic(files);
          if (!accepts()) return;
          if (!chosen.files.length && !chosen.unsupported.length)
            toast.error("There are no songs in what you dropped.");
          else {
            value.open("files", null);
            void add(chosen);
          }
        }}
      />
      <Dialog open={source !== undefined} backLayer onOpenChange={(open) => !open && value.close()}>
        {source && (
          <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(() => from.current)}>
            {source === "files" ? <FilesDialog add={add} /> : <DriveDialog add={add} />}
          </DialogContent>
        )}
      </Dialog>
    </Context>
  );
}
/** The page itself takes files too, as every music program does. */
function DropMusic({ onFiles }: { onFiles(files: readonly DroppedFile[]): void }) {
  const [over, setOver] = useState(false);
  const take = useRef(onFiles);
  take.current = onFiles;
  useEffect(() => {
    // Only files from outside: songs dragged within a playlist stay its own business.
    const files = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ? event.dataTransfer : undefined;
    const drag = (event: DragEvent) => {
      const data = files(event);
      if (!data) return;
      event.preventDefault();
      data.dropEffect = "copy";
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setOver(false);
    };
    const drop = (event: DragEvent) => {
      const data = files(event);
      setOver(false);
      if (!data || event.defaultPrevented) return;
      event.preventDefault();
      readDrop(captureDrop(data.items, data.files)).then(
        (dropped) => take.current(dropped.files),
        () => toast.error("Couldn’t read what you dropped. Try choosing the folder instead."),
      );
    };
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", drag);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return over ? (
    <div className="mus-drop" aria-hidden="true">
      <Upload size={28} />
      Drop to add to your library
    </div>
  ) : null;
}
/** While songs are being added and their dialog is closed. */
export function AddingStatus() {
  const { adding } = useMusic();
  const add = useAddMusic();
  if (!adding || add.shown) return null;
  return (
    <button
      type="button"
      className="mus-adding"
      onClick={(event) => add.open("files", event.currentTarget)}
    >
      <Upload size={16} aria-hidden="true" />
      <span>
        Adding music: {adding.done} of {adding.total}
      </span>
      <Progress value={adding.done} max={Math.max(1, adding.total)} aria-hidden="true" />
    </button>
  );
}

type AddChosen = { add(chosen: ChosenMusic): Promise<void> };
/** Progress while files are being added, then the result; nothing before that. */
function Course({ add, again }: AddChosen & { again: ReactNode }) {
  const { adding, added, stopAdding, storage } = useMusic();
  const { close } = useAddMusic();
  if (adding)
    return (
      <div className="mus-form">
        <p role="status">
          {adding.stopping
            ? "Stopping after the songs that are on their way…"
            : `Adding music: ${adding.done} of ${adding.total}`}
        </p>
        <Progress
          value={adding.done}
          max={Math.max(1, adding.total)}
          aria-label="Songs added so far"
        />
        <p className="mus-muted mus-truncate">{adding.name || "Reading song details…"}</p>
        <p className="mus-muted">
          {process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
            ? "You can use the rest of the suite. Keep the app open until the songs are added."
            : "You can close this window and use the rest of the suite. Keep this tab open until the songs are added."}
        </p>
        <DialogFooter>
          <Button variant="outline" disabled={adding.stopping} onClick={stopAdding}>
            Stop
          </Button>
        </DialogFooter>
      </div>
    );
  if (!added) return null;
  const retry = added.failed.filter(({ problem }) => RETRY.has(problem)).map(({ file }) => file);
  retry.push(...added.left);
  return (
    <div className="mus-form">
      <p role="status">{addedSummary(added)}</p>
      {added.retained && <RetainedFiles urls={added.retained} />}
      <Problems added={added} />
      <DialogFooter>
        {retry.length > 0 && (
          <Button variant="outline" onClick={() => void add({ files: retry, unsupported: [] })}>
            {added.left.length === retry.length
              ? "Add the rest"
              : `Try ${songs(retry.length)} again`}
          </Button>
        )}
        {again}
        {added.added.length > 0 && (
          <Button asChild>
            <Link href={playlistHref(smartId(storage, "recently-added"))} onClick={close}>
              Show songs
            </Link>
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}
const REASONS: Record<ImportProblem | "unsupported", string> = {
  unreadable: "Damaged, or not a music file",
  unsupported: "Browsers can’t play this kind of file. Convert it to MP3 or FLAC first",
  lyrics: "The .lrc file with its lyrics can’t be read. Fix it or leave it out",
  conflict: "This song already has another audio file, which was kept",
  offline: "The connection to your pod was lost",
  denied: "Your pod didn’t allow it. Sign in again and retry",
  unshared: "It isn’t shared with you any more",
  full: "Your pod is full. Make some room and retry",
  failed: "Your pod couldn’t save it",
};
const RETRY: ReadonlySet<ImportProblem> = new Set(["offline", "denied", "full", "failed"]);
const fileName = (path: string) => path.split("/").at(-1) as string;
/** Keep the announcement brief even when a whole folder needs checking. */
function RetainedFiles({ urls }: { urls: readonly string[] }) {
  const [expanded, setExpanded] = useState(false);
  const name = (url: string) => (
    <li className="break-all" key={url}>
      {fileName(url)}
    </li>
  );
  const remaining = urls.length - 3;
  return (
    <section aria-label="Files to check in music/files">
      <div role="alert">
        Check these files in music/files before removing them. Another song may use them.
        <ul>{urls.slice(0, 3).map(name)}</ul>
      </div>
      {remaining > 0 && (
        <Button variant="outline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer files" : `Show ${counted(remaining, "more file")}`}
        </Button>
      )}
      {expanded && (
        <section
          className="mus-problems"
          aria-label="More files to check"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: The keyboard has to be able to scroll it.
          tabIndex={0}
        >
          <ul>{urls.slice(3).map(name)}</ul>
        </section>
      )}
    </section>
  );
}
function Problems({ added }: { added: Added }) {
  const groups = Map.groupBy(
    [
      ...added.failed.map(({ file, problem }) => ({ name: fileName(file.path), problem })),
      ...added.unsupported.map((name) => ({ name, problem: "unsupported" as const })),
    ],
    ({ problem }) => problem,
  );
  if (!groups.size) return null;
  return (
    <section
      className="mus-problems"
      aria-label="Files that were not added"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: The keyboard has to be able to scroll it.
      tabIndex={0}
    >
      {[...groups].map(([problem, files]) => (
        <div key={problem}>
          <h3>{REASONS[problem]}</h3>
          <ul>
            {files.map(({ name }, place) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Two folders can hold files of one name.
              <li key={`${place}-${name}`}>{name}</li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

const ACCEPT = "audio/*,.mp3,.m4a,.aac,.flac,.ogg,.oga,.opus,.wav,.webm,.lrc,.jpg,.jpeg,.png,.webp";
function FilesDialog({ add }: AddChosen) {
  const { adding, added } = useMusic();
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  function take(input: HTMLInputElement) {
    const list = Array.from(input.files ?? []);
    input.value = "";
    if (!list.length) return;
    setError("");
    let chosen: DroppedFile[];
    try {
      chosen = filesFromPicker(list).files;
    } catch {
      setError("That is too much at once. Choose a smaller folder.");
      return;
    }
    const music = chosenMusic(chosen);
    if (!music.files.length && !music.unsupported.length) {
      setError("There are no songs in what you chose.");
      return;
    }
    void add(music);
  }
  const choose = (
    <>
      <Button variant={added ? "outline" : "default"} onClick={() => files.current?.click()}>
        <FileMusic size={16} aria-hidden="true" />
        Choose files
      </Button>
      {/* Browsers without folder choice open the same window for files, so the button would lie. */}
      {typeof HTMLInputElement !== "undefined" &&
        "webkitdirectory" in HTMLInputElement.prototype && (
          <Button variant="outline" onClick={() => folder.current?.click()}>
            <FolderUp size={16} aria-hidden="true" />
            Choose a folder
          </Button>
        )}
    </>
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>Add music files</DialogTitle>
        <DialogDescription>
          MP3, M4A, AAC, FLAC, Ogg, Opus, WAV and WebM. Cover pictures and same-named .lrc lyrics
          beside them come along.
        </DialogDescription>
      </DialogHeader>
      <input
        ref={files}
        id="mus-audio-files"
        type="file"
        multiple
        hidden
        accept={ACCEPT}
        aria-label="Choose audio files and lyrics"
        disabled={Boolean(adding)}
        onChange={(event) => take(event.currentTarget)}
      />
      <input
        ref={folder}
        type="file"
        multiple
        hidden
        {...{ webkitdirectory: "" }}
        aria-label="Choose a folder of music"
        disabled={Boolean(adding)}
        onChange={(event) => take(event.currentTarget)}
      />
      {adding || added ? (
        <Course add={add} again={choose} />
      ) : (
        <div className="mus-choose">
          <div className="mus-import-actions">{choose}</div>
          <p className="mus-muted mus-choose-drop">
            You can also drop files or folders anywhere on Music.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="mus-import-error">
          {error}
        </p>
      )}
    </>
  );
}

function DriveDialog({ add }: AddChosen) {
  const music = useMusic();
  const [files, setFiles] = useState<DriveAudio[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  /** Only what this dialog has added is its result; an earlier one belongs to another. */
  const [begun, setBegun] = useState(false);
  async function load() {
    setStatus("loading");
    try {
      setFiles(await music.driveFiles());
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }
  const start = useRef(load);
  useEffect(() => void start.current(), []);
  const known = new Set(music.snapshot?.library.tracks.map((track) => track.contentUrl));
  const fresh = files.filter(({ url }) => !known.has(url));
  const chosen = (list: readonly DriveAudio[]): ChosenMusic => ({
    unsupported: [],
    files: list.map(
      ({ url, type }): MusicFile => ({
        path: drivePath(music.storage, url),
        type,
        url,
        read: () => music.readDrive(url),
      }),
    ),
  });
  const begin = (list: readonly DriveAudio[]) => {
    setBegun(true);
    void add(chosen(list));
  };
  return (
    <>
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
        <>
          <ul className="mus-drive-files">
            {files.map((file) => (
              <li key={file.url}>
                <span>{file.name}</span>
                {known.has(file.url) ? (
                  <span className="mus-muted">In your library</span>
                ) : (
                  <Button
                    variant="outline"
                    disabled={Boolean(music.adding)}
                    aria-label={`Add ${file.name} from Drive`}
                    onClick={() => begin([file])}
                  >
                    Add
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {music.adding || (begun && music.added) ? (
            <Course add={add} again={null} />
          ) : (
            fresh.length > 1 && (
              <DialogFooter>
                <Button onClick={() => begin(fresh)}>Add all {fresh.length}</Button>
              </DialogFooter>
            )
          )}
        </>
      ) : (
        <EmptyState
          title="No audio files in Drive"
          body="Upload audio to Drive, or add music files from this device."
        />
      )}
    </>
  );
}
