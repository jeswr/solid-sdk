// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { en } from "@jeswr/suite-i18n";
import { useT } from "@jeswr/suite-i18n/react";

import { X } from "lucide-react";
import { Avatar } from "radix-ui";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { placeSuggestions } from "./place-suggestions.js";
import { Button } from "./primitives.js";
import { hasSharingContent, type SharingState, SharingStatus } from "./state.js";

export interface SharingPerson {
  webId: string;
  displayName?: string;
  emails?: readonly string[];
}
export interface SharingProfile {
  displayName?: string;
  avatarUrl?: string;
  loading: boolean;
}
export type UseSharingProfile = (webId: string) => SharingProfile;
export type PersonValidation =
  | { valid: true; person: SharingPerson }
  | { valid: false; message: string };

function validAccountId(value: string) {
  if (/\s/.test(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validatePersonEntry(
  entry: string,
  contacts: readonly SharingPerson[],
): PersonValidation {
  const result = validateEntry(entry, contacts);
  return result.valid ? result : { valid: false, message: en.sharing[result.code] };
}

type EntryError = "enter" | "invalid" | "noEmail" | "chooseContact" | "duplicate";
function validateEntry(
  entry: string,
  contacts: readonly SharingPerson[],
): { valid: true; person: SharingPerson } | { valid: false; code: EntryError } {
  const value = entry.trim();
  if (!value) return { valid: false, code: "enter" };
  if (validAccountId(value)) {
    return {
      valid: true,
      person: contacts.find((person) => person.webId === value) ?? { webId: value },
    };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    const found = contacts.filter(
      (person) =>
        person.emails?.some((email) => email.toLowerCase() === value.toLowerCase()) &&
        validAccountId(person.webId),
    );
    // One address can belong to several people, and only the person sharing knows who they mean.
    if (new Set(found.map(({ webId }) => webId)).size > 1)
      return { valid: false, code: "chooseContact" };
    return found[0] ? { valid: true, person: found[0] } : { valid: false, code: "noEmail" };
  }
  return { valid: false, code: "invalid" };
}

function personName(person: SharingPerson, profile: SharingProfile | undefined) {
  return profile?.displayName || person.displayName || new URL(person.webId).hostname;
}

function ContactProfile({
  webId,
  useProfile,
  onResolve,
}: {
  webId: string;
  useProfile: UseSharingProfile;
  onResolve: (webId: string, profile: SharingProfile) => void;
}) {
  const { displayName = "", avatarUrl = "", loading } = useProfile(webId);
  useEffect(() => {
    onResolve(webId, { displayName, avatarUrl, loading });
  }, [webId, displayName, avatarUrl, loading, onResolve]);
  return null;
}

function SelectedPersonLabel({
  person,
  useProfile,
}: {
  person: SharingPerson;
  useProfile: UseSharingProfile;
}) {
  const profile = useProfile(person.webId);
  return <PersonLabel person={person} profile={profile} />;
}

function PersonLabel({
  person,
  profile,
}: {
  person: SharingPerson;
  profile: SharingProfile | undefined;
}) {
  const t = useT();
  const name = personName(person, profile);
  return (
    <>
      <Avatar.Root className="su-avatar">
        {profile?.avatarUrl && <Avatar.Image src={profile.avatarUrl} alt="" />}
        <Avatar.Fallback>{name.slice(0, 1).toUpperCase()}</Avatar.Fallback>
      </Avatar.Root>
      <span className="su-person-label">
        <strong>{name}</strong>
        <span className="su-account-id">
          {t("account.id")}: {person.webId}
        </span>
        {profile?.loading && <span className="su-muted">{t("sharing.profile")}</span>}
      </span>
    </>
  );
}

export interface PeoplePickerProps {
  /** Accessible input label when the picker selects groups or other named recipients. */
  label?: string;
  addLabel?: string;
  /** False when the host's own button also takes the typed entry; Enter still adds it here. */
  addButton?: boolean;
  placeholder?: string;
  /** Replaces the hint under the field, e.g. when it also finds groups. */
  help?: string;
  contacts: { people: readonly SharingPerson[]; state: SharingState; onRetry?: () => void };
  value: readonly SharingPerson[];
  onChange: (people: SharingPerson[]) => void;
  query: string;
  onQueryChange: (query: string) => void;
  useProfile: UseSharingProfile;
}

export function PeoplePicker({
  label,
  addLabel,
  addButton = true,
  placeholder,
  help,
  contacts,
  value,
  onChange,
  query,
  onQueryChange,
  useProfile,
}: PeoplePickerProps) {
  const t = useT();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeWebId, setActiveWebId] = useState<string | null>(null);
  const [error, setError] = useState<EntryError>();
  const [announcement, setAnnouncement] = useState<{
    key: "sharing.added" | "sharing.removed";
    name: string;
  }>();
  const [profiles, setProfiles] = useState<Record<string, SharingProfile>>({});
  const onProfileResolve = useCallback((webId: string, profile: SharingProfile) => {
    setProfiles((current) => ({ ...current, [webId]: profile }));
  }, []);
  const offline = contacts.state.kind === "offline";
  const candidates = hasSharingContent(contacts.state)
    ? contacts.people.filter(
        (person) =>
          validAccountId(person.webId) &&
          !value.some((selected) => selected.webId === person.webId),
      )
    : [];
  const sought = query.trim().toLowerCase();
  // The name and the account ID are on screen. An email isn't, so it matches only as a person
  // would type one, from its start.
  const results = candidates.filter(
    (person) =>
      `${personName(person, profiles[person.webId])} ${person.displayName ?? ""} ${person.webId}`
        .toLowerCase()
        .includes(sought) || person.emails?.some((email) => email.toLowerCase().startsWith(sought)),
  );
  const active = results.findIndex((person) => person.webId === activeWebId);
  const activePerson = results[active];
  // The unfiltered picker can open a dismissible prompt for entering an ID. Filter
  // misses and contact load states are inline feedback, not an open suggestion list.
  const prompt = !query && !results.length && contacts.state.kind === "ready";
  const expanded = open && !offline && (results.length > 0 || prompt);
  // The list floats in the browser's top layer: over what follows, unclipped by a scrolling dialog,
  // yet still inside that dialog in the document, so its modal focus and hiding rules include it.
  useLayoutEffect(() => {
    const list = listRef.current;
    const input = inputRef.current;
    // Without popover support the list opens in the page, below the field.
    if (!expanded || !list?.showPopover || !input) return;
    list.popover = "manual";
    list.showPopover();
    // The field moves for many reasons (scrolling, a keyboard, a dialog still sliding in, a message
    // above it), and most send no event, so follow it each frame for as long as the list is open.
    let frame = 0;
    const follow = () => {
      placeSuggestions(list, input);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(frame);
      if (list.isConnected) list.hidePopover();
    };
  }, [expanded]);
  useEffect(() => {
    if (expanded && active >= 0)
      document.getElementById(`${id}-option-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [id, active, expanded]);
  useEffect(() => {
    if (!expanded) return;
    const input = inputRef.current;
    const ownerWindow = input?.ownerDocument.defaultView;
    if (!input || !ownerWindow) return;
    // Handle the picker's Escape before a host dialog's document-capture dismissal.
    function dismissSuggestions(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.target !== input) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActiveWebId(null);
    }
    ownerWindow.addEventListener("keydown", dismissSuggestions, true);
    return () => ownerWindow.removeEventListener("keydown", dismissSuggestions, true);
  }, [expanded]);

  function add(person: SharingPerson) {
    if (offline) return;
    if (value.some((selected) => new URL(selected.webId).href === new URL(person.webId).href)) {
      setError("duplicate");
      return;
    }
    onChange([...value, person]);
    onQueryChange("");
    setOpen(false);
    setActiveWebId(null);
    setError(undefined);
    setAnnouncement({ key: "sharing.added", name: person.displayName || person.webId });
  }
  function addEntry() {
    const result = validateEntry(query, contacts.people);
    if (result.valid) add(result.person);
    else {
      setError(result.code);
      if (result.code === "chooseContact") {
        setOpen(true);
        inputRef.current?.focus();
      }
    }
  }
  return (
    <div className="su-people-picker su-stack">
      {/* Keep profile lookups mounted while contacts are filtered out. */}
      {candidates.map((person) => (
        <ContactProfile
          key={person.webId}
          webId={person.webId}
          useProfile={useProfile}
          onResolve={onProfileResolve}
        />
      ))}
      <label className="su-label" htmlFor={`${id}-input`}>
        {label ?? t("sharing.addPeople")}
      </label>
      {value.length > 0 && (
        <ul className="su-stack" aria-label={t("sharing.selected")}>
          {value.map((person) => (
            <li className="su-person-chip" key={person.webId}>
              <SelectedPersonLabel person={person} useProfile={useProfile} />
              <Button
                className="su-icon-button"
                disabled={offline}
                aria-label={t("common.remove", { name: person.displayName || person.webId })}
                title={t("common.remove", { name: person.displayName || person.webId })}
                onClick={() => {
                  onChange(value.filter((selected) => selected.webId !== person.webId));
                  setAnnouncement({
                    key: "sharing.removed",
                    name: person.displayName || person.webId,
                  });
                }}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="su-picker-input">
        <input
          ref={inputRef}
          id={`${id}-input`}
          className="su-input"
          role="combobox"
          autoComplete="off"
          placeholder={placeholder}
          value={query}
          disabled={offline}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-activedescendant={expanded && activePerson ? `${id}-option-${active}` : undefined}
          aria-invalid={!!error}
          aria-describedby={`${id}-help${expanded && prompt ? ` ${id}-prompt` : ""}${error ? ` ${id}-error` : ""}`}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            setActiveWebId(null);
          }}
          onChange={(event) => {
            onQueryChange(event.target.value);
            setOpen(true);
            setActiveWebId(null);
            setError(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              if (!results.length) setActiveWebId(null);
              else {
                const next =
                  active < 0
                    ? event.key === "ArrowDown"
                      ? 0
                      : results.length - 1
                    : (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) %
                      results.length;
                setActiveWebId(results[next]?.webId ?? null);
              }
            }
            if (event.key === "Enter") {
              event.preventDefault();
              if (open && activePerson) add(activePerson);
              else addEntry();
            }
          }}
        />
        {addButton && (
          <Button disabled={offline} onClick={addEntry}>
            {addLabel ?? t("sharing.addPerson")}
          </Button>
        )}
      </div>
      <p className="su-muted" id={`${id}-help`}>
        {offline ? t("sharing.reconnect") : (help ?? t("sharing.lookup"))}
      </p>
      {error && (
        <p className="su-error" role="alert" id={`${id}-error`}>
          {t(`sharing.${error}`)}
        </p>
      )}
      <div
        ref={listRef}
        role="listbox"
        id={`${id}-list`}
        aria-label={t("apps.contacts")}
        className="su-contact-list"
        hidden={!expanded}
        // A press on the list, or its scrollbar, leaves focus in the field, which keeps it open.
        onMouseDown={(event) => event.preventDefault()}
      >
        {prompt && (
          <div
            role="option"
            id={`${id}-prompt`}
            tabIndex={-1}
            aria-disabled="true"
            aria-selected="false"
            className="su-muted"
          >
            {t("sharing.noMore")}
          </div>
        )}
        {results.map((person, index) => (
          <div
            role="option"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Enter") add(person);
            }}
            aria-selected={active === index}
            id={`${id}-option-${index}`}
            key={person.webId}
            className="su-contact-option"
            onClick={() => add(person)}
          >
            <PersonLabel person={person} profile={profiles[person.webId]} />
          </div>
        ))}
      </div>
      <SharingStatus
        state={contacts.state}
        empty={t("sharing.noContacts")}
        onRetry={contacts.onRetry}
        onClear={() => onQueryChange("")}
      />
      {/* Hiding instead of removing on blur preserves a host dialog's native Tab focus. */}
      {query && hasSharingContent(contacts.state) && results.length === 0 && (
        <p role="status" className="su-muted" hidden={!open}>
          {t("navigation.noResults", { filter: query })}
        </p>
      )}
      <span className="su-sr-only" role="status">
        {announcement && t(announcement.key, { name: announcement.name })}
      </span>
    </div>
  );
}
