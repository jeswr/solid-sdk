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
      description:
        "Labels are included. Types on emails and phones, such as work, aren't, and a photo is only its web address.",
    });
  } catch {
    toast.error("Could not export these contacts. Please try again.");
  }
}
