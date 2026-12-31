// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "@jeswr/suite-ui";
import { Check } from "lucide-react";
import { useMemo, useState } from "react";
import { formatDay } from "@/lib/dates";
import { type Choice, compareDrafts } from "../lib/compare";
import type { EditorDraft } from "../lib/editor";

const labels: Record<keyof EditorDraft, string> = {
  title: "Title",
  slug: "Web address",
  body: "Text",
  summary: "Summary",
  keywords: "Tags",
  image: "Cover picture",
  published: "Date",
};
const captions: Record<Choice, string> = {
  mine: "In this tab",
  other: "Saved elsewhere",
  both: "Both edits",
};

/** Show source as text here. No picture, link or embedded content in a version is opened. */
function words(field: keyof EditorDraft, value: string) {
  if (!value) return <span className="pub-muted">Empty</span>;
  if (
    field === "published" &&
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
    return formatDay(value);
  return value;
}

interface CompareProps {
  original: EditorDraft | undefined;
  mine: EditorDraft;
  other: EditorDraft;
  online: boolean;
  close(): void;
  save(draft: EditorDraft): void;
  copy(): Promise<boolean>;
}

export function CompareVersions({
  original,
  mine,
  other,
  online,
  close,
  save,
  copy,
}: CompareProps) {
  const fields = useMemo(() => compareDrafts(original, mine, other), [original, mine, other]);
  const [picks, setPicks] = useState<Partial<Record<keyof EditorDraft, Choice>>>({});
  const [copying, setCopying] = useState(false);
  const [failed, setFailed] = useState(false);
  const chosen = { ...mine };
  let remaining = 0;
  for (const { field, choice, combined } of fields) {
    const use = picks[field] ?? choice;
    if (!use) remaining++;
    else if (use === "other") chosen[field] = other[field];
    else if (use === "both" && combined !== undefined) chosen[field] = combined;
  }
  async function keepCopy() {
    setCopying(true);
    if (!(await copy())) {
      setFailed(true);
      setCopying(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !copying) close();
      }}
    >
      <DialogContent
        className="pub-compare"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (
            document.getElementById("pub-compare-open") ?? document.getElementById("pub-title")
          )?.focus();
        }}
      >
        <header className="pub-history-head">
          <DialogTitle>Compare versions</DialogTitle>
          <DialogDescription>
            {fields.length
              ? "Choose what to keep in the draft. Separate edits are selected for you."
              : "The writing matches. Only the saved version has changed."}{" "}
            Nothing here publishes the page.
          </DialogDescription>
        </header>
        <div className="pub-compare-fields">
          {fields.map(({ field, choice, combined }) => {
            const selected = picks[field] ?? choice;
            const options: Choice[] =
              combined === undefined ? ["mine", "other"] : ["mine", "other", "both"];
            return (
              <fieldset key={field} disabled={copying}>
                <legend>{labels[field]}</legend>
                <div className="pub-compare-options">
                  {options.map((value) => (
                    <label key={value} data-choice={value}>
                      <span>
                        <input
                          type="radio"
                          name={field}
                          checked={selected === value}
                          onChange={() => setPicks((previous) => ({ ...previous, [field]: value }))}
                        />
                        {captions[value]}
                        {selected === value && <Check size={16} aria-hidden="true" />}
                      </span>
                      <span dir="auto">
                        {words(
                          field,
                          value === "mine"
                            ? mine[field]
                            : value === "other"
                              ? other[field]
                              : (combined ?? ""),
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </div>
        <footer className="pub-compare-foot">
          <p role="status" className={failed ? "pub-error" : "pub-muted"}>
            {failed
              ? "The copy couldn't be saved. Both versions are still here."
              : !online
                ? "Reconnect to save your choice."
                : remaining
                  ? `Choose ${remaining === 1 ? "one more field" : `${remaining} more fields`} to continue.`
                  : "Save a copy to keep your writing in a separate draft."}
          </p>
          <div className="pub-actions">
            <Button variant="outline" disabled={!online || copying} onClick={() => void keepCopy()}>
              {copying ? "Saving a copy…" : "Save mine as a copy"}
            </Button>
            <Button disabled={!online || copying || remaining > 0} onClick={() => save(chosen)}>
              {fields.length ? "Save combination" : "Use saved version"}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
