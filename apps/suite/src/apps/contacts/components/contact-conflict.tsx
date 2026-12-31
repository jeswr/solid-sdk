// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Avatar,
  AvatarImage,
  Button,
} from "@jeswr/suite-ui";
import { useId, useState } from "react";
import type { ContactData } from "../lib/model";
import { isStoredPhoto } from "../lib/model/photo";
import {
  applyContactPatch,
  birthdayText,
  type ContactPatch,
  displayAddress,
  displayPhone,
} from "../state/data";
import { type EditChoice, type Edited, formFields } from "../state/outbox";
import { useStoredPhoto } from "../state/use-photo";
import { pointsText } from "./contact-merge";

const FIELD_NAMES: Record<Edited, string> = {
  name: "Full name",
  organization: "Organisation",
  jobTitle: "Job title",
  websites: "Websites",
  emails: "Emails",
  phones: "Phones",
  addresses: "Addresses",
  webId: "Solid account",
  note: "Note",
  birthday: "Birthday",
  photo: "Photo",
};
/** One field's value as a line to compare. */
function fieldText(data: ContactPatch, field: Edited, bookUrl: string) {
  if (field === "photo" && isStoredPhoto(bookUrl, data.photo))
    return <SavedPhoto url={data.photo} />;
  const whole: ContactData = applyContactPatch({ name: "" }, data);
  if (field === "emails")
    return pointsText(whole, "emails", (v) => v.replace(/^mailto:/i, "")).join(", ");
  if (field === "phones") return pointsText(whole, "phones", displayPhone).join(", ");
  if (field === "websites") return (data.websites ?? []).join(", ");
  if (field === "birthday") return birthdayText(whole);
  if (field === "addresses")
    return (data.addresses ?? [])
      .map((address) => {
        const text = displayAddress(address, "").replaceAll("\n", ", ");
        return address.kind ? `${text} (${address.kind})` : text;
      })
      .join("; ");
  return data[field] ?? "";
}

function SavedPhoto({ url }: { url: string | undefined }) {
  const photo = useStoredPhoto(url);
  return photo ? (
    <Avatar className="con-avatar con-avatar-large">
      <AvatarImage src={photo} alt="Saved photo" />
    </Avatar>
  ) : (
    "a saved photo"
  );
}

type Comparison = {
  fields: readonly (keyof ContactPatch)[];
  mine: ContactPatch;
  current: ContactData;
};

/** Compare only the fields changed on both devices, including any cleared in the draft. */
export function ContactConflict({
  conflict,
  bookUrl,
  queued = false,
  onClose,
  onChoose,
}: {
  conflict: Comparison | undefined;
  bookUrl: string;
  queued?: boolean;
  onClose(): void;
  onChoose(choice: EditChoice): void;
}) {
  return (
    <AlertDialog
      open={conflict !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {conflict && (
        <Choices conflict={conflict} bookUrl={bookUrl} queued={queued} onChoose={onChoose} />
      )}
    </AlertDialog>
  );
}

function Choices({
  conflict,
  bookUrl,
  queued,
  onChoose,
}: {
  conflict: Comparison;
  bookUrl: string;
  queued: boolean;
  onChoose(choice: EditChoice): void;
}) {
  const id = useId();
  const fields = formFields(conflict.fields);
  const [chosen, setChosen] = useState<Partial<Record<Edited, boolean>>>({});
  const choosing = Object.keys(chosen).length > 0;
  return (
    <AlertDialogContent className="con-conflict">
      <AlertDialogTitle>This contact was changed elsewhere</AlertDialogTitle>
      <AlertDialogDescription>
        {fields.length > 1
          ? "Choose which version to keep for each detail, or keep one version for all of them."
          : "Choose which version to keep."}{" "}
        Your other changes will be kept too.
      </AlertDialogDescription>
      <div className="con-conflict-values">
        {fields.map((field) => {
          const mine = <>Yours: {fieldText(conflict.mine, field, bookUrl) || "(empty)"}</>;
          const other = (
            <>Changed elsewhere: {fieldText(conflict.current, field, bookUrl) || "(empty)"}</>
          );
          if (fields.length === 1)
            return (
              <dl key={field} className="con-field">
                <dt>{FIELD_NAMES[field]}</dt>
                <dd>{mine}</dd>
                <dd>{other}</dd>
              </dl>
            );
          return (
            <fieldset key={field}>
              <legend>{FIELD_NAMES[field]}</legend>
              {[true, false].map((own) => (
                <label key={String(own)}>
                  <input
                    type="radio"
                    name={`${id}-${field}`}
                    checked={chosen[field] === own}
                    onChange={() => setChosen({ ...chosen, [field]: own })}
                  />
                  <span>{own ? mine : other}</span>
                </label>
              ))}
            </fieldset>
          );
        })}
      </div>
      <AlertDialogFooter>
        <AlertDialogCancel>{queued ? "Decide later" : "Keep editing"}</AlertDialogCancel>
        {choosing ? (
          <AlertDialogAction
            disabled={fields.some((field) => chosen[field] === undefined)}
            onClick={() => onChoose(fields.filter((field) => chosen[field]))}
          >
            Save choices
          </AlertDialogAction>
        ) : (
          <>
            <Button variant="outline" onClick={() => onChoose(false)}>
              Use the other version
            </Button>
            <AlertDialogAction onClick={() => onChoose(true)}>Save mine</AlertDialogAction>
          </>
        )}
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}
