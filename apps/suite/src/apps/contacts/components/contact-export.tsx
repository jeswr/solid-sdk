// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { exportContacts } from "../lib/import-export";
import type { ContactData } from "../lib/model";

/** Save these contacts as one vCard file. Returns whether the download started. */
export function downloadContacts(contacts: readonly ContactData[]): boolean {
  try {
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
    return true;
  } catch {
    toast.error("Could not export these contacts. Please try again.");
    return false;
  }
}
