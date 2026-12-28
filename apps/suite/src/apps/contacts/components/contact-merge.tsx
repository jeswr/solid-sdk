// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  RadioGroup,
  RadioGroupItem,
} from "@jeswr/suite-ui";
import { Merge } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { sessionToast } from "@/lib/session/session-toast";
import type { ContactData, Snapshot } from "../lib/model";
import { TRASH_RETENTION_DAYS } from "../lib/model/trash";
import { type PointField, pointKind, pointTypes } from "../lib/points";
import { useContactMutations, useGroups, useStarred } from "../state/contacts-context";
import {
  birthdayText,
  contactLabels,
  displayAddress,
  displayPhone,
  homeCountry,
} from "../state/data";
import {
  defaultSelection,
  MERGE_FIELDS,
  type MergeField,
  type MergeSelection,
  mergeChoices,
  mergeContactData,
  mergedDocument,
  mergeLosses,
} from "../state/merge";
import { useHoldsPhoto } from "../state/use-photo";
import { useUsage } from "../state/use-usage";

export type Person = Snapshot<ContactData>;
export const contactId = (person: Person) => `${person.url}#this`;
const FIELD_LABELS: Record<MergeField, string> = {
  name: "Name",
  organization: "Organisation",
  jobTitle: "Job title",
  note: "Note",
  webId: "Solid account",
};

export function joinNames(names: readonly string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function bare(value: string) {
  return value.replace(/^(mailto|tel):/, "");
}

/** "+44 7700 900123 (work)" for each phone or email. */
export function pointsText(data: ContactData, field: PointField, show: (value: string) => string) {
  return (data[field] ?? []).map((value) => {
    const kind = pointKind(pointTypes(data, field, value));
    return `${show(value)}${kind && ` (${kind})`}`;
  });
}

export function Summary({ person }: { person: Person }) {
  const details = [
    person.data.organization,
    ...(person.data.emails ?? []).map(bare),
    ...(person.data.phones ?? []).map(displayPhone),
  ].filter(Boolean);
  return details.length ? <span className="con-dup-meta">{details.join(" · ")}</span> : null;
}

/** Merges reviewed contacts, and offers the undo. Rejects with a `MergeFailure`. */
export function useMerge() {
  const mutations = useContactMutations();
  const starred = useStarred();
  const usage = useUsage();
  const pod = usePodSessionState();
  const notify = sessionToast(pod.status === "ready" ? pod.session : undefined);
  return async (primary: Person, others: readonly Person[], selection: MergeSelection) => {
    const ids = others.map(contactId);
    const token = await mutations.merge(contactId(primary), ids, selection);
    const undoStar = starred.merge(contactId(primary), ids);
    const undoUsage = usage.merge(contactId(primary), ids);
    notify(`Merged ${others.length + 1} contacts into ${selection.name ?? primary.data.name}`, {
      // Longer than other undos: checking a merge means opening the contact.
      duration: 20_000,
      ...(token
        ? {
            action: {
              label: "Undo",
              onClick: () =>
                void mutations
                  .undoMerge(token)
                  .then(() => {
                    undoStar();
                    undoUsage();
                  })
                  .catch(() => {}),
            },
          }
        : {}),
    });
  };
}

/** What a merge of these contacts would keep, the choices it needs, and a last question. */
export function MergeReview({
  people,
  onCancel,
  onMerge,
}: {
  people: readonly Person[];
  onCancel(): void;
  onMerge(primary: Person, others: readonly Person[], selection: MergeSelection): void;
}) {
  const uid = useId();
  const groups = useGroups();
  const heading = useRef<HTMLHeadingElement>(null);
  const choices = useMemo(() => mergeChoices(people), [people]);
  const [primaryId, setPrimaryId] = useState(() => contactId(people[0] as Person));
  const [chosen, setSelection] = useState(() => defaultSelection(choices, primaryId));
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const primary = people.find((person) => contactId(person) === primaryId) ?? (people[0] as Person);
  // A background refresh can change the offered values; never submit one that is not shown.
  const selection = defaultSelection(choices, contactId(primary));
  for (const field of MERGE_FIELDS) {
    const value = chosen[field];
    if (value !== undefined && choices[field].some((option) => option.value === value))
      selection[field] = value;
  }
  const others = people.filter((person) => person !== primary);
  const merged = mergeContactData(
    primary.data,
    others.map((person) => person.data),
    selection,
  );
  const holdsPhoto = useHoldsPhoto(merged.photo);
  const labels = [
    ...new Set(
      people.flatMap((person) => contactLabels(contactId(person), groups).map((g) => g.data.name)),
    ),
  ];
  // Everything the contact will hold, including the choices above. Absent details are left out.
  const result: { term: string; values: readonly string[] }[] = [
    { term: "Name", values: [merged.name] },
    { term: FIELD_LABELS.organization, values: merged.organization ? [merged.organization] : [] },
    { term: FIELD_LABELS.jobTitle, values: merged.jobTitle ? [merged.jobTitle] : [] },
    { term: "Emails", values: pointsText(merged, "emails", bare) },
    { term: "Phones", values: pointsText(merged, "phones", displayPhone) },
    {
      term: "Addresses",
      values: (merged.addresses ?? []).map((address) =>
        displayAddress(address, homeCountry(navigator.language)).replaceAll("\n", ", "),
      ),
    },
    { term: "Birthday", values: [birthdayText(merged)].filter(Boolean) },
    { term: "Websites", values: merged.websites ?? [] },
    { term: FIELD_LABELS.webId, values: merged.webId ? [merged.webId] : [] },
    { term: "Photo", values: merged.photo ? [holdsPhoto ? "A saved photo" : merged.photo] : [] },
    { term: "Note", values: merged.note ? [merged.note] : [] },
    { term: "Labels", values: labels },
  ].filter(({ values }) => values.length > 0);
  // Like migration's lossless check: list what deleting the other documents would discard.
  let losses: { id: string; name: string; items: string[] }[] | undefined;
  try {
    const document = mergedDocument(primary, merged);
    losses = others
      .map((person) => ({
        id: contactId(person),
        name: person.data.name,
        items: mergeLosses(document, contactId(primary), person),
      }))
      .filter((loss) => loss.items.length);
  } catch {
    losses = undefined;
  }
  const choose = (field: MergeField) => {
    const options = choices[field];
    const labelId = `${uid}-${field}`;
    const selected = options.findIndex((option) => option.value === selection[field]);
    return (
      <div className="con-dup-choice" key={field}>
        <span id={labelId} className="con-dup-legend">
          {FIELD_LABELS[field]}
        </span>
        <RadioGroup
          aria-labelledby={labelId}
          value={String(Math.max(selected, 0))}
          onValueChange={(value) =>
            setSelection((current) => ({
              ...current,
              [field]: (options[Number(value)] as (typeof options)[number]).value,
            }))
          }
        >
          {options.map((option, index) => (
            <label className="con-dup-option" key={option.value} htmlFor={`${labelId}-${index}`}>
              <RadioGroupItem id={`${labelId}-${index}`} value={String(index)} />
              <span className="con-dup-value">
                {option.joined && (
                  <strong>{options.length === 3 ? "Keep both" : "Keep all"}</strong>
                )}
                {option.value}
              </span>
            </label>
          ))}
        </RadioGroup>
      </div>
    );
  };
  const otherNames = joinNames(others.map((person) => person.data.name));
  const name = merged.name;
  return (
    <form
      className="con-dup-review"
      aria-labelledby={`${uid}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        setConfirm(true);
      }}
    >
      <h3 id={`${uid}-title`} ref={heading} tabIndex={-1}>
        Choose what to keep
      </h3>
      <div className="con-dup-choice">
        <span id={`${uid}-primary`} className="con-dup-legend">
          Keep contact
        </span>
        <RadioGroup
          aria-labelledby={`${uid}-primary`}
          aria-describedby={`${uid}-primary-help`}
          value={primaryId}
          onValueChange={(value) => {
            setPrimaryId(value);
            setSelection(defaultSelection(choices, value));
          }}
        >
          {people.map((person, index) => (
            <label className="con-dup-option" key={person.url} htmlFor={`${uid}-p-${index}`}>
              <RadioGroupItem id={`${uid}-p-${index}`} value={contactId(person)} />
              <span className="con-person-text">
                <span dir="auto">{person.data.name}</span>
                <Summary person={person} />
              </span>
            </label>
          ))}
        </RadioGroup>
        <p id={`${uid}-primary-help`} className="con-field-help">
          The other contacts move to Trash after their details are added to this one.
        </p>
      </div>
      {MERGE_FIELDS.filter((field) => choices[field].length > 1).map(choose)}
      <section className="con-dup-result" aria-labelledby={`${uid}-result`}>
        <h4 id={`${uid}-result`}>The merged contact</h4>
        <dl className="con-dup-summary">
          {result.map(({ term, values }) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>
                {values.length === 1 ? (
                  <span dir="auto" className="con-dup-value">
                    {values[0]}
                  </span>
                ) : (
                  <ul>
                    {values.map((value) => (
                      <li dir="auto" key={value}>
                        {value}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {losses === undefined ? (
        <div className="con-dup-warning" role="alert">
          <p className="con-dup-warning-title">These contacts can't be merged here</p>
          <p>
            Some of their details aren't valid in the kept contact. Edit the contacts first, or keep
            them separate.
          </p>
        </div>
      ) : losses.length ? (
        <div className="con-dup-warning" role="note" aria-labelledby={`${uid}-loss`}>
          <p id={`${uid}-loss`} className="con-dup-warning-title">
            Some details won't be added
          </p>
          <p>
            These details can't be carried into {name}. They stay with the other
            {others.length === 1 ? " contact" : " contacts"} in Trash for {TRASH_RETENTION_DAYS}{" "}
            days, then they are deleted for ever:
          </p>
          <ul>
            {losses.map((loss) => (
              <li key={loss.id}>
                {loss.name}: {loss.items.join(", ")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="con-form-actions">
        <Button type="submit" disabled={losses === undefined}>
          <Merge size={16} aria-hidden="true" />
          Merge contacts
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogTitle>
            Merge {people.length} contacts into {name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {`Keeps ${primary.data.name}${name === primary.data.name ? "" : ` (renamed to ${name})`} and moves ${otherNames} to Trash, after adding their details to it.${losses?.length ? " The details listed in the review are not added." : ""} You can undo this straight after, or restore from Trash for ${TRASH_RETENTION_DAYS} days.`}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep reviewing</AlertDialogCancel>
            <AlertDialogAction onClick={() => onMerge(primary, others, selection)}>
              Merge
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
