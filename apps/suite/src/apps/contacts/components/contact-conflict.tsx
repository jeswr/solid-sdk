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
  Button,
} from "@jeswr/suite-ui";
import type { ContactData } from "../lib/model";
import { isStoredPhoto } from "../lib/model/photo";
import {
  applyContactPatch,
  birthdayText,
  type ContactPatch,
  displayAddress,
  displayPhone,
} from "../state/data";
import { pointsText } from "./contact-merge";

/** The form's fields, each with the contact's fields it changes. */
export const EDITED = {
  name: ["name"],
  organization: ["organization"],
  jobTitle: ["jobTitle"],
  emails: ["emails", "emailTypes"],
  phones: ["phones", "phoneTypes"],
  addresses: ["addresses"],
  birthday: ["birthday", "birthdayMonthDay"],
  websites: ["websites"],
  webId: ["webId"],
  note: ["note"],
  photo: ["photo"],
} as const satisfies Record<string, readonly (keyof ContactPatch)[]>;
export type Edited = keyof typeof EDITED;
export const FORM_FIELDS = Object.keys(EDITED) as Edited[];
/** The form's fields that hold these of the contact's. */
export const formFields = (fields: readonly (keyof ContactPatch)[]) =>
  FORM_FIELDS.filter((field) => EDITED[field].some((own) => fields.includes(own)));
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
function fieldText(data: ContactPatch, field: Edited, bookUrl: string): string {
  if (field === "photo" && isStoredPhoto(bookUrl, data.photo)) return "a saved photo";
  const whole: ContactData = applyContactPatch({ name: "" }, data);
  if (field === "emails")
    return pointsText(whole, "emails", (v) => v.replace(/^mailto:/i, "")).join(", ");
  if (field === "phones") return pointsText(whole, "phones", displayPhone).join(", ");
  if (field === "websites") return (data.websites ?? []).join(", ");
  if (field === "birthday") return birthdayText(whole);
  if (field === "addresses")
    return (data.addresses ?? [])
      .map((address) => displayAddress(address, "").replaceAll("\n", ", "))
      .join("; ");
  return data[field] ?? "";
}

/** Compare only the fields changed on both devices, including any cleared in the draft. */
export function ContactConflict({
  conflict,
  bookUrl,
  queued,
  onClose,
  onChoose,
}: {
  conflict:
    | { fields: readonly (keyof ContactPatch)[]; mine: ContactPatch; current: ContactData }
    | undefined;
  bookUrl: string;
  queued?: boolean;
  onClose(): void;
  onChoose(keepMine: boolean): void;
}) {
  return (
    <AlertDialog
      open={conflict !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>This contact was changed elsewhere</AlertDialogTitle>
        <AlertDialogDescription>
          {queued
            ? "Choose which details to keep. Your other changes will be saved too."
            : "Someone, or another device, changed what you were editing. Choose which to keep."}
        </AlertDialogDescription>
        <dl>
          {formFields(conflict?.fields ?? []).map((field) => (
            <div key={field} className="con-field">
              <dt>{FIELD_NAMES[field]}</dt>
              <dd>Yours: {(conflict && fieldText(conflict.mine, field, bookUrl)) || "(empty)"}</dd>
              <dd>
                Changed elsewhere:{" "}
                {(conflict && fieldText(conflict.current, field, bookUrl)) || "(empty)"}
              </dd>
            </div>
          ))}
        </dl>
        <AlertDialogFooter>
          <AlertDialogCancel>{queued ? "Decide later" : "Keep editing"}</AlertDialogCancel>
          <Button variant="outline" onClick={() => onChoose(false)}>
            Use the other version
          </Button>
          <AlertDialogAction onClick={() => onChoose(true)}>Save mine</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
