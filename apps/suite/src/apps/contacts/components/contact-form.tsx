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
import { keepKeyboard } from "@/shell/phone/keyboard";
import {
  type ContactFormValues,
  contactFormData,
  contactFormDefaults,
  contactFormSchemaFor,
  emptyAddress,
  emptyPoint,
  phoneToStore,
} from "../lib/form-schema";
import { contactLookup } from "../lib/import-export";
import type { ContactData, Snapshot } from "../lib/model";
import { isStoredPhoto } from "../lib/model/photo";
import { rootCause } from "../lib/model/transport";
import type { PhoneRegion } from "../lib/phone";
import { explicitPointTypes, firstTypes, newTypes, type PointField } from "../lib/points";
import { profileAdditions } from "../lib/profile-contact";
import { useContact, useContactMutations } from "../state/contacts-context";
import { EditConflictError } from "../state/controller";
import {
  applyContactPatch,
  type ContactPatch,
  contactLabels,
  displayPhone,
  encodeContactRef,
  isStarredName,
} from "../state/data";
import { IntentRefusedError } from "../state/intents";
import {
  contactEdits,
  EDITED,
  type EditChoice,
  FORM_FIELDS,
  formFields,
  takeOther,
} from "../state/outbox";
import { clearScanned, scanned } from "../state/scanned";
import { BirthdayField } from "./birthday-field";
import { ContactConflict } from "./contact-conflict";
import { ContactLoadError } from "./contact-load-error";
import { ContactPhotoField } from "./contact-photo-field";
import { ownRegion, useProfileFill } from "./contact-profile";
import { NewLabelField } from "./new-label-field";
import { PointKindSelect } from "./point-kind";

export function ContactEditor({ contactRef }: { contactRef?: string }) {
  const state = useContact(contactRef ?? "");
  const params = useSearchParams();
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
  const name = given("name");
  const scanId = contactRef || name || email || webId ? null : params.get("scan");
  const prefill: ContactData | undefined = contactRef
    ? undefined
    : {
        name,
        // The link doesn't say what the address is for.
        ...(email ? { emails: [email], emailTypes: {} } : {}),
        ...(webId ? { webId } : {}),
      };
  return (
    <ContactDraft
      key={person?.url ?? JSON.stringify([prefill, scanId])}
      bookUrl={bookUrl}
      person={person}
      prefill={prefill}
      scanId={scanId}
      fill={
        person && params.get("fill") === "profile"
          ? { url: person.url, previewId: params.get("preview") }
          : undefined
      }
      deleted={!!person && !state.contact && state.status === "ready"}
    />
  );
}
type Person = Snapshot<ContactData>;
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
  scanId,
  fill,
  deleted,
}: {
  bookUrl: string;
  person: Person | undefined;
  prefill: ContactData | undefined;
  scanId: string | null;
  /** Opened to add what their public profile says. */
  fill: { url: string; previewId: string | null } | undefined;
  /** Deleted, here or elsewhere, since the form opened. */
  deleted: boolean;
}) {
  const state = useContact("");
  const mutations = useContactMutations();
  const router = useRouter();
  const session = usePodSessionState();
  const source = session.status === "ready" ? session.session : undefined;
  const [handed] = useState(() => (source && scanId ? scanned(source, scanId) : undefined));
  // Read during initialisation, consume only after React commits this draft.
  useEffect(() => {
    if (source && scanId && handed) clearScanned(source, scanId);
  }, [source, scanId, handed]);
  const id = person ? `${person.url}#this` : undefined;
  const [initialLabels] = useState(() => {
    const known = id
      ? contactLabels(id, state.data.groups).map((group) => `${group.url}#this`)
      : [];
    const fresh: string[] = [];
    const names = new Set<string>();
    for (const name of handed?.labels ?? []) {
      const key = name.toLocaleLowerCase();
      if (names.has(key) || isStarredName(name)) continue;
      names.add(key);
      const label = state.data.groups.find((group) => group.data.name.toLocaleLowerCase() === key);
      if (label) known.push(`${label.url}#this`);
      else fresh.push(name);
    }
    return { known, fresh };
  });
  // The labels saved so far, as this form changes them.
  const labelled = useRef(new Set(id ? initialLabels.known : []));
  const defaults = useRef(
    contactFormDefaults(person?.data ?? handed?.data ?? prefill, initialLabels.known, !person),
  ).current;
  // What the contact holds, as far as the person has seen: its details when the form opened, then
  // whatever they were asked about or saved. A field that holds something else changed elsewhere.
  const base = useRef<ContactData>(person?.data ?? { name: "" });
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
  const [discard, setDiscard] = useState<string>();
  const [conflict, setConflict] = useState<{ error: EditConflictError; mine: ContactPatch }>();
  // A picture chosen here is stored only when the form is saved.
  const [picture, setPicture] = useState(handed?.picture);
  const latestPicture = useRef(handed?.picture);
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
  // Once the person chooses a copy, all retries address that copy, even if the old card returns.
  const [copying, setCopying] = useState(false);
  const missing = deleted && !copying;
  const [savedDraft, setSavedDraft] = useState<string>();
  // Labels named here are made when the contact is saved.
  const [newLabels, setNewLabels] = useState<readonly string[]>(initialLabels.fresh);
  const [creatingLabel, setCreatingLabel] = useState<string>();
  const latestNew = useRef(newLabels);
  const changeNewLabels = (names: readonly string[]) => {
    latestNew.current = names;
    setNewLabels(names);
  };
  const setLabels = (labels: string[]) => form.setValue("labels", labels, { shouldDirty: true });
  const [labelText, setLabelText] = useState("");
  const [labelError, setLabelError] = useState("");
  const pendingLabel = useRef("");
  const typeLabel = (text: string) => {
    pendingLabel.current = text.trim();
    setLabelText(text);
    setLabelError("");
  };
  /** Leaving the label field adds its label, which moves these buttons away from under a press. */
  const holdLabelField = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.button === 0 && pendingLabel.current) event.preventDefault();
    else keepKeyboard(event);
  };
  const addLabel = () => {
    const name = pendingLabel.current;
    if (!name) return true;
    if (isStarredName(name)) {
      setLabelError("Use the star on their card for this.");
      return false;
    }
    const same = (other: string) => other.toLocaleLowerCase() === name.toLocaleLowerCase();
    const known = state.data.groups.find((group) => same(group.data.name));
    const label = known && `${known.url}#this`;
    const chosen = form.getValues("labels");
    if (label) setLabels([...chosen.filter((item) => item !== label), label]);
    else if (!latestNew.current.some(same)) changeNewLabels([...latestNew.current, name]);
    typeLabel("");
    return true;
  };
  const title = person && !copying ? "Edit contact" : "New contact";
  const destination =
    person && !deleted ? `/contacts/c/${encodeContactRef(bookUrl, person.url)}` : "/contacts";
  const values = form.watch();
  const dirty =
    handed !== undefined ||
    form.formState.isDirty ||
    form.formState.isSubmitting ||
    (savedDraft !== undefined && JSON.stringify(values) !== savedDraft) ||
    copying ||
    picture !== undefined ||
    newLabels.length > 0 ||
    !!labelText.trim();
  const errors = form.formState.errors;
  const validation = schema.safeParse(values);
  const errorCount =
    form.formState.submitCount && !validation.success ? validation.error.issues.length : 0;
  const account = values.webId.trim();
  const matches = useMemo(
    () => contactLookup(state.data.people, url, region),
    [state.data.people, url, region],
  );
  const alreadySaved = (field: PointField | "webId", value: string, message: string) =>
    matches(field, value).map((match) => {
      const href = `/contacts/c/${encodeContactRef(bookUrl, match.url)}`;
      return (
        <p className="con-duplicate" key={match.url}>
          <Link
            href={href}
            onClick={(event) => {
              if (
                !dirty ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey
              )
                return;
              event.preventDefault();
              setDiscard(href);
            }}
          >
            {match.data.name} {message}
          </Link>
        </p>
      );
    });
  const cancel = () => {
    if (dirty) setDiscard(destination);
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
  const save = async (values: ContactFormValues, asCopy = false) => {
    if (submitting.current || (missing && !asCopy)) return;
    // Keeping the keyboard open means the label field might never have blurred.
    if (!addLabel()) {
      formElement.current?.querySelector<HTMLInputElement>("#con-new-label")?.focus();
      return;
    }
    const labels = [...form.getValues("labels")];
    const creatingLabels = latestNew.current;
    submitting.current = true;
    const raw = form.getValues();
    let typed = JSON.stringify(raw);
    const chosen = latestPicture.current;
    // Compare what was on screen before trimming or formatting. Leave another device's
    // values exactly as accepted, even if they differ from the form's original defaults.
    const shown = contactFormDefaults(base.current, [], false);
    const changed = FORM_FIELDS.filter(
      (field) =>
        (field === "photo" && chosen) ||
        JSON.stringify(raw[field]) !== JSON.stringify(shown[field]),
    );
    const data = contactFormData(chosen ? { ...values, photo: "" } : values, schema, phoneOptions);
    let target = url;
    if (asCopy) {
      target = new URL(`people/${crypto.randomUUID()}.ttl`, bookUrl).href;
      setUrl(target);
      setCopying(true);
      labelled.current.clear();
    }
    let contactId = `${target}#this`;
    const patch: ContactPatch = {};
    const edit = (draft: ContactPatch) => {
      const edited: ContactPatch = {};
      for (const field of changed)
        for (const own of EDITED[field]) Object.assign(edited, { [own]: draft[own] });
      // On older contacts even “Mobile” can be a change from an unlabelled number.
      const before = explicitPointTypes(base.current);
      Object.assign(patch, contactEdits(before, applyContactPatch(before, edited)));
      Object.assign(patch, firstTypes(base.current, patch as Partial<ContactData>));
    };
    let problem = "";
    // The controller shows the change at once. The form stays until it is saved (offline: kept on
    // this device), so a save that fails loses nothing.
    try {
      if (chosen) {
        const stored = await mutations.savePhoto(chosen);
        if (latestPicture.current !== chosen || !mounted.current || submitted.current) {
          void mutations.discardPhoto(stored).catch(() => {});
          if (mounted.current && !submitted.current)
            form.setError("root", {
              message: "The photo changed. Save again to keep your changes.",
            });
          return;
        }
        uploaded.current.add(stored);
        const unchanged = JSON.stringify(form.getValues()) === typed;
        data.photo = stored;
        // Saving again after a failure uses the photo that is already stored.
        choosePicture(undefined);
        setHeld((held) => [...held, { ...(held.at(-1) ?? defaults), photo: stored }]);
        form.setValue("photo", stored, { shouldDirty: true });
        if (unchanged) typed = JSON.stringify(form.getValues());
      }
      if (person && !asCopy && !copying) edit(data);
      else {
        const { addresses: given, ...rest } = data;
        const created = applyContactPatch({ name: data.name }, rest);
        if (given.length) created.addresses = given;
        Object.assign(created, newTypes(created));
        if (added.current) edit(created);
        else {
          try {
            contactId = await mutations.create(created, target);
          } catch (error) {
            if (error instanceof EditConflictError && error.created) {
              setUrl(error.created.url);
              added.current = true;
              base.current = error.created.base;
              Object.assign(patch, created);
            }
            throw error;
          }
          // Somewhere else only when the address book was found there meanwhile.
          setUrl(contactId.replace(/#this$/, ""));
          added.current = true;
          base.current = created;
        }
      }
      if (Object.keys(patch).length) {
        await mutations.update(contactId, patch, base.current);
        base.current = applyContactPatch(base.current, patch);
      }
      problem = "The contact is saved, but its labels aren't. Try again.";
      for (const name of creatingLabels) {
        // The person can untick a name until its own request starts.
        if (!latestNew.current.includes(name)) continue;
        setCreatingLabel(name);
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
      if (
        latestPicture.current ||
        pendingLabel.current ||
        latestNew.current.length ||
        JSON.stringify(form.getValues()) !== typed
      ) {
        if (mounted.current) setSavedDraft(typed);
        problem = "Saved, except for what you changed since. Save again to keep that too.";
      }
    } catch (error) {
      if (error instanceof EditConflictError) {
        if (!mounted.current || submitted.current) return;
        if (latestPicture.current || JSON.stringify(form.getValues()) !== typed)
          form.setError("root", {
            message: "This contact changed elsewhere. Save again to compare your latest changes.",
          });
        else setConflict({ error, mine: patch });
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
      setCreatingLabel(undefined);
      submitting.current = false;
      if (!mounted.current) tidyPhotos();
    }
    // Closed, or being left, or signed out meanwhile.
    if (!mounted.current || submitted.current || source?.active?.() === false) return;
    if (problem) {
      form.setError("root", { message: problem });
      return;
    }
    submitted.current = true;
    // Going back from the contact returns to where the form was opened, not to the form.
    router.replace(`/contacts/c/${encodeContactRef(mutations.addressBookUrl, contactId)}`);
  };
  // Wait for the form to accept any unusual values brought in from the other device.
  const saveChoices = useRef(false);
  useEffect(() => {
    if (conflict || !saveChoices.current) return;
    saveChoices.current = false;
    formElement.current?.requestSubmit();
  }, [conflict]);
  /** A choice covers the versions shown and only those fields, including both parts of a birthday. */
  const settle = ({ error }: { error: EditConflictError }, choice: EditChoice) => {
    const reviewed = formFields(error.fields);
    const theirs = Object.fromEntries(
      reviewed.flatMap((field) => EDITED[field].map((key) => [key, error.current[key]])),
    );
    base.current = applyContactPatch(base.current, theirs);
    setConflict(undefined);
    const fields = reviewed.filter((field) => takeOther(choice, field));
    if (!fields.length) {
      void form.handleSubmit((values) => save(values), focusInvalid)();
      return;
    }
    const latest = contactFormDefaults(error.current, [], false);
    const taken = Object.fromEntries(fields.map((field) => [field, latest[field]]));
    saveChoices.current = choice !== false;
    setHeld((held) => [...held, { ...(held.at(-1) ?? defaults), ...taken }]);
    for (const field of fields) form.setValue(field, latest[field], { shouldDirty: true });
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
  const [profileLink, setProfileLink] = useState<string>();
  const addPicture = (found: Blob | string, replacing = "") => {
    if (latestPicture.current || form.getValues("photo").trim() !== replacing || submitting.current)
      return false;
    if (typeof found === "string") setProfileLink(found);
    else choosePicture(found);
    form.setValue("photo", typeof found === "string" ? found : "", {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    return true;
  };
  const profileFill = useProfileFill({
    account,
    initial: fill,
    onFound: addDetails,
    onPicture: addPicture,
    photo: picture ? "" : values.photo,
  });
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
          dir={type === "text" ? "auto" : "ltr"}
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
          onSubmit={form.handleSubmit((values) => save(values), focusInvalid)}
        >
          <div role="status" aria-live="polite" aria-atomic="true" className="con-form-summary">
            {errorCount
              ? `${errorCount} ${errorCount === 1 ? "field needs" : "fields need"} attention`
              : ""}
          </div>
          {handed?.unreadablePhoto && (
            <p>The photo in the code couldn't be read. You can choose another.</p>
          )}
          {!!handed?.labels?.length && (
            <p>
              Check the labels from the code below before saving.
              {handed.labels.some(isStarredName) &&
                " Starred was left out. You can star this contact after saving."}
            </p>
          )}
          {input("name", "Full name")}
          {input("organization", "Organisation")}
          {input("jobTitle", "Job title")}
          {input(
            "webId",
            "Solid account",
            "url",
            "Their account address, starting with https://. Used to message them and share with them.",
          )}
          {alreadySaved("webId", account, "already has this account")}
          {profileFill}
          <ContactPhotoField
            picture={picture}
            photo={values.photo}
            preview={profileLink !== values.photo}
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
              (profileLink === values.photo || !isStoredPhoto(bookUrl, values.photo)) &&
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
                  {alreadySaved("emails", email, "already uses this email")}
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
                  {stored && alreadySaved("phones", stored, "already uses this phone number")}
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
                        dir="auto"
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
            <Textarea dir="auto" id="con-note" {...form.register("note")} />
          </div>
          <fieldset>
            <legend>Labels</legend>
            {(state.data.groups.length > 0 || newLabels.length > 0) && (
              <div className="con-label-options">
                {state.data.groups.map((group) => {
                  // The book shows the proposed label before the request finishes.
                  if (newLabels.includes(group.data.name)) return null;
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
                      disabled={creatingLabel === name}
                      onChange={() => changeNewLabels(newLabels.filter((item) => item !== name))}
                    />
                    {name}
                  </label>
                ))}
              </div>
            )}
            <NewLabelField
              name={labelText}
              error={labelError}
              onChange={typeLabel}
              onAdd={addLabel}
            />
          </fieldset>
          <div className="con-form-actions" data-form-actions>
            {missing ? (
              <p role="alert">
                This contact was deleted. You can save your changes as a new contact.
              </p>
            ) : (
              errors.root && <p role="alert">{errors.root.message}</p>
            )}
            <Button
              type={missing ? "button" : "submit"}
              onClick={
                missing
                  ? form.handleSubmit((values) => save(values, true), focusInvalid)
                  : undefined
              }
              onMouseDown={holdLabelField}
              aria-disabled={form.formState.isSubmitting}
            >
              {form.formState.isSubmitting
                ? "Saving…"
                : missing
                  ? "Save as new contact"
                  : "Save contact"}
            </Button>
            <Button variant="outline" type="button" onMouseDown={holdLabelField} onClick={cancel}>
              Cancel
            </Button>
          </div>
        </form>
      </Form>
      <ContactConflict
        bookUrl={bookUrl}
        conflict={
          conflict && {
            fields: conflict.error.fields,
            current: conflict.error.current,
            mine: conflict.mine,
          }
        }
        onClose={() => setConflict(undefined)}
        onChoose={(mine) => conflict && settle(conflict, mine)}
      />
      <AlertDialog
        open={discard !== undefined}
        onOpenChange={(open) => {
          if (!open) setDiscard(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>Your unsaved changes will be lost.</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                submitted.current = true;
                router.replace(discard ?? destination);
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
