// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6

import type { WalletItemData as GeneratedWalletItemData } from "./generated/model.js";
import { entities } from "./generated/model.js";

type RequiredFields = "name" | "kind" | "created" | "modified";
/** Undefined clears optional metadata; generated writes omit those values. */
export type WalletItemData = Pick<GeneratedWalletItemData, RequiredFields> & {
  [Key in Exclude<keyof GeneratedWalletItemData, RequiredFields>]?:
    | GeneratedWalletItemData[Key]
    | undefined;
};
/** Every RDF read, write and serialisation is generated. */
export const walletItem = entities.WalletItem;
export const WALLET_CLASS = "https://schema.org/DigitalDocument";
export const ITEM_KINDS = [
  "passport",
  "identity-card",
  "driving-licence",
  "residence-permit",
  "insurance",
  "health-card",
  "membership",
  "loyalty-card",
  "library-card",
  "ticket",
  "vaccination",
  "certificate",
  "verifiable-credential",
  "other",
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const KIND_LABELS: Record<ItemKind, string> = {
  passport: "Passports",
  "identity-card": "Identity cards",
  "driving-licence": "Driving licences",
  "residence-permit": "Residence permits",
  insurance: "Insurance",
  "health-card": "Health cards",
  membership: "Memberships",
  "loyalty-card": "Loyalty cards",
  "library-card": "Library cards",
  ticket: "Tickets",
  vaccination: "Vaccinations",
  certificate: "Certificates",
  "verifiable-credential": "Verifiable credentials",
  other: "Other documents",
};
