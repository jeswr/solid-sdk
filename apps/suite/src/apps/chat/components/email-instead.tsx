// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, type PersonWithoutAccount } from "@jeswr/suite-ui";
import { Mail } from "lucide-react";
import Link from "next/link";
import { composeHref } from "@/apps/contacts/state/data";

/** What to do about a contact Chat can't write to: conversations need an account to open them. */
export function EmailInstead({ person }: { person: PersonWithoutAccount }) {
  const email = person.emails?.[0];
  if (!email)
    return (
      <p>
        There's no email address for them either. Add one in Contacts, or their account ID once they
        have it.
      </p>
    );
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={composeHref(email)}>
        <Mail size={16} aria-hidden="true" />
        Email {person.displayName}
      </Link>
    </Button>
  );
}
/** For the picker's `instead`. */
export const emailInstead = (person: PersonWithoutAccount) => <EmailInstead person={person} />;
