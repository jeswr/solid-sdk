// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Badge, Button, ErrorState, LoadingSkeleton, renderAsync } from "@jeswr/suite-ui";
import { Merge } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useAddressBook, useDuplicates } from "../state/contacts-context";
import { MergeFailure } from "../state/controller";
import { displayPhone, encodeContactRef, projectContact } from "../state/data";
import {
  type DuplicateGroup,
  type DuplicateReason,
  lessCertain,
  type MergeSelection,
  mergeFailureMessage,
} from "../state/merge";
import { contactId, joinNames, MergeReview, type Person, Summary, useMerge } from "./contact-merge";
import { ContactAvatar } from "./contacts-list";

function reasonText(reasons: readonly DuplicateReason[]): string {
  const text = reasons.map((reason) =>
    reason.kind === "email"
      ? `email ${reason.value}`
      : reason.kind === "phone"
        ? `phone ${displayPhone(reason.value)}`
        : reason.kind === "webId"
          ? `Solid account ${reason.value}`
          : "name. They may be different people.",
  );
  return `Same ${joinNames(text)}`;
}

function GroupCard({
  group,
  people,
  reviewing,
  headingRef,
  onReview,
  onCancel,
  onDismiss,
  onMerge,
}: {
  group: DuplicateGroup;
  people: readonly Person[];
  reviewing: boolean;
  headingRef(element: HTMLHeadingElement | null): void;
  onReview(): void;
  onCancel(): void;
  onDismiss(): void;
  onMerge(primary: Person, others: readonly Person[], selection: MergeSelection): void;
}) {
  const uid = useId();
  const { book } = useAddressBook();
  const title = joinNames(people.map((person) => person.data.name));
  return (
    <section className="con-dup-group" aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`} ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <p className="con-dup-reason">
        {lessCertain(group) && <Badge variant="secondary">Less certain</Badge>}{" "}
        {reasonText(group.reasons)}
      </p>
      <ul className="con-dup-people">
        {people.map((person) => (
          <li key={person.url} className="con-person">
            <ContactAvatar contact={projectContact(person)} />
            <span className="con-person-text">
              {book ? (
                <Link
                  className="con-name"
                  href={`/contacts/c/${encodeContactRef(book.url, contactId(person))}`}
                >
                  {person.data.name}
                </Link>
              ) : (
                <span className="con-name">{person.data.name}</span>
              )}
              <Summary person={person} />
            </span>
          </li>
        ))}
      </ul>
      {reviewing ? (
        <MergeReview people={people} onCancel={onCancel} onMerge={onMerge} />
      ) : (
        <div className="con-form-actions">
          <Button onClick={onReview} aria-describedby={`${uid}-title`}>
            <Merge size={16} aria-hidden="true" />
            Merge
          </Button>
          <Button variant="outline" onClick={onDismiss} aria-describedby={`${uid}-title`}>
            Not duplicates
          </Button>
        </div>
      )}
    </section>
  );
}

export function ContactDuplicates() {
  const state = useAddressBook();
  const { groups, dismiss } = useDuplicates();
  const merge = useMerge();
  const [reviewing, setReviewing] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  const empty = useRef<HTMLHeadingElement>(null);
  // After a merge or dismissal removes a group, focus the group now in its place (or the
  // previous one, or the empty state) once the list has re-rendered.
  const pendingFocus = useRef<number | null>(null);
  // A failed merge's group reappears once the controller reconciles; focus it again.
  const [restore, setRestore] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: Headings register on commit, so retry whenever the groups re-render.
  useEffect(() => {
    if (restore === undefined) return;
    const heading = headings.current.get(restore);
    if (heading) heading.focus();
    if (heading || state.status === "ready") setRestore(undefined);
  }, [groups, restore, state.status]);
  useEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    pendingFocus.current = null;
    const next = groups[Math.min(index, groups.length - 1)];
    (next ? headings.current.get(next.id) : empty.current)?.focus();
  }, [groups]);
  const byId = useMemo(
    () => new Map(state.data.people.map((person) => [contactId(person), person])),
    [state.data.people],
  );
  const count = groups.length;
  return (
    <section className="con-duplicates" aria-labelledby="con-dup-heading">
      <div className="con-list-heading">
        <h1 id="con-dup-heading">Merge duplicates</h1>
        {state.status === "ready" && state.book && (
          <span className="con-dup-count">{count === 1 ? "1 group" : `${count} groups`}</span>
        )}
      </div>
      <p className="con-dup-intro">
        These contacts share an email address, phone number, Solid account or name. Merge each group
        into one contact, or keep them separate.
      </p>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {renderAsync({
        loading: state.status === "loading" && (
          <LoadingSkeleton preset="table" label="Loading contacts" />
        ),
        error: state.status === "error" && (
          <ErrorState error="unreachable" actions={{ retry: state.retry }} />
        ),
        empty: (!state.book || !count) && (
          <div className="con-dup-empty">
            <h2 ref={empty} tabIndex={-1}>
              No duplicates
            </h2>
            <p>
              {state.book
                ? "Every contact has its own name, email addresses, phone numbers and account."
                : "Create your address book to start adding contacts."}
            </p>
            <Button variant="outline" asChild>
              <Link href="/contacts">All contacts</Link>
            </Button>
          </div>
        ),
        children: () => (
          <ol className="con-dup-groups">
            {groups.map((group, index) => {
              const people = group.contactIds.map((id) => byId.get(id) as Person);
              const title = joinNames(people.map((person) => person.data.name));
              return (
                <li key={group.id}>
                  <GroupCard
                    group={group}
                    people={people}
                    reviewing={reviewing === group.id}
                    headingRef={(element) => {
                      if (element) headings.current.set(group.id, element);
                      else headings.current.delete(group.id);
                    }}
                    onReview={() => setReviewing(group.id)}
                    onCancel={() => {
                      setReviewing(undefined);
                      requestAnimationFrame(() => headings.current.get(group.id)?.focus());
                    }}
                    onDismiss={() => {
                      pendingFocus.current = index;
                      dismiss(group.contactIds);
                      setAnnouncement(`${title} are kept as separate contacts.`);
                    }}
                    onMerge={(primary, others, selection) => {
                      pendingFocus.current = index;
                      setReviewing(undefined);
                      setAnnouncement("");
                      // The success toast is the single announcement once the write settles.
                      void merge(primary, others, selection).catch((error: unknown) => {
                        setAnnouncement(
                          mergeFailureMessage(
                            error instanceof MergeFailure ? error.outcome : "unknown",
                            title,
                          ),
                        );
                        setRestore(group.id);
                      });
                    }}
                  />
                </li>
              );
            })}
          </ol>
        ),
      })}
    </section>
  );
}
