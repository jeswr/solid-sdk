// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, Label } from "@jeswr/suite-ui";
import { ImagePlus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { MAX_WORDS } from "../lib/data/extras";
import type { Picture } from "../lib/questions";
import { FormPicture, type LoadPicture } from "./form-picture";
import { PICTURE_ACCEPT, PictureError } from "./prepare-picture";

export interface FormPictures {
  load: LoadPicture;
  /** Keep a picture beside the form. It isn't shown until the form names it. */
  add: (file: File) => Promise<Picture>;
}

/** The picture beside a question or at the top of the form, and what to say of it. */
export function PictureEditor({
  picture,
  of,
  pictures,
  change,
}: {
  picture: Picture | undefined;
  /** What it belongs to ("question 2"), for people who hear the buttons' names. */
  of: string;
  pictures: FormPictures;
  /** Gets the picture as it is when the change is made, which can be a while after it was chosen. */
  change: (next: (now: Picture | undefined) => Picture | undefined) => void;
}) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLInputElement>(null);
  const arriving = useRef<"words" | "button">(undefined);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    if (adding) return;
    if (arriving.current === "words") words.current?.focus();
    if (arriving.current === "button") button.current?.focus();
    arriving.current = undefined;
  });
  const choose = async (file: File) => {
    setAdding(true);
    setProblem(undefined);
    try {
      const said = picture?.description ?? "";
      const added = await pictures.add(file);
      // What was said of the picture it replaces isn't true of this one. Words typed while
      // it was being added are about the new one.
      change((now) => {
        const typed = now?.description;
        return typed && typed !== said ? { ...added, description: typed } : added;
      });
      arriving.current = "words";
    } catch (error) {
      setProblem(
        error instanceof PictureError
          ? error.message
          : "Couldn't add the picture. Check your connection and try again.",
      );
      arriving.current = "button";
    }
    setAdding(false);
  };
  return (
    <div className="fm-picture-editor">
      <input
        ref={picker}
        type="file"
        hidden
        data-testid={`picture-${of}`}
        accept={PICTURE_ACCEPT}
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          if (file) void choose(file);
          event.target.value = "";
        }}
      />
      {picture && (
        <>
          <FormPicture picture={picture} load={pictures.load} />
          <div className="fm-field">
            <Label htmlFor={`${id}-words`}>What the picture shows</Label>
            <Input
              ref={words}
              id={`${id}-words`}
              aria-describedby={`${id}-help`}
              maxLength={MAX_WORDS}
              value={picture.description ?? ""}
              onChange={(event) => {
                const description = event.target.value;
                change((now) => now && { ...now, description });
              }}
            />
            <p id={`${id}-help`} className="fm-muted">
              Read out to people who can't see it.
            </p>
          </div>
        </>
      )}
      <div className="fm-actions">
        <Button
          ref={button}
          type="button"
          size="sm"
          variant={picture ? "outline" : "ghost"}
          disabled={adding}
          aria-label={adding ? undefined : `${picture ? "Replace picture" : "Add picture"}: ${of}`}
          onClick={() => picker.current?.click()}
        >
          <ImagePlus aria-hidden="true" />{" "}
          {adding ? "Adding the picture…" : picture ? "Replace" : "Add picture"}
        </Button>
        {picture && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={adding}
            aria-label={`Remove picture: ${of}`}
            onClick={() => {
              arriving.current = "button";
              change(() => undefined);
            }}
          >
            Remove
          </Button>
        )}
      </div>
      <p role="status" className="sr-only">
        {adding ? "Adding the picture…" : ""}
      </p>
      <p role="alert" className="fm-problem">
        {problem}
      </p>
    </div>
  );
}
