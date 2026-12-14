// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  EmptyState,
  LoadingSkeleton,
  renderAsync,
  TagInput,
} from "@jeswr/suite-ui";
import { ArrowLeft, Mail, MapPin, Pencil, Phone, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useContact, useContactMutations, useStarred } from "../state/contacts-context";
import {
  contactLabels,
  displayAddress,
  displayBirthday,
  displayPhone,
  homeCountry,
  projectContact,
} from "../state/data";
import { useUsage } from "../state/use-usage";
import { ContactExport } from "./contact-export";
import { ContactLoadError } from "./contact-load-error";
import { ContactProfile } from "./contact-profile";
import { ContactAvatar } from "./contacts-list";

export function ContactDetail({ contactRef, onClose }: { contactRef: string; onClose(): void }) {
  const state = useContact(contactRef);
  const mutations = useContactMutations();
  const { stars, toggle } = useStarred();
  const { record } = useUsage();
  const [confirm, setConfirm] = useState(false);
  // A contact's photo can be on any host, so fetching it on open would tell that host who
  // looked and when (a tracking beacon). It loads only after the person asks (review L8).
  const [shownPhoto, setShownPhoto] = useState<string>();
  const back = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Selecting a different contact moves focus to its Back control.
  useEffect(() => {
    back.current?.focus();
  }, [contactRef]);
  const person = state.contact;
  const webId = safeHttpIri(person?.data.webId);
  return (
    <section className="con-detail" aria-label="Contact details">
      <Button variant="ghost" onClick={onClose} ref={back}>
        <ArrowLeft size={18} className="suite-rtl-mirror" aria-hidden="true" />
        Back to contacts
      </Button>
      {renderAsync({
        loading: state.status === "loading" && <LoadingSkeleton preset="detail" />,
        error: state.status === "error" && (
          <ContactLoadError error={state.error} onRetry={state.retry} />
        ),
        empty: !person && (
          <EmptyState
            title="Contact not found"
            body="This contact may have been removed, or the link is invalid."
          />
        ),
        children: () => {
          if (!person) return null;
          const contact = projectContact(person);
          const id = contact.id;
          const labels = contactLabels(id, state.data.groups).map((g) => `${g.url}#this`);
          return (
            <>
              <header className="con-detail-header">
                <ContactAvatar
                  contact={contact}
                  large
                  photo={shownPhoto === person.data.photo ? shownPhoto : undefined}
                />
                <h2>{person.data.name}</h2>
                {person.data.photo && shownPhoto !== person.data.photo && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShownPhoto(person.data.photo)}
                  >
                    Show photo
                  </Button>
                )}
                {person.data.organization && <p>{person.data.organization}</p>}
                {person.data.birthday && (
                  <p className="con-detail-birthday">
                    Birthday: {displayBirthday(person.data.birthday)}
                  </p>
                )}
              </header>
              <div className="con-detail-actions">
                <button
                  type="button"
                  className="con-icon"
                  aria-label={`Star ${person.data.name}`}
                  aria-pressed={stars.has(id)}
                  onClick={() => toggle(id)}
                >
                  <Star
                    size={20}
                    fill={stars.has(id) ? "currentColor" : "none"}
                    aria-hidden="true"
                  />
                </button>
                <Button variant="outline" asChild>
                  <Link href={`/contacts/c/${contactRef}/edit`}>
                    <Pencil size={16} aria-hidden="true" />
                    Edit
                  </Link>
                </Button>
                <Button variant="ghost" onClick={() => setConfirm(true)}>
                  <Trash2 size={16} aria-hidden="true" />
                  Delete
                </Button>
              </div>
              <ContactExport contacts={[person.data]} />
              <div className="con-contact-points">
                {(person.data.emails ?? []).map((email) => (
                  <a
                    key={email}
                    href={`mailto:${email.replace(/^mailto:/, "")}`}
                    aria-label={`Email ${person.data.name}: ${email.replace(/^mailto:/, "")}`}
                    onClick={() => record(id)}
                  >
                    <Mail size={18} aria-hidden="true" />
                    <span>{email.replace(/^mailto:/, "")}</span>
                  </a>
                ))}
                {(person.data.phones ?? []).map((phone) => (
                  <a
                    key={phone}
                    href={`tel:${phone.replace(/^tel:/, "")}`}
                    aria-label={`Call ${person.data.name}: ${displayPhone(phone)}`}
                    onClick={() => record(id)}
                  >
                    <Phone size={18} aria-hidden="true" />
                    <span>{displayPhone(phone)}</span>
                  </a>
                ))}
                {(person.data.addresses ?? []).map((address, index) => {
                  // AUTHORED-BY Claude Opus 5.5
                  const kind =
                    address.kind === "home" ? "Home" : address.kind === "work" ? "Work" : "Address";
                  const text = displayAddress(address, homeCountry(navigator.language));
                  return (
                    <a
                      // Addresses have no identity of their own; order is stable per snapshot.
                      // biome-ignore lint/suspicious/noArrayIndexKey: see above.
                      key={index}
                      href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(text.replaceAll("\n", ", "))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Map ${address.kind ? `${address.kind} ` : ""}address for ${person.data.name}: ${text.replaceAll("\n", ", ")} (opens in a new tab)`}
                    >
                      <MapPin size={18} aria-hidden="true" />
                      <span>
                        <span className="con-address-kind">{kind}</span>
                        <span className="con-address-text">{text}</span>
                      </span>
                    </a>
                  );
                })}
                {webId && (
                  <ContactProfile
                    webId={webId}
                    contactName={person.data.name}
                    onOpen={() => record(id)}
                  />
                )}
              </div>
              {person.data.note && (
                <div className="con-note">
                  <h3>Notes</h3>
                  <p>{person.data.note}</p>
                </div>
              )}
              <TagInput
                label="Labels"
                options={state.data.groups.map((g) => ({
                  id: `${g.url}#this`,
                  label: g.data.name,
                }))}
                value={labels}
                onChange={(next) => {
                  for (const label of new Set([...labels, ...next]))
                    if (labels.includes(label) !== next.includes(label))
                      void mutations.setLabel(id, label, next.includes(label)).catch(() => {});
                }}
              />
              <AlertDialog open={confirm} onOpenChange={setConfirm}>
                <AlertDialogContent>
                  <AlertDialogTitle>Delete {person.data.name}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    It moves to Trash, where you can restore it for 30 days.
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={() => {
                        onClose();
                        void mutations.delete(id).catch(() => {});
                      }}
                    >
                      Delete contact
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          );
        },
      })}
    </section>
  );
}
