// AUTHORED-BY GPT-6.3 Astra
"use client";
import { linkPresentation, linkTitle } from "@jeswr/solid-publish";
import { Button, Input, Label, Switch } from "@jeswr/suite-ui";
import { type Editor, getMarkRange } from "@tiptap/react";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { FormLink } from "@/apps/forms/lib/data/browse";
import { fillLink } from "@/apps/forms/lib/form-url";
import { typedLink } from "../lib/body/links";
import { usePublish } from "../state/publish-context";

export type Linking = false | "button" | "link";

/** Open the library on demand. A plain link has no reason to read anything in Forms. */
function OwnForms({ back, choose }: { back: () => void; choose: (form: FormLink) => void }) {
  const { session } = usePublish();
  const [attempt, retry] = useState(0);
  const [found, setFound] = useState<{ forms: FormLink[]; incomplete: boolean }>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a retry asks storage again
  useEffect(() => {
    let here = true;
    search.current?.focus();
    setFound(undefined);
    setFailed(false);
    void import("@/apps/forms/lib/data/browse")
      .then(({ availableForms }) => availableForms(session))
      .then(
        (result) => {
          if (here) setFound(result);
        },
        () => {
          if (here) setFailed(true);
        },
      );
    return () => {
      here = false;
    };
  }, [session, attempt]);
  const matches = found?.forms.filter(({ label }) =>
    label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const names = new Map<string, number>();
  for (const { label } of matches ?? []) names.set(label, (names.get(label) ?? 0) + 1);
  return (
    <div className="pub-form-links">
      <Button type="button" variant="ghost" size="sm" onClick={back}>
        <ArrowLeft size={15} aria-hidden="true" />
        Back to link
      </Button>
      <Label htmlFor={id}>Your forms</Label>
      <Input
        id={id}
        ref={search}
        type="search"
        value={query}
        autoComplete="off"
        placeholder="Find a form"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.nativeEvent.isComposing &&
            event.nativeEvent.keyCode !== 229 &&
            matches?.length === 1
          ) {
            event.preventDefault();
            choose(matches[0] as FormLink);
          }
        }}
      />
      <p className="pub-muted">
        Only forms already open to anyone are shown. Linking leaves sharing as it is.
      </p>
      {!found && !failed && <p role="status">Checking forms…</p>}
      {matches?.length === 0 && (
        <p role="status">{query ? "No matching forms." : "No forms are open to anyone."}</p>
      )}
      {matches && matches.length > 0 && (
        <ul aria-label="Forms open to anyone">
          {matches.map((form) => (
            <li key={form.shape}>
              <button type="button" onClick={() => choose(form)}>
                <ClipboardList size={17} aria-hidden="true" />
                <span>
                  {form.label}
                  {(names.get(form.label) ?? 0) > 1 && (
                    <small>{new URL(form.shape).pathname.split("/").at(-1)}</small>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {(failed || found?.incomplete) && (
        <>
          <p className="pub-error" role="alert">
            {failed ? "Couldn't check your forms." : "Some forms couldn't be checked."}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => retry((n) => n + 1)}>
            Try again
          </Button>
        </>
      )}
    </div>
  );
}

function linkSelection(editor: Editor) {
  const { doc, selection, schema } = editor.state;
  const current = editor.isActive("link") ? editor.getAttributes("link") : undefined;
  const mark = schema.marks.link;
  const range = current && mark && selection.empty && getMarkRange(selection.$from, mark, current);
  const { from, to } = range || selection;
  const label = doc.textBetween(from, to, " ");
  return {
    from,
    to,
    label,
    current,
    plain:
      selection.$from.sameParent(selection.$to) &&
      !selection.$from.parent.type.spec.code &&
      label.length === to - from,
  };
}

export function LinkForm({
  editor,
  close,
  asButton,
}: {
  editor: Editor;
  close: () => void;
  asButton: boolean;
}) {
  const id = useId();
  const [selection] = useState(() => linkSelection(editor));
  const { from, to, current, plain } = selection;
  const appearance = linkPresentation(current?.title);
  const [button, setButton] = useState(asButton || appearance.button);
  const [value, setValue] = useState<string>(current?.href ?? "");
  const [label, setLabel] = useState(selection.label);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const words = useRef<HTMLInputElement>(null);
  const labelProblem = error === "Give the button some text.";
  function finish() {
    editor.view.focus();
    close();
  }
  function apply(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const href = typedLink(value);
    if (!href) {
      setError("Enter a web address, such as example.org, or an email address.");
      address.current?.focus();
      return;
    }
    if (button && !label.trim()) {
      setError("Give the button some text.");
      words.current?.focus();
      return;
    }
    const attrs = { href, title: linkTitle(button, appearance.title) };
    const chain = editor.chain().setTextSelection({ from, to });
    if (plain && (from === to || label !== selection.label)) {
      const marks = editor.state.doc
        .resolve(from)
        .marks()
        .filter((mark) => mark.type.name !== "link")
        .map((mark) => mark.toJSON());
      chain.insertContent({
        type: "text",
        text: label.trim() || value.trim(),
        marks: [...marks, { type: "link", attrs }],
      });
    } else chain.setMark("link", attrs).setTextSelection(to);
    chain.unsetMark("link").run();
    finish();
  }
  if (choosing)
    return (
      <OwnForms
        back={() => {
          setChoosing(false);
          requestAnimationFrame(() => address.current?.focus());
        }}
        choose={(form) => {
          setValue(fillLink(window.location.origin, form.shape));
          if (!label.trim()) setLabel(form.label);
          setChoosing(false);
          setError("");
          requestAnimationFrame(() => {
            (words.current ?? address.current)?.focus();
          });
        }}
      />
    );
  return (
    <form onSubmit={apply}>
      <Label htmlFor={id}>Link to</Label>
      <Input
        ref={address}
        id={id}
        value={value}
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="example.org"
        aria-invalid={Boolean(error) && !labelProblem}
        aria-describedby={error && !labelProblem ? `${id}-error` : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setError("");
        }}
      />
      <Button type="button" variant="outline" size="sm" onClick={() => setChoosing(true)}>
        <ClipboardList size={15} aria-hidden="true" />
        Choose a form
      </Button>
      {plain && (
        <>
          <Label htmlFor={`${id}-words`}>{button ? "Button text" : "Link text"}</Label>
          <Input
            id={`${id}-words`}
            value={label}
            autoComplete="off"
            ref={words}
            placeholder={button ? "Read more" : "Use the address"}
            aria-invalid={labelProblem}
            aria-describedby={labelProblem ? `${id}-error` : undefined}
            onChange={(event) => {
              setLabel(event.target.value);
              setError("");
            }}
          />
        </>
      )}
      <div className="pub-button-toggle">
        <Label htmlFor={`${id}-button`}>Show as a button</Label>
        <Switch
          id={`${id}-button`}
          checked={button}
          onCheckedChange={(on) => {
            setButton(on);
            setError("");
          }}
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="pub-error">
          {error}
        </p>
      )}
      <div className="pub-actions">
        {current && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              editor
                .chain()
                .setTextSelection({ from, to })
                .unsetMark("link")
                .setTextSelection(to)
                .run();
              finish();
            }}
          >
            Remove link
          </Button>
        )}
        <Button type="submit" size="sm">
          {current
            ? button
              ? "Change button"
              : "Change link"
            : button
              ? "Add button"
              : "Add link"}
        </Button>
      </div>
    </form>
  );
}
