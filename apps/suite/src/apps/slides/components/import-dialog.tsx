// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { deckFromMarkdown } from "@jeswr/solid-slides";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { deckHref } from "../lib/deck-link";
import {
  ImportFileError,
  importProblem,
  isPresentationName,
  skippedLines,
} from "../lib/import/files";
import { UNTITLED } from "../lib/templates";
import { useSlides } from "../state/slides-context";

export function ImportDialog({
  onOpen,
  onClose,
}: {
  onOpen: (url: string) => void;
  onClose: () => void;
}) {
  const { store, repository } = useSlides();
  const router = useRouter();
  const id = useId();
  const [markdown, setMarkdown] = useState("");
  const [name, setName] = useState<string>();
  const [file, setFile] = useState<File>();
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<string>();
  const [result, setResult] = useState<{ url: string; left: string[] }>();
  const busy = progress !== undefined;
  const showing = useRef(false);
  useEffect(() => {
    showing.current = true;
    return () => {
      showing.current = false;
    };
  }, []);
  const choose = (chosen: File | undefined) => {
    setFile(undefined);
    setError(undefined);
    if (!chosen) return;
    const problem = importProblem(chosen);
    if (problem) {
      setError(problem);
      return;
    }
    if (isPresentationName(chosen.name)) {
      setFile(chosen);
      return;
    }
    setName(chosen.name.replace(/\.[^.]*$/, ""));
    void chosen
      .text()
      .then(setMarkdown, () => setError("That file couldn't be read. Try another."));
  };
  const importFile = async (chosen: File) => {
    setError(undefined);
    setProgress("Reading the file…");
    try {
      // The reader is loaded only once someone has a file for it.
      const { importPptx } = await import("../lib/import/import-pptx");
      const { item, skipped } = await importPptx(chosen, repository, (done, total) =>
        setProgress(`Adding pictures… ${done} of ${total}`),
      );
      store.adopt(item);
      const left = skippedLines(skipped);
      if (!showing.current) {
        // They have gone on to something else, which an import must not take them away from.
        toast.success(`Imported “${item.deck.name}”`, {
          ...(left.length ? { description: `Left out: ${left.join("; ")}.` } : {}),
          action: { label: "Open", onClick: () => router.push(deckHref(item.url)) },
          duration: 10_000,
        });
      } else if (left.length) setResult({ url: item.url, left });
      else onOpen(item.url);
    } catch (cause) {
      const message =
        cause instanceof ImportFileError
          ? cause.message
          : "The file couldn't be imported. Check your connection and try again.";
      if (showing.current) setError(message);
      else toast.error(message);
    } finally {
      setProgress(undefined);
    }
  };
  const importText = () => {
    try {
      const deck = deckFromMarkdown(markdown);
      onOpen(store.add(deck.name === UNTITLED && name ? { ...deck, name } : deck));
    } catch {
      setError("This Markdown couldn't be turned into slides. Check it and try again.");
    }
  };
  if (result)
    return (
      <Dialog open onOpenChange={(open) => !open && onOpen(result.url)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Some items weren't imported</DialogTitle>
            <DialogDescription>
              Your presentation is ready. Slides can't show these, so they were left out.
            </DialogDescription>
          </DialogHeader>
          <ul className="sld-left-out">
            {result.left.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <DialogFooter>
            <Button onClick={() => onOpen(result.url)}>Open presentation</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import a presentation</DialogTitle>
          <DialogDescription>
            Choose a PowerPoint (.pptx), Markdown or text file. From Google Slides, Keynote or
            LibreOffice, save it as PowerPoint first.
          </DialogDescription>
        </DialogHeader>
        <div className="sld-field">
          <Label htmlFor={`${id}-file`}>Choose a file</Label>
          <Input
            id={`${id}-file`}
            type="file"
            accept=".pptx,.md,.markdown,.txt,text/markdown,text/plain"
            disabled={busy}
            onChange={(event) => choose(event.target.files?.[0])}
          />
        </div>
        {file ? (
          <p className="sld-muted">
            Text, lists, speaker notes and pictures come in. Slides uses its own colours and fonts,
            and lays out slides that have at most one picture.
          </p>
        ) : (
          <div className="sld-field">
            <Label htmlFor={`${id}-text`}>Or paste Markdown</Label>
            <Textarea
              id={`${id}-text`}
              rows={8}
              value={markdown}
              aria-describedby={`${id}-help`}
              onChange={(event) => setMarkdown(event.target.value)}
              placeholder={"# Your title\nA line under it\n---\n# The next slide\n- A point"}
            />
            <p id={`${id}-help`} className="sld-muted">
              Start each slide with a # heading, and put a line with only --- between slides.
              Anything after a line that starts with Note: becomes speaker notes.
            </p>
          </div>
        )}
        {progress && <p role="status">{progress}</p>}
        {error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !(file || markdown.trim())}
            onClick={() => (file ? void importFile(file) : importText())}
          >
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
