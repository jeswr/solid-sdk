// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { classifyError } from "@jeswr/suite-sdk/errors";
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
  Form,
  IconButton,
  Input,
  LoadingSkeleton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Textarea,
} from "@jeswr/suite-ui";
import { Link2, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { type FieldErrors, type FieldPath, useFieldArray, useForm } from "react-hook-form";
import { usePodSessionState } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import {
  type ContactFormValues,
  contactFormData,
  contactFormDefaults,
  contactFormSchemaFor,
  emptyAddress,
  emptyPoint,
  phoneToStore,
} from "../lib/form-schema";
import { duplicateContacts } from "../lib/import-export";
import type { ContactData, Snapshot } from "../lib/model";
import { isStoredPhoto } from "../lib/model/photo";
import { rootCause } from "../lib/model/transport";
import type { PhoneRegion } from "../lib/phone";
import { firstTypes, newTypes, type PointField } from "../lib/points";
import { profileAdditions } from "../lib/profile-contact";
import { useContact, useContactMutations } from "../state/contacts-context";
import { EditConflictError } from "../state/controller";
import {
  applyContactPatch,
  birthdayText,
  type ContactPatch,
  contactLabels,
  displayAddress,
  displayPhone,
  encodeContactRef,
} from "../state/data";
import { IntentRefusedError } from "../state/intents";
import { clearScanned, scanned } from "../state/scanned";
import { BirthdayField } from "./birthday-field";
import { ContactLoadError } from "./contact-load-error";
import { pointsText } from "./contact-merge";
import { ContactPhotoField } from "./contact-photo-field";
import { ownRegion, ProfileFill } from "./contact-profile";
import { NewLabelField } from "./new-label-field";
import { PointKindSelect } from "./point-kind";

// Moving focus off the field can put the bar below the finger before the click arrives.
function keepKeyboard(event: MouseEvent<HTMLButtonElement>) {
  if (event.button === 0 && document.documentElement.hasAttribute("data-phone-keyboard"))
    event.preventDefault();
}

export function ContactEditor({ contactRef }: { contactRef?: string }) {
  const state = useContact(contactRef ?? "");
  const params = useSearchParams();
  // A contact read from a code starts the form. It is kept until the form is left for good.
  const session = usePodSessionState();
  const [source] = useState(() =>
    !contactRef && session.status === "ready" ? session.session : undefined,
  );
  const [handed] = useState(() => source && scanned(source));
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // React's rehearsal of effects in development comes straight back.
    clearTimeout(leaving.current);
    return () => {
      leaving.current = setTimeout(() => {
        if (source && handed && scanned(source) === handed) clearScanned(source);
      });
    };
  }, [source, handed]);
  // Once a form is open it stays, with what was typed, whatever a later refresh brings.
  const open = useRef<{ ref: string | undefined; bookUrl: string; person?: Person }>(undefined);
  const shown = open.current?.ref === contactRef ? open.current : undefined;
  if (!shown && state.status === "loading")
    return <LoadingSkeleton preset="detail" label="Loading contact form" />;
  if (!shown && state.status === "error")
    return <ContactLoadError error={state.error} onRetry={state.retry} />;
  const person = state.contact ?? shown?.person;
  if (contactRef && !person)
    return (
      <EmptyState
        title="Contact not found"
        primaryAction={<Link href="/contacts">Back to contacts</Link>}
      />
    );
  const bookUrl = shown?.bookUrl ?? state.bookUrl;
  open.current = { ref: contactRef, bookUrl, ...(person ? { person } : {}) };
  // Other apps open the form filled in: /contacts/new?name=&email=&webid=
  const given = (name: string) => params.get(name)?.trim().slice(0, 500) ?? "";
  const email = given("email");
  const webId = given("webid");
  const prefill: ContactData | undefined = contactRef
    ? undefined
    : (handed ?? {
        name: given("name"),
        // The link doesn't say what the address is for.
        ...(email ? { emails: [email], emailTypes: {} } : {}),
        ...(webId ? { webId } : {}),
      });
  return (
    <ContactDraft
      key={person?.url ?? JSON.stringify(prefill)}
      bookUrl={bookUrl}
      person={person}
      prefill={prefill}
      unsaved={handed !== undefined}
      fill={contactRef !== undefined && params.get("fill") === "profile"}
      deleted={!!person && !state.contact && state.status === "ready"}
    />
  );
}
type Person = Snapshot<ContactData>;
/** The form's fields, each with the contact's fields it changes. */
const EDITED = {
  name: ["name"],
  organization: ["organization"],
  jobTitle: ["jobTitle"],
  emails: ["emails", "emailTypes"],
  phones: ["phones", "phoneTypes"],
  addresses: ["addresses"],
  birthday: ["birthday", "birthdayMonthDay"],
  websites: ["websites"],
  webId: ["webId"],
  note: ["note"],
  photo: ["photo"],
} as const satisfies Record<string, readonly (keyof ContactPatch)[]>;
type Edited = keyof typeof EDITED;
const FORM_FIELDS = Object.keys(EDITED) as Edited[];
/** The form's fields that hold these of the contact's. */
const formFields = (fields: readonly (keyof ContactPatch)[]) =>
  FORM_FIELDS.filter((field) => EDITED[field].some((own) => fields.includes(own)));
const FIELD_NAMES: Record<Edited, string> = {
  name: "Full name",
  organization: "Organisation",
  jobTitle: "Job title",
  websites: "Websites",
  emails: "Emails",
  phones: "Phones",
  addresses: "Addresses",
  webId: "Solid account",
  note: "Note",
  birthday: "Birthday",
  photo: "Photo",
};
/** One field's value as a line to compare. */
function fieldText(data: ContactPatch, field: Edited, bookUrl: string): string {
  if (field === "photo" && isStoredPhoto(bookUrl, data.photo)) return "a saved photo";
  const whole: ContactData = applyContactPatch({ name: "" }, data);
  if (field === "emails")
    return pointsText(whole, "emails", (v) => v.replace(/^mailto:/i, "")).join(", ");
  if (field === "phones") return pointsText(whole, "phones", displayPhone).join(", ");
  if (field === "websites") return (data.websites ?? []).join(", ");
  if (field === "birthday") return birthdayText(whole);
  if (field === "addresses")
    return (data.addresses ?? [])
      .map((address) => displayAddress(address, "").replaceAll("\n", ", "))
      .join("; ");
  return data[field] ?? "";
}
/** How to check the form: what the contact already holds is accepted as it is. */
function formRules(region: PhoneRegion | undefined, held: readonly ContactFormValues[]) {
  const points = (field: "emails" | "phones" | "websites") =>
    held.flatMap((values) => values[field].map(({ value }) => value));
  const latest = held.at(-1);
  const phone = { region, stored: points("phones") };
  const schema = contactFormSchemaFor(latest?.addresses, latest?.photo, phone, {
    emails: points("emails"),
    websites: points("websites"),
    webId: latest?.webId ?? "",
  });
  return { phone, schema };
}
function ContactDraft({
  bookUrl,
  person,
  prefill,
  unsaved,
  fill,
  deleted,
}: {
  bookUrl: string;
  person: Person | undefined;
  prefill: ContactData | undefined;
  /** It starts with details that are nowhere else yet. */
  unsaved: boolean;
  /** Opened to add what their public profile says. */
  fill: boolean;
  /** Deleted, here or elsewhere, since the form opened. */
  deleted: boolean;
}) {
  const state = useContact("");
  const mutations = useContactMutations();
  const router = useRouter();
  const id = person ? `${person.url}#this` : undefined;
  const initialLabels = useRef(
    id ? contactLabels(id, state.data.groups).map((group) => `${group.url}#this`) : [],
  ).current;
  // The labels saved so far, as this form changes them.
  const labelled = useRef(new Set(initialLabels));
  const defaults = useRef(
    contactFormDefaults(person?.data ?? prefill, initialLabels, !person),
  ).current;
  // What the contact holds, as far as the person has seen: its details when the form opened, then
  // whatever they were asked about or saved. A field that holds something else changed elsewhere.
  const base = useRef<ContactData>(person?.data ?? { name: "" });
  // Fields the contact may hold with a value other than the form's first, so they are always sent.
  const moved = useRef(new Set<Edited>());
  // A new contact that is saved: saving again changes it.
  const added = useRef(false);
  const [region] = useState(ownRegion);
  const [held, setHeld] = useState(() => (person ? [defaults] : []));
  const { phone: phoneOptions, schema } = useMemo(() => formRules(region, held), [region, held]);
  const form = useForm<ContactFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
    shouldFocusError: false,
  });
  const formElement = useRef<HTMLFormElement>(null);
  const emails = useFieldArray({ control: form.control, name: "emails" });
  const phones = useFieldArray({ control: form.control, name: "phones" });
  const websites = useFieldArray({ control: form.control, name: "websites" });
  const addresses = useFieldArray({ control: form.control, name: "addresses" });
  const addressListError = () =>
    form.formState.errors.addresses?.root?.message ?? form.formState.errors.addresses?.message;
  // AUTHORED-BY Claude Opus 5.5
  const addressList = useRef<HTMLDivElement>(null);
  const removeAddress = (index: number) => {
    const groups = addressList.current?.querySelectorAll<HTMLFieldSetElement>(":scope > fieldset");
    // Focus the next surviving address (or the previous one, else Add address) by its DOM node.
    const target =
      groups?.[index + 1]?.querySelector<HTMLElement>("select") ??
      groups?.[index - 1]?.querySelector<HTMLElement>("select") ??
      addressList.current?.parentElement?.querySelector<HTMLButtonElement>(":scope > button");
    addresses.remove(index);
    target?.focus();
  };
  const focusInvalid = (invalid: FieldErrors<ContactFormValues>) => {
    // Appended rows register last, so RHF's registration order differs from the DOM.
    const fields = formElement.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "input[name], textarea[name]",
    );
    for (const field of fields ?? []) {
      if (form.getFieldState(field.name as FieldPath<ContactFormValues>).invalid) {
        field.focus();
        return;
      }
    }
    // A list-level address error (too many) has no input of its own: focus Add address.
    if (invalid.addresses?.root?.message ?? invalid.addresses?.message)
      addressList.current?.parentElement
        ?.querySelector<HTMLButtonElement>(":scope > button")
        ?.focus();
  };
  const removePoint = (
    remove: (index: number) => void,
    index: number,
    button: HTMLButtonElement,
  ) => {
    const fieldset = button.closest("fieldset") as HTMLFieldSetElement;
    const fields = fieldset.querySelectorAll<HTMLInputElement>("input");
    // Keep the surviving DOM node: its field name changes when the rows are reindexed.
    const target =
      fields[index + 1] ??
      fields[index - 1] ??
      fieldset.querySelector<HTMLButtonElement>(":scope > button");
    remove(index);
    target?.focus();
  };
  const [wide, setWide] = useState(false);
  /** The box for a picture's address, which few people have, is there once it is asked for. */
  const [linking, setLinking] = useState(false);
  useEffect(() => {
    if (linking) formElement.current?.querySelector<HTMLElement>("#con-photo")?.focus();
  }, [linking]);
  const [discard, setDiscard] = useState(false);
  const [conflict, setConflict] = useState<{ error: EditConflictError; mine: ContactPatch }>();
  // A picture chosen here is stored only when the form is saved.
  const [picture, setPicture] = useState<Blob>();
  const latestPicture = useRef<Blob>(undefined);
  const choosePicture = (next: Blob | undefined) => {
    latestPicture.current = next;
    setPicture(next);
  };
  // Photos stored by this form. The contact keeps at most one of them.
  const uploaded = useRef(new Set<string>());
  const tidyPhotos = () => {
    for (const stored of uploaded.current)
      if (stored !== base.current.photo) void mutations.discardPhoto(stored).catch(() => {});
    uploaded.current.clear();
  };
  const latestTidy = useRef(tidyPhotos);
  latestTidy.current = tidyPhotos;
  const submitted = useRef(false);
  const submitting = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // A save still going needs its photo; it tidies up after itself.
      if (!submitting.current) latestTidy.current();
    };
  }, []);
  // The same document on every try, so saving again finishes an add that stopped part-way.
  const [url, setUrl] = useState(
    () => person?.url ?? new URL(`people/${crypto.randomUUID()}.ttl`, bookUrl).href,
  );
  // Labels named here are made when the contact is saved.
  const [newLabels, setNewLabels] = useState<readonly string[]>([]);
  const latestNew = useRef(newLabels);
  const changeNewLabels = (names: readonly string[]) => {
    latestNew.current = names;
    setNewLabels(names);
  };
  const setLabels = (labels: string[]) => form.setValue("labels", labels, { shouldDirty: true });
  const addLabel = (name: string) => {
    const same = (other: string) => other.toLocaleLowerCase() === name.toLocaleLowerCase();
    const known = state.data.groups.find((group) => same(group.data.name));
    const label = known && `${known.url}#this`;
    const chosen = form.getValues("labels");
    if (label) setLabels([...chosen.filter((item) => item !== label), label]);
    else if (!latestNew.current.some(same)) changeNewLabels([...latestNew.current, name]);
  };
  const title = person ? "Edit contact" : "New contact";
  const destination = person ? `/contacts/c/${encodeContactRef(bookUrl, person.url)}` : "/contacts";
  const dirty = unsaved || form.formState.isDirty || picture !== undefined || newLabels.length > 0;
  const errors = form.formState.errors;
  const values = form.watch();
  const validation = schema.safeParse(values);
  const errorCount =
    form.formState.submitCount && !validation.success ? validation.error.issues.length : 0;
  const account = values.webId.trim();
  const accountTaken = account
    ? state.data.people.find((other) => other.url !== url && other.data.webId === account)
    : undefined;
  const cancel = () => {
    if (dirty) setDiscard(true);
    else router.replace(destination);
  };
  useEffect(() => {
    const media = matchMedia("(min-width: 1024px)");
    const sync = () => setWide(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  useEffect(() => warnBeforeLeaving(() => dirty && !submitted.current), [dirty]);
  const save = async (values: ContactFormValues) => {
    if (submitting.current) return;
    submitting.current = true;
    let typed = JSON.stringify(form.getValues());
    const chosen = latestPicture.current;
    const data = contactFormData(chosen ? { ...values, photo: "" } : values, schema, phoneOptions);
    let contactId = `${url}#this`;
    const patch: ContactPatch = {};
    let problem = "";
    // The controller shows the change at once. The form stays until it is saved (offline: kept on
    // this device), so a save that fails loses nothing.
    try {
      if (chosen) {
        const stored = await mutations.savePhoto(chosen);
        uploaded.current.add(stored);
        const unchanged = JSON.stringify(form.getValues()) === typed;
        data.photo = stored;
        // Saving again after a failure uses the photo that is already stored.
        if (latestPicture.current === chosen) choosePicture(undefined);
        moved.current.add("photo");
        setHeld((held) => [...held, { ...(held.at(-1) ?? defaults), photo: stored }]);
        form.setValue("photo", stored, { shouldDirty: true });
        if (unchanged) typed = JSON.stringify(form.getValues());
      }
      if (person || added.current) {
        for (const field of FORM_FIELDS)
          if (form.formState.dirtyFields[field] || moved.current.has(field))
            for (const own of EDITED[field]) Object.assign(patch, { [own]: data[own] });
        Object.assign(patch, firstTypes(base.current, patch as Partial<ContactData>));
        if (Object.keys(patch).length) {
          await mutations.update(contactId, patch, base.current);
          base.current = applyContactPatch(base.current, patch);
          for (const field of formFields(Object.keys(patch) as (keyof ContactPatch)[]))
            moved.current.add(field);
        }
      } else {
        const { addresses: given, ...rest } = data;
        const created = applyContactPatch({ name: data.name }, rest);
        if (given.length) created.addresses = given;
        Object.assign(created, newTypes(created));
        contactId = await mutations.create(created, url);
        // Somewhere else only when the address book was found there meanwhile.
        setUrl(contactId.replace(/#this$/, ""));
        added.current = true;
        base.current = created;
        moved.current = new Set(FORM_FIELDS);
      }
      problem = "The contact is saved, but its labels aren't. Try again.";
      const labels = [...values.labels];
      for (const name of latestNew.current) {
        const label = await mutations.createLabel(name);
        labels.push(label);
        const unchanged = JSON.stringify(form.getValues()) === typed;
        changeNewLabels(latestNew.current.filter((item) => item !== name));
        setLabels([...form.getValues("labels"), label]);
        if (unchanged) typed = JSON.stringify(form.getValues());
      }
      for (const label of new Set([...labelled.current, ...labels])) {
        const on = labels.includes(label);
        if (labelled.current.has(label) === on) continue;
        await mutations.setLabel(contactId, label, on);
        if (on) labelled.current.add(label);
        else labelled.current.delete(label);
      }
      problem = "";
      if (latestPicture.current || JSON.stringify(form.getValues()) !== typed)
        problem = "Saved, except for what you changed since. Save again to keep that too.";
    } catch (error) {
      if (error instanceof EditConflictError) {
        if (mounted.current) setConflict({ error, mine: patch });
        return;
      }
      // A write to several documents can report which ones succeeded around the refusal.
      const cause = rootCause(error);
      if (classifyError(cause instanceof IntentRefusedError ? cause.cause : cause) === "forbidden")
        problem = problem
          ? "The contact is saved. You don't have access to change its labels."
          : "You don't have access to save these changes. Your edits are still here.";
      else problem ||= "Your changes aren't saved yet. They are still here, so you can try again.";
    } finally {
      submitting.current = false;
      if (!mounted.current) tidyPhotos();
    }
    // Closed, or being left, meanwhile.
    if (!mounted.current || submitted.current) return;
    if (problem) {
      form.setError("root", { message: problem });
      return;
    }
    submitted.current = true;
    // Going back from the contact returns to where the form was opened, not to the form.
    router.replace(`/contacts/c/${encodeContactRef(mutations.addressBookUrl, contactId)}`);
  };
  /** The person has seen the values from elsewhere: keep their own, or take those. */
  const settle = ({ error }: { error: EditConflictError }, mine: boolean) => {
    const theirs = Object.fromEntries(error.fields.map((field) => [field, error.current[field]]));
    base.current = applyContactPatch(base.current, theirs);
    setConflict(undefined);
    if (mine) {
      void form.handleSubmit(save, focusInvalid)();
      return;
    }
    const latest = contactFormDefaults(error.current, [], false);
    const fields = formFields(error.fields);
    const taken = Object.fromEntries(fields.map((field) => [field, latest[field]]));
    setHeld((held) => [...held, { ...(held.at(-1) ?? defaults), ...taken }]);
    for (const field of fields) {
      moved.current.add(field);
      form.setValue(field, latest[field], { shouldDirty: true });
    }
  };
  /** Adds what their profile says to what is filled in by now, leaving the focus where it is. */
  const addDetails = (details: ContactData) => {
    const options = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    const additions = profileAdditions(
      form.getValues(),
      details,
      phoneOptions,
      latestPicture.current !== undefined,
    );
    const { fields, rows } = additions;
    for (const field of ["name", "organization", "jobTitle", "birthday"] as const)
      if (fields[field]) form.setValue(field, fields[field], options);
    for (const { index, row } of rows.emails.blanks) form.setValue(`emails.${index}`, row, options);
    for (const { index, row } of rows.phones.blanks) form.setValue(`phones.${index}`, row, options);
    for (const { index, row } of rows.addresses.blanks)
      form.setValue(`addresses.${index}`, row, options);
    for (const { index, row } of rows.websites.blanks)
      form.setValue(`websites.${index}`, row, options);
    const stay = { shouldFocus: false };
    if (rows.emails.rest.length) emails.append([...rows.emails.rest], stay);
    if (rows.phones.rest.length) phones.append([...rows.phones.rest], stay);
    if (rows.addresses.rest.length) addresses.append([...rows.addresses.rest], stay);
    if (rows.websites.rest.length) websites.append([...rows.websites.rest], stay);
    return additions;
  };
  const addPicture = (found: Blob | string) => {
    if (latestPicture.current || form.getValues("photo").trim() || submitting.current) return false;
    if (typeof found !== "string") choosePicture(found);
    else
      form.setValue("photo", found, {
        shouldDirty: true,
        shouldValidate: form.formState.isSubmitted,
      });
    return true;
  };
  const input = (
    name:
      | "name"
      | "organization"
      | "jobTitle"
      | "webId"
      | "photo"
      | `emails.${number}.value`
      | `phones.${number}.value`
      | `websites.${number}.value`
      | `addresses.${number}.${"locality" | "region" | "postalCode" | "country"}`,
    label: string,
    type = "text",
    help?: string,
  ) => {
    const error = form.getFieldState(name, form.formState).error;
    const fieldId = `con-${name}`;
    return (
      <div className="con-field">
        <label htmlFor={fieldId}>{label}</label>
        <Input
          id={fieldId}
          type={type}
          // These are someone else's details: the browser would offer the user's own.
          autoComplete="off"
          autoFocus={name === "name" && !person}
          {...form.register(name)}
          aria-required={name === "name" && !values.organization.trim()}
          aria-invalid={!!error}
          aria-describedby={error ? `${fieldId}-error` : help ? `${fieldId}-help` : undefined}
        />
        {help && !error && (
          <p id={`${fieldId}-help`} className="con-field-help">
            {help}
          </p>
        )}
        {error && (
          <p id={`${fieldId}-error`} role="alert" className="con-field-error">
            {error.message}
          </p>
        )}
      </div>
    );
  };
  /** What a phone or email is for. */
  const kind = (field: PointField, index: number) => {
    const id = `con-${field}.${index}.kind`;
    return (
      <div className="con-field con-kind-field">
        <label htmlFor={id}>
          <span className="sr-only">
            {field === "phones" ? "Phone" : "Email"} {index + 1}{" "}
          </span>
          Label
        </label>
        <PointKindSelect
          id={id}
          field={field}
          current={values[field][index]?.kind ?? ""}
          {...form.register(`${field}.${index}.kind`)}
        />
      </div>
    );
  };
  const content = (
    <>
      <Form {...form}>
        <form
          ref={formElement}
          className="con-form"
          noValidate
          onSubmit={form.handleSubmit(save, focusInvalid)}
        >
          <div role="status" aria-live="polite" aria-atomic="true" className="con-form-summary">
            {errorCount
              ? `${errorCount} ${errorCount === 1 ? "field needs" : "fields need"} attention`
              : ""}
          </div>
          {input("name", "Full name")}
          {input("organization", "Organisation")}
          {input("jobTitle", "Job title")}
          {input(
            "webId",
            "Solid account",
            "url",
            "Their account address, starting with https://. Used to message them and share with them.",
          )}
          {accountTaken && (
            <p className="con-duplicate">
              <Link href={`/contacts/c/${encodeContactRef(bookUrl, accountTaken.url)}`}>
                {accountTaken.data.name} already has this account
              </Link>
            </p>
          )}
          <ProfileFill account={account} once={fill} onFound={addDetails} onPicture={addPicture} />
          <ContactPhotoField
            picture={picture}
            photo={values.photo}
            onPicture={choosePicture}
            onRemove={() => {
              choosePicture(undefined);
              form.setValue("photo", "", {
                shouldDirty: true,
                shouldValidate: form.formState.isSubmitted,
              });
            }}
          >
            {!picture &&
              !isStoredPhoto(bookUrl, values.photo) &&
              (linking || values.photo ? (
                input(
                  "photo",
                  "Photo address",
                  "url",
                  "A link to a picture, starting with https://.",
                )
              ) : (
                <Button type="button" variant="ghost" onClick={() => setLinking(true)}>
                  <Link2 size={16} aria-hidden="true" />
                  Use a link to a photo
                </Button>
              ))}
          </ContactPhotoField>
          <fieldset>
            <legend>Emails</legend>
            {emails.fields.map((field, index) => {
              const email = values.emails[index]?.value ?? "";
              const duplicates = duplicateContacts(
                { name: "", emails: [email] },
                state.data.people.filter((other) => other.url !== url).map((other) => other.data),
                false,
              );
              return (
                <div key={field.id}>
                  <div className="con-point-row">
                    {input(`emails.${index}.value`, `Email ${index + 1}`, "email")}
                    {kind("emails", index)}
                    <IconButton
                      label={`Remove email ${index + 1}`}
                      type="button"
                      variant="ghost"
                      onClick={(event) => removePoint(emails.remove, index, event.currentTarget)}
                    >
                      <X aria-hidden="true" size={16} />
                    </IconButton>
                  </div>
                  {duplicates.map((duplicate) => {
                    const match = state.data.people.find(
                      (other) => other.data === duplicate,
                    ) as Snapshot<ContactData>;
                    return (
                      <p className="con-duplicate" key={match.url}>
                        <Link href={`/contacts/c/${encodeContactRef(bookUrl, match.url)}`}>
                          {duplicate.name} already uses this email
                        </Link>
                      </p>
                    );
                  })}
                </div>
              );
            })}
            <Button
              type="button"
              variant="ghost"
              onClick={() => emails.append(emptyPoint(), { shouldFocus: true })}
            >
              <Plus size={16} aria-hidden="true" />
              Add email
            </Button>
          </fieldset>
          <fieldset>
            <legend>Phones</legend>
            {phones.fields.map((field, index) => {
              const typed = values.phones[index]?.value.trim() ?? "";
              const stored = phoneToStore(typed, phoneOptions);
              // A number typed without its country code says how it will be saved. A short one, such
              // as 999, has none.
              const help =
                !stored || /^(?:tel:)?\+/i.test(typed) || phoneOptions.stored.includes(stored)
                  ? undefined
                  : stored.startsWith("+")
                    ? `Will be saved as ${displayPhone(`tel:${stored}`)}`
                    : stored.length > 6
                      ? "Saved without a country code. To call it from abroad, start with + and the code."
                      : undefined;
              const toNote = () => {
                const line = `Phone: ${typed}`;
                const note = form.getValues("note").trimEnd();
                const options = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
                form.setValue("note", note ? `${note}\n${line}` : line, options);
                form.setValue(`phones.${index}.value`, "", options);
                form.setFocus(`phones.${index}.value`);
              };
              return (
                <div key={field.id}>
                  <div className="con-point-row">
                    {input(`phones.${index}.value`, `Phone ${index + 1}`, "tel", help)}
                    {kind("phones", index)}
                    <IconButton
                      label={`Remove phone ${index + 1}`}
                      type="button"
                      variant="ghost"
                      onClick={(event) => removePoint(phones.remove, index, event.currentTarget)}
                    >
                      <X aria-hidden="true" size={16} />
                    </IconButton>
                  </div>
                  {typed && !stored && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="con-to-note"
                      onClick={toNote}
                    >
                      Keep it in the note
                      <span className="sr-only">: phone {index + 1}</span>
                    </Button>
                  )}
                </div>
              );
            })}
            <Button
              type="button"
              variant="ghost"
              onClick={() => phones.append(emptyPoint(), { shouldFocus: true })}
            >
              <Plus size={16} aria-hidden="true" />
              Add phone
            </Button>
          </fieldset>
          <fieldset aria-describedby={addressListError() ? "con-addresses-error" : undefined}>
            <legend>Addresses</legend>
            {addressListError() && (
              <p id="con-addresses-error" role="alert" className="con-field-error">
                {addressListError()}
              </p>
            )}
            <div ref={addressList} className="con-address-list">
              {addresses.fields.map((field, index) => {
                const n = index + 1;
                const street = `addresses.${index}.street` as const;
                const streetError = form.getFieldState(street, form.formState).error;
                return (
                  <fieldset key={field.id} className="con-address">
                    <legend className="sr-only">Address {n}</legend>
                    <div className="con-point-row">
                      <div className="con-field">
                        <label htmlFor={`con-addresses.${index}.kind`}>Address {n} type</label>
                        <select
                          id={`con-addresses.${index}.kind`}
                          className="con-select"
                          {...form.register(`addresses.${index}.kind`)}
                        >
                          <option value="">Other</option>
                          <option value="home">Home</option>
                          <option value="work">Work</option>
                        </select>
                      </div>
                      <IconButton
                        label={`Remove address ${n}`}
                        type="button"
                        variant="ghost"
                        onClick={() => removeAddress(index)}
                      >
                        <X aria-hidden="true" size={16} />
                      </IconButton>
                    </div>
                    <div className="con-field">
                      <label htmlFor={`con-${street}`}>Street</label>
                      <Textarea
                        id={`con-${street}`}
                        rows={2}
                        autoComplete="off"
                        {...form.register(street)}
                        aria-invalid={!!streetError}
                        aria-describedby={streetError ? `con-${street}-error` : undefined}
                      />
                      {streetError && (
                        <p id={`con-${street}-error`} role="alert" className="con-field-error">
                          {streetError.message}
                        </p>
                      )}
                    </div>
                    <div className="con-address-grid">
                      {input(`addresses.${index}.locality`, "City")}
                      {input(`addresses.${index}.region`, "State or region")}
                      {input(`addresses.${index}.postalCode`, "Postal code")}
                      {input(`addresses.${index}.country`, "Country")}
                    </div>
                  </fieldset>
                );
              })}
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => addresses.append(emptyAddress(), { shouldFocus: true })}
            >
              <Plus size={16} aria-hidden="true" />
              Add address
            </Button>
          </fieldset>
          <BirthdayField
            value={values.birthday}
            error={form.getFieldState("birthday", form.formState).error?.message}
            onChange={(birthday) =>
              form.setValue("birthday", birthday, {
                shouldDirty: true,
                shouldValidate: form.formState.isSubmitted,
              })
            }
          />
          <fieldset>
            <legend>Websites</legend>
            {websites.fields.map((field, index) => (
              <div className="con-point-row" key={field.id}>
                {input(`websites.${index}.value`, `Website ${index + 1}`, "url")}
                <IconButton
                  label={`Remove website ${index + 1}`}
                  type="button"
                  variant="ghost"
                  onClick={(event) => removePoint(websites.remove, index, event.currentTarget)}
                >
                  <X aria-hidden="true" size={16} />
                </IconButton>
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              onClick={() => websites.append({ value: "" }, { shouldFocus: true })}
            >
              <Plus size={16} aria-hidden="true" />
              Add website
            </Button>
          </fieldset>
          <div className="con-field">
            <label htmlFor="con-note">Note</label>
            <Textarea id="con-note" {...form.register("note")} />
          </div>
          <fieldset>
            <legend>Labels</legend>
            {(state.data.groups.length > 0 || newLabels.length > 0) && (
              <div className="con-label-options">
                {state.data.groups.map((group) => {
                  const label = `${group.url}#this`;
                  return (
                    <label key={label} className="con-label-option">
                      <input
                        type="checkbox"
                        checked={values.labels.includes(label)}
                        onChange={(event) =>
                          setLabels(
                            event.target.checked
                              ? [...values.labels, label]
                              : values.labels.filter((item) => item !== label),
                          )
                        }
                      />
                      {group.data.name}
                    </label>
                  );
                })}
                {newLabels.map((name) => (
                  <label key={name} className="con-label-option">
                    <input
                      type="checkbox"
                      checked
                      onChange={() => changeNewLabels(newLabels.filter((item) => item !== name))}
                    />
                    {name}
                  </label>
                ))}
              </div>
            )}
            <NewLabelField onAdd={addLabel} />
          </fieldset>
          <div className="con-form-actions" data-form-actions>
            {deleted ? (
              <p role="alert">
                This contact was deleted, so your changes can't be saved. Copy anything you want to
                keep before you leave.
              </p>
            ) : (
              errors.root && <p role="alert">{errors.root.message}</p>
            )}
            <Button
              type="submit"
              onMouseDown={keepKeyboard}
              aria-disabled={form.formState.isSubmitting}
            >
              {form.formState.isSubmitting ? "Saving…" : "Save contact"}
            </Button>
            <Button variant="outline" type="button" onMouseDown={keepKeyboard} onClick={cancel}>
              Cancel
            </Button>
          </div>
        </form>
      </Form>
      <AlertDialog
        open={conflict !== undefined}
        onOpenChange={(open) => {
          if (!open) setConflict(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>This contact was changed elsewhere</AlertDialogTitle>
          <AlertDialogDescription>
            Someone, or another device, changed what you were editing. Choose which to keep.
          </AlertDialogDescription>
          <dl>
            {formFields(conflict?.error.fields ?? []).map((field) => (
              <div key={field} className="con-field">
                <dt>{FIELD_NAMES[field]}</dt>
                <dd>
                  Yours: {(conflict && fieldText(conflict.mine, field, bookUrl)) || "(empty)"}
                </dd>
                <dd>
                  Changed elsewhere:{" "}
                  {(conflict && fieldText(conflict.error.current, field, bookUrl)) || "(empty)"}
                </dd>
              </div>
            ))}
          </dl>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <Button variant="outline" onClick={() => conflict && settle(conflict, false)}>
              Use the other version
            </Button>
            <AlertDialogAction onClick={() => conflict && settle(conflict, true)}>
              Save mine
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>Your unsaved changes will be lost.</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                submitted.current = true;
                router.replace(destination);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
  return wide ? (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <SheetContent
        side="right"
        className="con-form-sheet"
        showCloseButton={false}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          cancel();
        }}
      >
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription className="sr-only">
          Keep contact details in your address book.
        </SheetDescription>
        {content}
      </SheetContent>
    </Sheet>
  ) : (
    <section className="con-form-page" aria-label={title}>
      <h1>{title}</h1>
      {content}
    </section>
  );
}
