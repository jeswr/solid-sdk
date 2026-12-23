// AUTHORED-BY Claude Opus 5.6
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
  Textarea,
} from "@jeswr/suite-ui";
import { ExternalLink, FileUp } from "lucide-react";
import { useEffect, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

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

export function ImportDialog({
  offline,
  onClose,
  onImport,
}: {
  offline: boolean;
  onClose: () => void;
  onImport: (data: RecipeData) => void;
}) {
  const [link, setLink] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pasted = !!source.trim();
  const unsaved = pasted || !!link.trim();
  useEffect(() => {
    if (unsaved) return warnBeforeLeaving();
  }, [unsaved]);
  const discard = useDiscardQuestion(unsaved, "Discard this import?", onClose);
  /** A site that would not let us read it: the link is kept as the recipe's source. */
  const [refused, setRefused] = useState<string>();
  const read = (text: string, page?: string) => {
    try {
      onImport(importRecipe(text, page));
    } catch (reason) {
      setError(
        reason instanceof SyntaxError
          ? "That looks like recipe data, but part of it is missing. Copy all of it and try again."
          : (reason as Error).message,
      );
    }
  };
  const readLink = async (address: string) => {
    const page = pageAddress(address);
    setError("");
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
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent className="recipes-dialog">
        <DialogHeader>
          <DialogTitle>Import a recipe</DialogTitle>
          <DialogDescription>You can check and change it before it is saved.</DialogDescription>
        </DialogHeader>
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
              <strong>{new URL(refused).host} doesn't let other sites read its pages.</strong> That
              is the website's choice, and most recipe sites do the same.
            </p>
            <p>
              Open the recipe, select everything on the page, copy it and paste it below. The
              ingredients and method are picked out for you.
            </p>
            <a href={refused} target="_blank" rel="noopener noreferrer">
              Open the recipe <ExternalLink aria-hidden="true" />
            </a>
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
            id="recipe-import-source"
            value={source}
            onChange={(event) => setSource(event.target.value)}
            rows={8}
            aria-describedby="recipe-import-hint"
          />
          <p className="recipes-muted" id="recipe-import-hint">
            Plain text with “Ingredients” and “Method” headings works, and so does a page's source
            or its recipe data (JSON-LD).
          </p>
          {error && (
            <p role="alert" className="recipes-form-error">
              {error}
            </p>
          )}
          <div className="recipes-form-footer">
            <label className="recipes-file">
              <input
                type="file"
                accept=".html,.htm,.json,.jsonld,.txt,text/html,application/json,text/plain"
                className="sr-only"
                onChange={(event) => {
                  const [file] = event.target.files ?? [];
                  // The same file can be chosen again after it was corrected.
                  event.target.value = "";
                  if (!file) return;
                  setError("");
                  if (file.size > MAX_PAGE) setError("Choose a file smaller than 5 MB.");
                  else
                    file
                      .text()
                      .then(read, () =>
                        setError("That file couldn't be opened. Try choosing it again."),
                      );
                }}
              />
              <FileUp aria-hidden="true" />
              Open a file
            </label>
            <Button type="submit" disabled={busy || !pasted}>
              Review recipe
            </Button>
          </div>
        </form>
        {discard.question}
      </DialogContent>
    </Dialog>
  );
}
