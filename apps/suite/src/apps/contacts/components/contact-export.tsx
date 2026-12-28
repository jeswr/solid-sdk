// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { saveBlob } from "@/lib/native/save-file";
import { sessionToast } from "@/lib/session/session-toast";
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

const vcardFile = (contact: ContactData) =>
  new File([exportContacts([contact])], "contact.vcf", { type: "text/vcard" });

/** Whether this device can hand a contact to another app or person. */
export function canShareContact(contact: ContactData): boolean {
  try {
    return navigator.canShare?.({ files: [vcardFile(contact)] }) === true;
  } catch {
    return false;
  }
}
type Owner = Parameters<typeof sessionToast>[0];
/** Hands over a contact, exactly as it is given, to another app. */
export async function shareContact(contact: ContactData, owner: Owner): Promise<void> {
  try {
    await navigator.share({ files: [vcardFile(contact)], title: contact.name });
  } catch (error) {
    // Closing the share sheet is not a failure.
    if ((error as Error).name !== "AbortError")
      sessionToast(owner).error("Could not share this contact. Save the file instead.");
  }
}
/** Saves a contact, exactly as it is given, as a file. */
export async function saveContact(contact: ContactData, owner: Owner): Promise<void> {
  try {
    const file = vcardFile(contact);
    if (await saveBlob(file, file.name, file.type)) sessionToast(owner)("Saved contact.vcf");
  } catch {
    sessionToast(owner).error("Could not save this contact. Please try again.");
  }
}
