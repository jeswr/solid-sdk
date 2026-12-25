// AUTHORED-BY Claude Opus 5.6
"use client";
import { StorageError } from "@jeswr/storage-client";
import { Button, toast } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { BookOpen, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type BookMatch, books } from "../lib/book-lookup";
import { letLookUpBooks, mayLookUpBooks } from "../state/lookup-choice";
import { useMediaApp } from "../state/media-context";
import { coverPicture } from "./cover-image";

type State =
  | { name: "idle" | "asking" | "searching" }
  | { name: "found"; words: string; matches: BookMatch[] }
  | { name: "failed"; message: string }
  | { name: "filled" };

export interface FoundCover {
  state: "none" | "loading" | "ready" | "failed";
  src?: string | undefined;
  /** Fetches the cover of a chosen book, if it has one. */
  take: (book: BookMatch) => void;
  /** Keeps a copy in the pod and resolves to its address; nothing when there is no cover to keep. */
  keep: (title: string) => Promise<string | undefined>;
  /** Saves the item with the cover, which then stays. */
  saveWith: (save: () => Promise<void>) => Promise<void>;
}
/** The pod said no, so nothing was written. After any other failure the item may be there. */
const refused = (error: unknown) =>
  error instanceof StorageError &&
  error.status !== null &&
  (error.status < 500 || error.status === 507) &&
  !error.committedUrl;
/** The cover of the book that was chosen: fetched once, and kept in the pod only with the item. */
export function useFoundCover(): FoundCover {
  const { files } = useMediaApp();
  const [shown, setShown] = useState<Pick<FoundCover, "state" | "src">>({ state: "none" });
  const picture = useRef<Promise<Blob | undefined>>(undefined);
  const kept = useRef<string>(undefined);
  /** An item with this cover may be in the pod, although nothing confirmed it. */
  const maybeUsed = useRef(false);
  const address = useRef<string>(undefined);
  const opened = useRef(files);
  opened.current = files;
  const forget = () => {
    const unused = maybeUsed.current ? undefined : kept.current;
    maybeUsed.current = false;
    picture.current = undefined;
    kept.current = undefined;
    if (address.current) URL.revokeObjectURL(address.current);
    address.current = undefined;
    // A copy whose item was never saved.
    if (unused)
      void opened
        .current()
        .then((pod) => pod.removeCover(unused))
        .catch(() => {});
  };
  const leave = useRef(forget);
  leave.current = forget;
  useEffect(() => () => leave.current(), []);
  return {
    ...shown,
    take(book) {
      forget();
      if (book.cover === undefined) return setShown({ state: "none" });
      setShown({ state: "loading" });
      const reading: Promise<Blob | undefined> = books
        .cover(book.cover)
        .then(coverPicture)
        .then(
          (blob) => {
            if (picture.current !== reading) return undefined;
            address.current = rasterBlobUrl(blob);
            setShown({ state: "ready", src: address.current });
            return blob;
          },
          () => {
            if (picture.current === reading) setShown({ state: "failed" });
            return undefined;
          },
        );
      picture.current = reading;
    },
    async keep(title) {
      const blob = await picture.current;
      if (!blob || kept.current) return kept.current;
      try {
        const pod = await files();
        if (pod.canStore) kept.current = await pod.saveCover(blob);
      } catch {
        toast.error(`Couldn't keep the cover of ${title}. You can add one on its page.`);
      }
      return kept.current;
    },
    async saveWith(save) {
      const before = maybeUsed.current;
      maybeUsed.current = true;
      try {
        await save();
      } catch (error) {
        if (refused(error)) maybeUsed.current = before;
        throw error;
      }
      forget();
      setShown({ state: "none" });
    },
  };
}

/**
 * Fills in a book's author, year, length and cover from Open Library. The site is asked nothing before the
 * person has agreed, and then once for each press of the button.
 */
export function BookLookup({
  words,
  disabled,
  cover,
  onChoose,
}: {
  /** What to look for, read when the button is pressed. */
  words: () => { title: string; author: string };
  disabled: boolean;
  /** Left out where the item has a cover already. */
  cover?: FoundCover | undefined;
  onChoose: (book: BookMatch) => void;
}) {
  const { webId, offline } = useMediaApp();
  const [allowed, setAllowed] = useState(() => mayLookUpBooks(webId));
  const [state, setState] = useState<State>({ name: "idle" });
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current++;
    },
    [],
  );
  const search = async () => {
    const { title, author } = words();
    if (!title.trim())
      return setState({ name: "failed", message: "Type a title first, then look it up." });
    const turn = ++latest.current;
    setState({ name: "searching" });
    try {
      const matches = await books.search(title, author);
      if (turn === latest.current) setState({ name: "found", words: title.trim(), matches });
    } catch (error) {
      if (turn === latest.current) setState({ name: "failed", message: (error as Error).message });
    }
  };
  const choose = (allow: boolean) => {
    letLookUpBooks(webId, allow);
    setAllowed(allow);
    if (allow) void search();
    else setState({ name: "idle" });
  };
  if (state.name === "asking")
    return (
      <section className="media-lookup" aria-label="Look up books on Open Library?">
        <p>
          <strong>Look up its author, year, number of pages and cover on Open Library?</strong>
        </p>
        <p className="media-small">
          It is a free catalogue run by the Internet Archive. When you press the button, it gets the
          title and author you typed and, like any website, your internet address. Nothing about you
          or your shelf is sent.
        </p>
        <div className="media-actions">
          <Button size="sm" autoFocus onClick={() => choose(true)}>
            Allow and look up
          </Button>
          <Button size="sm" variant="ghost" onClick={() => choose(false)}>
            Not now
          </Button>
        </div>
      </section>
    );
  return (
    <div className="media-lookup-area">
      <div className="media-actions">
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || offline || state.name === "searching"}
          onClick={() => (allowed ? void search() : setState({ name: "asking" }))}
        >
          <Search size={16} aria-hidden="true" />
          {state.name === "searching" ? "Looking…" : "Look up details"}
        </Button>
        {allowed && state.name !== "searching" && (
          <Button size="sm" variant="ghost" onClick={() => choose(false)}>
            Turn off
            <span className="sr-only"> looking up books on Open Library</span>
          </Button>
        )}
      </div>
      {state.name === "failed" && (
        <p role="alert" className="media-form-error">
          {state.message}
        </p>
      )}
      {state.name === "filled" && (
        <div className="media-lookup-filled">
          {/* biome-ignore lint/performance/noImgElement: local object URL */}
          {cover?.src && <img src={cover.src} alt="Cover found" />}
          <p role="status" className="media-small">
            Filled in from Open Library. Change anything that isn't right.
            {cover?.state === "loading" && " Fetching its cover…"}
            {cover?.state === "failed" && " Its cover couldn't be fetched, so one is drawn."}
          </p>
        </div>
      )}
      {state.name === "found" && (
        <section className="media-lookup" aria-label="Books found">
          <p role="status" className="media-small">
            {state.matches.length
              ? "Which one? From Open Library."
              : `Open Library knows no book like “${state.words}”. Check the spelling, or type the details yourself.`}
          </p>
          {state.matches.length > 0 && (
            <ul>
              {state.matches.map((book) => (
                <li key={book.address}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onChoose(book);
                      cover?.take(book);
                      setState({ name: "filled" });
                    }}
                  >
                    <BookOpen size={18} aria-hidden="true" />
                    <span>
                      <strong>{book.title}</strong>
                      <span className="media-small">
                        {[book.creator, book.year, book.pages && `${book.pages} pages`]
                          .filter(Boolean)
                          .join(" · ") || "No author or year"}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
