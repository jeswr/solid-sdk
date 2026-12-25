// AUTHORED-BY Claude Opus 5.6
/** What the owner's own profile says about them. */
import type { PodItem } from "@jeswr/pod-ask";
import { NS } from "@jeswr/suite-vocab";
import { LiteralAs, NamedNodeAs, OptionalFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { Contact } from "@/apps/contacts/lib/model";
import { postal, schemeless } from "./people";
import { fact, item, type PodSource } from "./source";

class Owner extends Contact {
  get role() {
    return (
      OptionalFrom.subjectPredicate(this, `${NS.VCARD}role`, LiteralAs.string) ??
      OptionalFrom.subjectPredicate(this, `${NS.VCARD}title`, LiteralAs.string)
    );
  }
  get homepage() {
    return OptionalFrom.subjectPredicate(this, `${NS.FOAF}homepage`, NamedNodeAs.string);
  }
}
/** A value that is written in a way nobody expects leaves out only itself. */
function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

export function ownProfile({ owner }: PodSource): PodItem[] {
  if (!owner.profile) return [];
  const card = new Owner(owner.webId, owner.profile, DataFactory);
  const maybe = <T>(read: () => T | undefined) => attempt(read, undefined);
  const said = [
    ...attempt(() => card.emails, []).flatMap((email) => fact("email", schemeless(email), "email")),
    ...attempt(() => card.phones, []).flatMap((phone) => fact("phone", schemeless(phone), "phone")),
    ...fact(
      "address",
      maybe(() => postal({ addresses: card.addresses })),
    ),
    ...fact(
      "birthday",
      maybe(() => card.birthday),
      "date",
    ),
    ...fact(
      "organisation",
      maybe(() => card.organization),
    ),
    ...fact(
      "role",
      maybe(() => card.role),
    ),
    ...fact(
      "website",
      maybe(() => card.homepage),
    ),
  ];
  // An account that says nothing about its owner is not something in the pod.
  if (!said.length) return [];
  return [
    item({
      url: owner.webId,
      kind: "other",
      app: "home",
      href: "/settings/account",
      title: owner.name,
      facts: [...fact("type", "profile"), ...said, ...fact("webid", owner.webId)],
    }),
  ];
}
