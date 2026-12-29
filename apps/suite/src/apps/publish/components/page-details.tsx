// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { PageData } from "@jeswr/solid-publish";
import { excerpt } from "@jeswr/solid-publish";
import { Button, IconButton, Input, Label, Textarea } from "@jeswr/suite-ui";
import { ImagePlus, X } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { addressProblem, type EditorDraft, tagsOf } from "../lib/editor";
import { isOwnPicture, PICTURE_ACCEPT } from "../lib/pictures";
import { usePublish } from "../state/publish-context";
import { usePictures } from "./private-pictures";

export function PageDetails({
  draft,
  change,
  kind,
  taken,
  knownTags,
  siteUrl,
  publicUrl,
  publishedSlug,
  addPicture,
}: {
  draft: EditorDraft;
  change: (fields: Partial<EditorDraft>) => void;
  kind: PageData["kind"];
  taken: readonly string[];
  /** Tags already used on this site. */
  knownTags: readonly string[];
  siteUrl: string;
  publicUrl: string;
  /** The address readers have now, for a page that is public. */
  publishedSlug: string | undefined;
  addPicture: (file: File) => Promise<string>;
}) {
  const problem = addressProblem(draft.slug, taken);
  const today = new Date().toISOString().slice(0, 10);
  const words = draft.body.match(/[\p{L}\p{N}’'-]+/gu)?.length ?? 0;
  return (
    <div className="pub-details">
      <CoverPicture draft={draft} change={change} siteUrl={siteUrl} addPicture={addPicture} />
      <div className="pub-field">
        <Label htmlFor="pub-summary">Summary</Label>
        <Textarea
          id="pub-summary"
          rows={3}
          maxLength={500}
          value={draft.summary}
          placeholder={excerpt(draft.body)}
          aria-describedby="pub-summary-help"
          onChange={(event) => change({ summary: event.target.value })}
        />
        <p id="pub-summary-help" className="pub-muted">
          Shown on your front page, in search results and where the link is shared. Leave it empty
          to use the opening words.
        </p>
      </div>
      {kind === "post" && (
        <>
          <TagsField
            tags={tagsOf(draft.keywords)}
            known={knownTags}
            onChange={(tags) => change({ keywords: tags.join(", ") })}
          />
          <div className="pub-field">
            <Label htmlFor="pub-date">Date</Label>
            <Input
              id="pub-date"
              type="date"
              value={draft.published}
              max={today}
              aria-describedby="pub-date-help"
              onChange={(event) => change({ published: event.target.value })}
            />
            <p id="pub-date-help" className="pub-muted">
              {draft.published
                ? "Posts are listed newest first."
                : "Left empty, it is the day you publish."}
            </p>
          </div>
        </>
      )}
      <div className="pub-field">
        <Label htmlFor="pub-slug">Web address</Label>
        <Input
          id="pub-slug"
          value={draft.slug}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={Boolean(problem)}
          aria-describedby="pub-slug-help"
          onChange={(event) => change({ slug: event.target.value })}
        />
        <p id="pub-slug-help" className={problem ? "pub-error" : "pub-muted"} role="status">
          {problem ??
            (publishedSlug && publishedSlug !== draft.slug
              ? "Links people already have to this page will stop working once you update it."
              : `${publicUrl.replace(/^https?:\/\//, "")}${draft.slug}/`)}
        </p>
      </div>
      <p className="pub-muted">
        {words} {words === 1 ? "word" : "words"}
        {words > 200 && `, about ${Math.round(words / 220)} minutes to read`}
      </p>
    </div>
  );
}
function CoverPicture({
  draft,
  change,
  siteUrl,
  addPicture,
}: {
  draft: EditorDraft;
  change: (fields: Partial<EditorDraft>) => void;
  siteUrl: string;
  addPicture: (file: File) => Promise<string>;
}) {
  const { session } = usePublish();
  const own = isOwnPicture(draft.image, siteUrl);
  const { loaded, failed } = usePictures(session, own ? [draft.image] : []);
  const [state, setState] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const shown = loaded.get(draft.image);
  return (
    <div className="pub-field">
      <span className="pub-label" id="pub-cover-label">
        Cover picture
      </span>
      {draft.image ? (
        <div className="pub-cover">
          {shown ? (
            // biome-ignore lint/performance/noImgElement: private bytes read as their owner
            <img src={shown} alt="The cover" referrerPolicy="no-referrer" />
          ) : (
            <p role="status">
              {!own
                ? "Picture from another site. Its address is kept."
                : failed
                  ? "This picture couldn't be loaded."
                  : "Loading picture…"}
            </p>
          )}
          <div className="pub-actions">
            <Button size="sm" variant="outline" onClick={() => input.current?.click()}>
              Replace
            </Button>
            <Button size="sm" variant="ghost" onClick={() => change({ image: "" })}>
              Remove cover
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="pub-cover-empty"
          aria-describedby="pub-cover-help"
          onClick={() => input.current?.click()}
        >
          <ImagePlus size={20} aria-hidden="true" />
          Add a cover picture
        </button>
      )}
      <p id="pub-cover-help" className="pub-muted" role="status">
        {state || "Shown on your front page, where the link is shared, and above the text."}
      </p>
      <input
        ref={input}
        type="file"
        hidden
        accept={PICTURE_ACCEPT}
        aria-label="Choose a cover picture"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setState("Adding the picture…");
          addPicture(file).then(
            (image) => {
              change({ image });
              setState("");
            },
            (error: unknown) =>
              setState(error instanceof Error ? error.message : "That picture couldn't be added."),
          );
        }}
      />
    </div>
  );
}
function TagsField({
  tags,
  known,
  onChange,
}: {
  tags: string[];
  known: readonly string[];
  onChange: (tags: string[]) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  function add(words = text) {
    setText("");
    const next = tagsOf([...tags, words].join(","));
    if (next.length > tags.length) onChange(next);
  }
  function key(event: KeyboardEvent) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      add();
    } else if (event.key === "Backspace" && !text && tags.length) onChange(tags.slice(0, -1));
  }
  return (
    <div className="pub-field">
      <Label htmlFor={id}>Tags</Label>
      <div className="pub-tags">
        {tags.map((tag) => (
          <span key={tag} className="pub-tag">
            {tag}
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={`Remove tag ${tag}`}
              onClick={() => {
                onChange(tags.filter((other) => other !== tag));
                input.current?.focus();
              }}
            >
              <X size={12} aria-hidden="true" />
            </IconButton>
          </span>
        ))}
        <input
          ref={input}
          id={id}
          value={text}
          list={`${id}-known`}
          autoComplete="off"
          maxLength={60}
          placeholder={tags.length ? "" : "garden, ideas"}
          aria-describedby={`${id}-help`}
          onKeyDown={key}
          onBlur={() => text && add()}
          onChange={(event) => setText(event.target.value)}
        />
        <datalist id={`${id}-known`}>
          {known
            .filter((tag) => !tags.includes(tag))
            .map((tag) => (
              <option key={tag} value={tag} />
            ))}
        </datalist>
      </div>
      <p id={`${id}-help`} className="pub-muted">
        Press Enter after each one. Readers can browse by tag once two are in use.
      </p>
    </div>
  );
}
