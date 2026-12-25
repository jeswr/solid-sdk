// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { exportContacts } from "../lib/import-export";
import type { ContactData, ContactGroupData, Snapshot } from "../lib/model";

/** Save these contacts and their labels as one vCard file, and say what it leaves out. */
export function downloadContacts(
  people: readonly Snapshot<ContactData>[],
  groups: readonly Snapshot<ContactGroupData>[],
): void {
  try {
    const labels = new Map<string, string[]>();
    for (const { data } of groups)
      for (const id of data.members ?? []) labels.set(id, [...(labels.get(id) ?? []), data.name]);
    const contacts = people.map(({ url, data }) => ({
      ...data,
      labels: labels.get(`${url}#this`) ?? [],
    }));
    const url = URL.createObjectURL(
      new Blob([exportContacts(contacts)], { type: "text/vcard;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = contacts.length === 1 ? "contact.vcf" : "contacts.vcf";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Exported ${contacts.length === 1 ? "1 contact" : `${contacts.length} contacts`}`, {
      description: "Labels are included. A photo is only its web address.",
    });
  } catch {
    toast.error("Could not export these contacts. Please try again.");
  }
}

/** The card to give away: what reaches the person, not your notes, labels or their birthday. */
function sharedCard({ data }: Snapshot<ContactData>): File {
  const { note: _note, birthday: _day, birthdayMonthDay: _monthDay, photo: _photo, ...card } = data;
  return new File([exportContacts([{ ...card, labels: [] }])], "contact.vcf", {
    type: "text/vcard",
  });
}
/** Whether this device can hand a contact to another app or person. */
export function canShareContact(person: Snapshot<ContactData>): boolean {
  try {
    return navigator.canShare?.({ files: [sharedCard(person)] }) === true;
  } catch {
    return false;
  }
}
export async function shareContact(person: Snapshot<ContactData>): Promise<void> {
  try {
    await navigator.share({ files: [sharedCard(person)], title: person.data.name });
  } catch (error) {
    // Closing the share sheet is not a failure.
    if ((error as Error).name !== "AbortError")
      toast.error("Could not share this contact. Export it instead.");
  }
}
