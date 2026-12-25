// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  LoadingSkeleton,
  renderAsync,
  toast,
} from "@jeswr/suite-ui";
import {
  ArrowLeft,
  Cake,
  Copy,
  Download,
  Ellipsis,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquareText,
  Pencil,
  Phone,
  Printer,
  Share2,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { hasApp } from "@/lib/left-out-apps";
import { encodeRef } from "@/lib/refs";
import { usePodSessionState } from "@/lib/session/pod-session";
import { kindName, type PointField, pointKind, pointTypes } from "../lib/points";
import { useContact, useContactMutations, useStarred } from "../state/contacts-context";
import {
  birthdayText,
  composeHref,
  displayAddress,
  displayPhone,
  homeCountry,
  messageHref,
  projectContact,
  textHref,
} from "../state/data";
import { useHoldsPhoto } from "../state/use-photo";
import { useForgetRecent } from "../state/use-recent";
import { useUsage } from "../state/use-usage";
import { downloadContacts } from "./contact-export";
import { ContactLabels } from "./contact-labels";
import { ContactLoadError } from "./contact-load-error";
import { ContactProfile } from "./contact-profile";
import { ContactRecent } from "./contact-recent";
import { ContactShare } from "./contact-share";
import { ContactAvatar } from "./contacts-list";

function CopyButton({ value, label }: { value: string; label: string }) {
  return (
    <IconButton
      label={`Copy ${label}`}
      size="icon-sm"
      variant="ghost"
      className="con-copy"
      onClick={() => {
        void Promise.resolve()
          .then(() => navigator.clipboard.writeText(value))
          .then(
            () => toast(`Copied ${value.replaceAll("\n", ", ")}`),
            () => toast.error("This browser didn't allow copying."),
          );
      }}
    >
      <Copy size={16} aria-hidden="true" />
    </IconButton>
  );
}

/** An address without its https:// and closing slash. */
const shownWebsite = (website: string) => website.replace(/^https?:\/\//i, "").replace(/\/$/, "");
const spoken = (kind: string) => (kind ? ` (${kind})` : "");
function PointText({ kind, children }: { kind: string; children: string }) {
  return (
    <span>
      <span className="con-point-text">{children}</span>
      {kind && <span className="con-point-meta">{kindName(kind)}</span>}
    </span>
  );
}

export function ContactDetail({
  contactRef,
  onClose,
  onDeleted = onClose,
}: {
  contactRef: string;
  onClose(): void;
  /** Leaves the card of a contact that is being deleted. */
  onDeleted?(): void;
}) {
  const state = useContact(contactRef);
  const mutations = useContactMutations();
  const { stars, toggle } = useStarred();
  const { record } = useUsage();
  const session = usePodSessionState();
  const forgetRecent = useForgetRecent();
  // A contact's photo can be on any host, so fetching it on open would tell that host who
  // looked and when (a tracking beacon). It loads only after the person asks (review L8).
  const [shownPhoto, setShownPhoto] = useState<string>();
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const [sharing, setSharing] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Selecting a different contact moves focus to its Back control.
  useEffect(() => {
    back.current?.focus();
  }, [contactRef]);
  // The contact being deleted stays on its card until the card has closed.
  const [leaving, setLeaving] = useState<{ ref: string; person: typeof state.contact }>();
  const person = state.contact ?? (leaving?.ref === contactRef ? leaving.person : undefined);
  // One in the person's own storage asks nobody else, so it shows at once.
  const photo = useHoldsPhoto(person?.data.photo) ? undefined : person?.data.photo;
  const webId = safeHttpIri(person?.data.webId);
  const own = session.status === "ready" && session.session.webId === webId;
  const canMessage = !!webId && !own && hasApp("chat");
  const starred = person !== undefined && stars.has(`${person.url}#this`);
  return (
    <section className="con-detail" aria-label="Contact details">
      <div className="con-detail-bar">
        <Button variant="ghost" size="sm" onClick={onClose} ref={back}>
          <ArrowLeft size={18} className="suite-rtl-mirror" aria-hidden="true" />
          Back<span className="sr-only"> to contacts</span>
        </Button>
        {person && (
          <div className="con-detail-actions">
            <button
              type="button"
              className="con-icon"
              aria-label={`Star ${person.data.name}`}
              aria-pressed={starred}
              onClick={() => toggle(`${person.url}#this`)}
            >
              <Star size={20} fill={starred ? "currentColor" : "none"} aria-hidden="true" />
            </button>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/contacts/c/${contactRef}/edit`}>
                <Pencil size={16} aria-hidden="true" />
                Edit
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  ref={more}
                  type="button"
                  className="con-icon"
                  aria-label={`More for ${person.data.name}`}
                >
                  <Ellipsis size={20} aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setSharing(true)}>
                  <Share2 aria-hidden="true" />
                  Share…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => downloadContacts([person], state.allGroups)}>
                  <Download aria-hidden="true" />
                  Export (.vcf)
                </DropdownMenuItem>
                {/* Once the menu has gone, so that it is not on the paper. */}
                <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 100)}>
                  <Printer aria-hidden="true" />
                  Print
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => {
                    setLeaving({ ref: contactRef, person });
                    onDeleted();
                    void mutations.delete(`${person.url}#this`).catch(() => {});
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      {person && sharing && (
        <ContactShare
          data={person.data}
          onClose={() => setSharing(false)}
          // The menu item that opened it has gone.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            more.current?.focus();
          }}
        />
      )}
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
          const emails = (person.data.emails ?? []).map((email) => email.replace(/^mailto:/i, ""));
          const phones = person.data.phones ?? [];
          const kindOf = (field: PointField, value: string) =>
            pointKind(pointTypes(person.data, field, value));
          // Nobody answers a fax, and texts reach a mobile first.
          const voice = phones.filter((phone) => !/fax|pager/.test(kindOf("phones", phone)));
          const text = voice.find((phone) => kindOf("phones", phone).includes("mobile"));
          const call = voice[0];
          const textable = text ?? call;
          const company =
            person.data.organization === person.data.name ? undefined : person.data.organization;
          const position = [person.data.jobTitle, company].filter(Boolean).join(", ");
          const birthday = birthdayText(person.data);
          const used = () => {
            record(id);
            forgetRecent();
          };
          return (
            <>
              <header className="con-detail-header">
                <ContactAvatar
                  contact={contact}
                  large
                  photo={shownPhoto === photo ? shownPhoto : undefined}
                  onPhotoError={() => {
                    setFailedPhoto(shownPhoto);
                    setShownPhoto(undefined);
                  }}
                />
                <h2>{person.data.name}</h2>
                {photo && (
                  // One button for both, so it keeps the focus when it is pressed.
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setFailedPhoto(undefined);
                      setShownPhoto(shownPhoto === photo ? undefined : photo);
                    }}
                  >
                    {shownPhoto === photo ? "Hide photo" : "Show photo"}
                  </Button>
                )}
                {photo && (
                  <p role="status" className={failedPhoto === photo ? undefined : "sr-only"}>
                    {failedPhoto === photo ? "The photo couldn't be loaded." : ""}
                  </p>
                )}
                {position && <p>{position}</p>}
              </header>
              {(emails[0] || call || canMessage) && (
                <div className="con-quick">
                  {emails[0] && (
                    <Button asChild>
                      <Link
                        href={composeHref(emails[0])}
                        prefetch={false}
                        onClick={used}
                        aria-label={`Email ${person.data.name}`}
                      >
                        <Mail size={16} aria-hidden="true" />
                        Email
                      </Link>
                    </Button>
                  )}
                  {canMessage && (
                    <Button variant="outline" asChild>
                      <Link
                        href={messageHref(webId)}
                        prefetch={false}
                        onClick={used}
                        aria-label={`Message ${person.data.name}`}
                      >
                        <MessageCircle size={16} aria-hidden="true" />
                        Message
                      </Link>
                    </Button>
                  )}
                  {call && (
                    <Button variant="outline" asChild>
                      <a
                        href={`tel:${call.replace(/^tel:/, "")}`}
                        onClick={used}
                        aria-label={`Call ${person.data.name}`}
                      >
                        <Phone size={16} aria-hidden="true" />
                        Call
                      </a>
                    </Button>
                  )}
                  {textable && (
                    <Button variant="outline" asChild>
                      <a
                        href={textHref(textable)}
                        onClick={used}
                        aria-label={`Text ${person.data.name}`}
                      >
                        <MessageSquareText size={16} aria-hidden="true" />
                        Text
                      </a>
                    </Button>
                  )}
                </div>
              )}
              <div className="con-contact-points">
                {emails.map((email) => (
                  <div className="con-point" key={email}>
                    <Link
                      href={composeHref(email)}
                      prefetch={false}
                      aria-label={`Email ${person.data.name}: ${email}${spoken(kindOf("emails", `mailto:${email}`))}`}
                      onClick={used}
                    >
                      <Mail size={18} aria-hidden="true" />
                      <PointText kind={kindOf("emails", `mailto:${email}`)}>{email}</PointText>
                    </Link>
                    <CopyButton value={email} label={email} />
                  </div>
                ))}
                {phones.map((phone) => (
                  <div className="con-point" key={phone}>
                    <a
                      href={`tel:${phone.replace(/^tel:/, "")}`}
                      aria-label={`Call ${person.data.name}: ${displayPhone(phone)}${spoken(kindOf("phones", phone))}`}
                      onClick={used}
                    >
                      <Phone size={18} aria-hidden="true" />
                      <PointText kind={kindOf("phones", phone)}>{displayPhone(phone)}</PointText>
                    </a>
                    <CopyButton value={displayPhone(phone)} label={displayPhone(phone)} />
                  </div>
                ))}
                {(person.data.websites ?? []).map((website) => (
                  <div className="con-point" key={website}>
                    <a
                      href={website}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Website of ${person.data.name}: ${shownWebsite(website)} (opens in a new tab)`}
                    >
                      <Globe size={18} aria-hidden="true" />
                      <PointText kind="website">{shownWebsite(website)}</PointText>
                    </a>
                    <CopyButton value={website} label={shownWebsite(website)} />
                  </div>
                ))}
                {birthday && (
                  <p className="con-point-static">
                    <Cake size={18} aria-hidden="true" />
                    <span>
                      <span className="con-point-text">{birthday}</span>
                      <span className="con-point-meta">Birthday</span>
                    </span>
                  </p>
                )}
                {(person.data.addresses ?? []).map((address, index) => {
                  // AUTHORED-BY Claude Opus 5.5
                  const kind =
                    address.kind === "home" ? "Home" : address.kind === "work" ? "Work" : "Address";
                  const text = displayAddress(address, homeCountry(navigator.language));
                  return (
                    // Addresses have no identity of their own; order is stable per snapshot.
                    // biome-ignore lint/suspicious/noArrayIndexKey: see above.
                    <div className="con-point" key={index}>
                      <a
                        href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(text.replaceAll("\n", ", "))}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Map ${address.kind ? `${address.kind} ` : ""}address for ${person.data.name}: ${text.replaceAll("\n", ", ")} (opens in a new tab)`}
                      >
                        <MapPin size={18} aria-hidden="true" />
                        <span>
                          <span className="con-address-text">{text}</span>
                          <span className="con-point-meta">{kind}</span>
                        </span>
                      </a>
                      <CopyButton value={text} label={text.replaceAll("\n", ", ")} />
                    </div>
                  );
                })}
                {webId && (
                  <ContactProfile webId={webId} contactName={person.data.name} onOpen={used} />
                )}
                {webId && !own && (
                  <Link
                    className="con-sharing"
                    href={`/permissions/a/${encodeRef(webId)}`}
                    prefetch={false}
                  >
                    <ShieldCheck size={18} aria-hidden="true" />
                    <span>
                      <span className="con-point-text">What you share with {person.data.name}</span>
                      <span className="con-point-meta">See it or stop sharing in Permissions</span>
                    </span>
                  </Link>
                )}
              </div>
              {person.data.note && (
                <div className="con-note">
                  <h3>Notes</h3>
                  <p>{person.data.note}</p>
                </div>
              )}
              <ContactLabels id={id} name={person.data.name} groups={state.data.groups} />
              <ContactRecent
                name={person.data.name}
                emails={emails}
                webId={own ? undefined : webId}
              />
            </>
          );
        },
      })}
    </section>
  );
}
