// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { createGuardedFetch } from "@jeswr/guarded-fetch";
import { importRecipe, type RecipeData } from "@jeswr/solid-recipe";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Progress,
  Textarea,
} from "@jeswr/suite-ui";
import { ClipboardPaste, ExternalLink, FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { readSolidExtension } from "@/lib/session/extension-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { type Collection, readCollection } from "../lib/import-file";
import { useRecipes } from "../state/recipes-context";
import { ImportProgress } from "./import-progress";
import { count, ImportReview } from "./import-review";
import type { Imports } from "./import-tools";

const MAX_PAGE = 5_000_000;
/** Read one page the person asked for. No cookies, no referrer, no redirects to follow. */
async function readPage(url: string): Promise<string> {
  const fetchPage = createGuardedFetch({
    fetch: (input, init) => globalThis.fetch(input, init),
    dnsLookup: null,
    maxBytes: MAX_PAGE,
    maxRedirects: 0,
    timeoutMs: 15_000,
    allowedContentTypes: [
      "text/html",
      "application/xhtml+xml",
      "application/json",
      "application/ld+json",
      "text/plain",
    ],
  });
  const response = await fetchPage(url, {
    credentials: "omit",
    mode: "cors",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`The page answered ${response.status}`);
  }
  return response.text();
}
function pageAddress(text: string): string | undefined {
  const value = text.trim();
  if (/\s/.test(value) || !/^https?:\/\//i.test(value) || !URL.canParse(value)) return undefined;
  // Nearly every site has moved to https, and a page served over it can't read http.
  return value.replace(/^http:/i, "https:");
}

const FILES =
  ".paprikarecipes,.paprikarecipe,.melarecipes,.melarecipe,.zip,.html,.htm,.json,.jsonld,.txt,application/zip,text/html,application/json,text/plain";

export function ImportDialog({
  offline,
  imports,
  onOne,
}: {
  offline: boolean;
  imports: Imports;
  /** One recipe was found: it opens in the form, with the photo that came with it. */
  onOne: (data: RecipeData, photo?: File) => void;
}) {
  const { recipes, plans, skipped } = useRecipes();
  const { run } = imports;
  const [link, setLink] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** What was wrong with the file, said beside the button that opens one. */
  const [fileError, setFileError] = useState("");
  /** The files being read, and how far that is. */
  const [reading, setReading] = useState<{ what: string; share: number }>();
  const [found, setFound] = useState<Collection>();
  const reader = useRef<AbortController>(undefined);
  const pasted = !!source.trim();
  const unsaved = !run && (pasted || !!link.trim() || !!found);
  useEffect(() => {
    if (unsaved) return warnBeforeLeaving();
  }, [unsaved]);
  useEffect(() => () => reader.current?.abort(), []);
  const discard = useDiscardQuestion(unsaved, "Discard this import?", imports.hide);
  /** A site that would not let us read it: the link is kept as the recipe's source. */
  const [refused, setRefused] = useState<string>();
  const read = (text: string, page?: string) => {
    try {
      onOne(importRecipe(text, page));
    } catch (reason) {
      setError(
        reason instanceof SyntaxError
          ? "That looks like recipe data, but part of it is missing. Copy all of it and try again."
          : (reason as Error).message,
      );
    }
  };
  const readFiles = async (files: readonly File[]) => {
    const [first] = files;
    if (!first) return;
    reader.current?.abort();
    const controller = new AbortController();
    reader.current = controller;
    const what = files.length > 1 ? count(files.length, "file") : first.name;
    setError("");
    setFileError("");
    setFound(undefined);
    setReading({ what, share: 0 });
    try {
      const collection = await readCollection(files, {
        signal: controller.signal,
        onProgress: (share) => setReading({ what, share }),
      });
      const [only, ...more] = collection.items;
      if (!only) {
        const [broken, ...others] = collection.unread;
        setFileError(
          !broken
            ? `No recipes were found in ${what}.`
            : others.length
              ? `None of the recipes in ${what} could be read. Export them again and try that.`
              : `${broken.name} couldn't be read. ${broken.problem}`,
        );
      } else if (!more.length && !collection.unread.length) {
        const photo = await only.picture?.().catch(() => undefined);
        controller.signal.throwIfAborted();
        onOne(only.data, photo && new File([photo], "photo"));
      } else setFound(collection);
    } catch {
      // Only a cancelled read rejects.
    } finally {
      if (reader.current === controller) setReading(undefined);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was dropped is read once
  useEffect(() => void readFiles(imports.files ?? []), []);
  const readLink = async (address: string) => {
    const page = pageAddress(address);
    setError("");
    setFileError("");
    setRefused(undefined);
    if (!page) {
      setError("Paste the whole address of the recipe, starting with https://");
      return;
    }
    setBusy(true);
    let text: string;
    try {
      text = await readPage(page);
    } catch {
      setRefused(page);
      return;
    } finally {
      setBusy(false);
    }
    read(text, page);
  };
  /** Saves pressing in a small box for long; browsers ask, and some never allow it. */
  const pasteCopied = async () => {
    setError("");
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setSource(text);
        read(text, refused);
      } else setError("Nothing is copied yet. Copy the recipe's page first.");
    } catch {
      setError("Couldn’t read the clipboard. Paste the recipe directly into the text box.");
    }
  };
  const step = run ? "run" : reading ? "reading" : found ? "review" : "choose";
  const titles = {
    run: "Import recipes",
    reading: "Import recipes",
    review: `${count(found?.items.length ?? 0, "recipe")} found`,
    choose: "Import recipes",
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (run && !run.getSnapshot().busy) imports.finish(run);
        else discard.close();
      }}
    >
      <DialogContent className="recipes-dialog">
        <DialogHeader>
          <DialogTitle>{titles[step]}</DialogTitle>
          <DialogDescription className={step === "run" ? "sr-only" : undefined}>
            {step === "review"
              ? "Choose the ones to add. You can undo it afterwards."
              : "You can check everything before it is saved."}
          </DialogDescription>
        </DialogHeader>
        {run && (
          <ImportProgress
            run={run}
            offline={offline}
            onHide={imports.hide}
            onUndo={() => void imports.undo(run)}
            onDone={() => imports.finish(run)}
          />
        )}
        {step === "reading" && reading && (
          <div className="recipes-adding">
            <p>Reading {reading.what}</p>
            <Progress value={Math.round(reading.share * 100)} aria-label="Reading the file" />
            <div className="recipes-form-footer">
              <Button
                variant="outline"
                onClick={() => {
                  reader.current?.abort();
                  setReading(undefined);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
        {step === "review" && found && (
          <ImportReview
            collection={found}
            box={recipes.map(({ data }) => data)}
            taken={recipes.length + plans.length + skipped.length}
            offline={offline}
            onAdd={imports.start}
            onBack={() => setFound(undefined)}
          />
        )}
        {step === "choose" && (
          <>
            {!refused && (
              <section className="recipes-from-file" aria-labelledby="recipe-import-file">
                <h3 id="recipe-import-file">From another app or a file</h3>
                <p className="recipes-muted">
                  Export your recipes from Paprika, Mela, Recipe Keeper, Nextcloud Cookbook, Tandoor
                  or Mealie, then open that file here. Photos come too.
                </p>
                <div>
                  <label className="recipes-file">
                    <input
                      type="file"
                      multiple
                      accept={FILES}
                      className="sr-only"
                      onChange={(event) => {
                        const files = [...(event.target.files ?? [])];
                        // The same file can be chosen again after it was corrected.
                        event.target.value = "";
                        void readFiles(files);
                      }}
                    />
                    <FileUp aria-hidden="true" />
                    Open a file
                  </label>
                  <span className="recipes-muted recipes-drop-hint">or drop it here</span>
                </div>
                {fileError && (
                  <p role="alert" className="recipes-form-error">
                    {fileError}
                  </p>
                )}
              </section>
            )}
            <form
              className="recipes-import"
              onSubmit={(event) => {
                event.preventDefault();
                void readLink(link);
              }}
            >
              <Label htmlFor="recipe-import-link">From a link</Label>
              <div>
                <Input
                  id="recipe-import-link"
                  type="url"
                  inputMode="url"
                  placeholder="https://"
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                />
                <Button type="submit" disabled={offline || busy || !link.trim()}>
                  {busy ? "Reading…" : "Read page"}
                </Button>
              </div>
            </form>
            {refused && (
              <div role="alert" className="recipes-refused">
                <p>
                  <strong>{new URL(refused).host} doesn't let other sites read its pages.</strong>{" "}
                  Most recipe sites are the same. Copy it over instead:
                </p>
                {readSolidExtension().present && (
                  <p>
                    You can also open the recipe, open the Solid extension and choose Save. The
                    recipe goes straight into this box.
                  </p>
                )}
                <ol>
                  <li>
                    <a href={refused} target="_blank" rel="noopener noreferrer">
                      Open the recipe <ExternalLink aria-hidden="true" />
                    </a>
                  </li>
                  <li>Select everything on the page and copy it.</li>
                  <li>
                    <Button variant="outline" size="sm" onClick={() => void pasteCopied()}>
                      <ClipboardPaste aria-hidden="true" />
                      Paste it here
                    </Button>
                  </li>
                </ol>
              </div>
            )}
            <form
              className="recipes-import"
              onSubmit={(event) => {
                event.preventDefault();
                setError("");
                if (pageAddress(source)) void readLink(source);
                else read(source, refused);
              }}
            >
              <Label htmlFor="recipe-import-source">Or paste the recipe</Label>
              <Textarea
                dir="auto"
                id="recipe-import-source"
                value={source}
                onChange={(event) => setSource(event.target.value)}
                rows={4}
                aria-describedby="recipe-import-hint"
              />
              <p className="recipes-muted" id="recipe-import-hint">
                The ingredients and method are picked out for you.
              </p>
              {error && (
                <p role="alert" className="recipes-form-error">
                  {error}
                </p>
              )}
              <div className="recipes-form-footer">
                <Button type="submit" disabled={busy || !pasted}>
                  Review recipe
                </Button>
              </div>
            </form>
          </>
        )}
        {discard.question}
      </DialogContent>
    </Dialog>
  );
}
