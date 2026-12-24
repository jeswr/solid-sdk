// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Deck, deckFromMarkdown } from "@jeswr/solid-slides";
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
} from "@jeswr/suite-ui";
import { useId, useState } from "react";

const LIMIT = 2 * 1024 * 1024;
export function ImportDialog({
  onImport,
  onClose,
}: {
  onImport: (deck: Deck) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [markdown, setMarkdown] = useState("");
  const [name, setName] = useState<string>();
  const [error, setError] = useState<string>();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import from Markdown</DialogTitle>
          <DialogDescription>
            Start each slide with a # heading, and put a line with only --- between slides. Anything
            after a line that starts with Note: becomes speaker notes.
          </DialogDescription>
        </DialogHeader>
        <div className="sld-field">
          <Label htmlFor={`${id}-file`}>Choose a file</Label>
          <Input
            id={`${id}-file`}
            type="file"
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > LIMIT) {
                setError("Choose a file smaller than 2 MB.");
                return;
              }
              setError(undefined);
              setName(file.name.replace(/\.[^.]*$/, ""));
              void file
                .text()
                .then(setMarkdown, () => setError("That file couldn't be read. Try another."));
            }}
          />
        </div>
        <div className="sld-field">
          <Label htmlFor={`${id}-text`}>Or paste Markdown</Label>
          <Textarea
            id={`${id}-text`}
            rows={9}
            value={markdown}
            onChange={(event) => setMarkdown(event.target.value)}
            placeholder={"# Your title\nA line under it\n---\n# The next slide\n- A point"}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!markdown.trim()}
            onClick={() => {
              try {
                const deck = deckFromMarkdown(markdown);
                onImport(deck.name === "Untitled presentation" && name ? { ...deck, name } : deck);
              } catch {
                setError("This Markdown couldn't be turned into slides. Check it and try again.");
              }
            }}
          >
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
