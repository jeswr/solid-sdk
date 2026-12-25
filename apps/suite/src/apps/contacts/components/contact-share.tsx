// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "@jeswr/suite-ui";
import { Download, Share2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { qrPath } from "@/apps/forms/lib/qr";
import { readProfile } from "@/lib/profile/display-name";
import { usePodSessionState } from "@/lib/session/pod-session";
import type { ContactData, Snapshot } from "../lib/model";
import { kindName } from "../lib/points";
import { profileContact } from "../lib/profile-contact";
import { codeText, type ShareOption, sharedContact, shareOptions } from "../lib/share-card";
import { birthdayText, displayAddress, displayPhone, homeCountry } from "../state/data";
import { canShareContact, saveContact, shareContact } from "./contact-export";
import "./contact-share.css";

const site = (address: string) => address.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/** What an option holds, and what it is. */
function described(option: ShareOption, data: ContactData): [value: string, kind: string] {
  switch (option.field) {
    case "phones":
      return [displayPhone(option.value), kindName(option.kind) || "Phone"];
    case "emails":
      return [
        option.value.replace(/^mailto:/i, ""),
        option.kind ? `${kindName(option.kind)} email` : "Email",
      ];
    case "websites":
      return [site(option.value), "Website"];
    case "webId":
      return [site(option.value), "Solid account"];
    case "organization":
      return [
        [option.jobTitle, option.organization].filter(Boolean).join(", "),
        option.organization ? "Organisation" : "Job title",
      ];
    case "birthday":
      return [birthdayText(data), "Birthday"];
    case "addresses":
      return [
        displayAddress(option.address, homeCountry(navigator.language)),
        option.address.kind ? `${kindName(option.address.kind)} address` : "Address",
      ];
  }
}

function Code({ contact, label }: { contact: ContactData; label: string }) {
  const code = useMemo(() => {
    const result = codeText(contact);
    return "text" in result ? qrPath(result.text) : result;
  }, [contact]);
  const problem = "problem" in code ? code.problem : undefined;
  return (
    <div className="con-share-code">
      {"path" in code && (
        <>
          {/* Always dark on white: many readers can't read a code the other way round. */}
          <svg
            role="img"
            aria-label={label}
            viewBox={`0 0 ${code.size} ${code.size}`}
            shapeRendering="crispEdges"
          >
            <rect width={code.size} height={code.size} fill="white" />
            <path d={code.path} fill="black" />
          </svg>
          <p>Point a phone's camera at it to add the contact.</p>
        </>
      )}
      {/* Always here, so that a screen reader hears it change. */}
      <div role="status">{problem && <p className="con-share-problem">{problem}</p>}</div>
    </div>
  );
}

function ShareBody({ data, codeLabel }: { data: ContactData; codeLabel: string }) {
  const options = useMemo(() => shareOptions(data), [data]);
  /** What the person ticked or unticked. The rest is as usual. */
  const [changed, setChanged] = useState<Readonly<Record<string, boolean>>>({});
  const contact = useMemo(
    () =>
      sharedContact(
        data,
        new Set(options.filter(({ key, usual }) => changed[key] ?? usual).map(({ key }) => key)),
      ),
    [data, options, changed],
  );
  const canShare = canShareContact(contact);
  return (
    <>
      <div className="con-share-body">
        <Code contact={contact} label={codeLabel} />
        <fieldset className="con-share-choices">
          <legend>What to share</legend>
          <p>
            {options.length
              ? `The name ${data.name} always goes along.`
              : `Only the name ${data.name} is known.`}
          </p>
          {options.map((option) => {
            const [value, kind] = described(option, data);
            return (
              <label key={option.key}>
                <input
                  type="checkbox"
                  checked={changed[option.key] ?? option.usual}
                  onChange={({ target: { checked } }) =>
                    setChanged((before) => ({ ...before, [option.key]: checked }))
                  }
                />
                <span>
                  <span className="con-share-value">{value}</span>{" "}
                  <span className="con-share-kind">{kind}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
      </div>
      <div className="con-share-actions">
        {canShare && (
          <Button onClick={() => void shareContact(contact)}>
            <Share2 size={16} aria-hidden="true" />
            Share
          </Button>
        )}
        <Button
          variant={canShare ? "outline" : "default"}
          onClick={() => void saveContact(contact)}
        >
          <Download size={16} aria-hidden="true" />
          Save file
        </Button>
      </div>
    </>
  );
}

function ShareDialog({
  title,
  description,
  children,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose(): void;
  onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="con-share"
        // Focus on the first checkbox would scroll the code away on a phone.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Hands over a contact, or some of it. Mount it to open it, so each use starts afresh. */
export function ContactShare({
  data: initial,
  onClose,
  onCloseAutoFocus,
}: {
  data: ContactData;
  onClose(): void;
  onCloseAutoFocus?(event: Event): void;
}) {
  // An address book refresh must never put an unreviewed number or address in a live code.
  const [data] = useState(initial);
  return (
    <ShareDialog
      title={`Share ${data.name}`}
      description="Your notes, labels and photo stay with you."
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <ShareBody data={data} codeLabel={`QR code with the details of ${data.name}`} />
    </ShareDialog>
  );
}

/**
 * Hands over the person's own details: from their own card in the address book, else from their
 * profile. Mount it to open it.
 */
export function ShareMine({
  people,
  loading,
  onClose,
}: {
  people: readonly Snapshot<ContactData>[];
  /** The address book is still being read. */
  loading: boolean;
  onClose(): void;
}) {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  const own = session && people.find(({ data }) => safeHttpIri(data.webId) === session.webId)?.data;
  // Keep the same details and their source until the dialog is closed, as for ContactShare.
  const [card, setCard] = useState<{
    data: ContactData;
    source: "contact" | "profile" | "forbidden";
  }>();
  useEffect(() => {
    if (!session || card) return;
    if (own) {
      setCard({ data: own, source: "contact" });
      return;
    }
    if (loading) return;
    let current = true;
    const least = { name: session.displayName, webId: session.webId };
    readProfile(session, session.webId)
      .then(({ dataset }) => {
        const found = profileContact(session.webId, dataset);
        return { ...found, name: found.name || least.name, webId: least.webId };
      })
      // The name and account are known without it.
      .then(
        (data) => {
          if (current) setCard({ data, source: "profile" });
        },
        (error) => {
          if (current)
            setCard({
              data: least,
              source: classifyError(error) === "forbidden" ? "forbidden" : "profile",
            });
        },
      );
    return () => {
      current = false;
    };
  }, [session, card, own, loading]);
  const data = card?.data;
  const more = data && shareOptions(data).some(({ field }) => field !== "webId");
  return (
    <ShareDialog
      title="My QR code"
      description={
        card?.source === "contact"
          ? "Your details, from your own card in Contacts."
          : !data
            ? "Your details, for someone to add to their contacts."
            : more
              ? "Your details, from your Solid profile."
              : "Your name and Solid account. To share a phone number or email too, add yourself as a contact with your Solid account."
      }
      onClose={onClose}
    >
      {card?.source === "forbidden" && (
        <p role="status">You don't have access to your profile details.</p>
      )}
      {data ? (
        <ShareBody data={data} codeLabel="QR code with your details" />
      ) : (
        <p role="status">Reading your details…</p>
      )}
    </ShareDialog>
  );
}
