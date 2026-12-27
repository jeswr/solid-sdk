// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { en } from "@jeswr/suite-i18n";
import { useT } from "@jeswr/suite-i18n/react";

import { X } from "lucide-react";
import { Avatar } from "radix-ui";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { placeSuggestions } from "./place-suggestions.js";
import { Button } from "./primitives.js";
import { hasSharingContent, type SharingState, SharingStatus } from "./state.js";

export interface SharingPerson {
  webId: string;
  displayName?: string;
  emails?: readonly string[];
}
/** Somebody in the address book who has no account, so nothing can be shared with them. */
export interface PersonWithoutAccount {
  displayName: string;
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

type EntryError =
  | "enter"
  | "invalid"
  | "noEmail"
  | "noContact"
  | "choosePerson"
  | "chooseContact"
  | "duplicate";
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
  // Something typed like an address is a mistake in one; anything else is a name.
  return { valid: false, code: /[:/@]/.test(value) ? "invalid" : "noContact" };
}

/** Whether what was typed finds somebody by the start of one of their emails. */
const byEmail = (emails: readonly string[] | undefined, sought: string) =>
  !!emails?.some((email) => email.toLowerCase().startsWith(sought));

/** Parts of an address that nearly everybody's has. */
const COMMON_PARTS = new Set(["www", "id", "profile", "card", "webid", "me", "this", "i"]);
/** Whether what was typed finds this address by a part that tells it from other people's. */
function byAddress(webId: string, sought: string) {
  // Typed or pasted as an address.
  if (/[:/.#]/.test(sought)) return webId.toLowerCase().includes(sought);
  const { hostname, pathname, hash } = new URL(webId);
  return [hostname.split(".")[0] ?? "", ...pathname.split("/"), hash.slice(1)]
    .map((part) => part.toLowerCase().replace(/\.ttl$/, ""))
    .some((part) => !COMMON_PARTS.has(part) && part.includes(sought));
}
/** How what was typed finds somebody, best first: a word of the name, inside it, or otherwise. */
function matchOrder(names: string, person: SharingPerson, sought: string) {
  const name = names.toLowerCase();
  if (` ${name}`.replace(/[\s\p{P}]+/gu, " ").includes(` ${sought}`)) return 0;
  if (name.includes(sought)) return 1;
  return byEmail(person.emails, sought) || byAddress(person.webId, sought) ? 2 : undefined;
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
  /**
   * False when a dialog opens with focus here and has more below: the list then waits for a click,
   * an arrow key or a letter, so that it does not cover the rest.
   */
  openOnFocus?: boolean;
  /** Replaces the hint under the field, e.g. when it also finds groups. */
  help?: string;
  contacts: {
    people: readonly SharingPerson[];
    /** Contacts without an account: found by name or email, with the reason they can't be added. */
    withoutAccount?: readonly PersonWithoutAccount[];
    /** There may be other matching names outside the list, e.g. in a book still loading. */
    requireChoice?: boolean;
    state: SharingState;
    onRetry?: () => void;
  };
  /** What the person can do instead, shown once they choose somebody without an account. */
  instead?: (person: PersonWithoutAccount) => ReactNode;
  value: readonly SharingPerson[];
  onChange: (people: SharingPerson[]) => void;
  query: string;
  /** An error for the current entry from the form's own submit button. */
  queryError?: string | undefined;
  onQueryChange: (query: string) => void;
  useProfile: UseSharingProfile;
}

export function PeoplePicker({
  label,
  addLabel,
  addButton = true,
  openOnFocus = true,
  placeholder,
  help,
  contacts,
  instead,
  value,
  onChange,
  query,
  queryError,
  onQueryChange,
  useProfile,
}: PeoplePickerProps) {
  const t = useT();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const chosenRef = useRef<HTMLUListElement>(null);
  const chosenCount = useRef(value.length);
  // The list of chosen people scrolls once it is long: keep whoever was just added in view.
  useLayoutEffect(() => {
    const list = chosenRef.current;
    if (list && value.length > chosenCount.current) list.scrollTop = list.scrollHeight;
    chosenCount.current = value.length;
  }, [value.length]);
  const [open, setOpen] = useState(false);
  // Until the list is first opened, or something is typed, it holds nobody and looks nobody up:
  // opening a dialog must not read every contact's profile.
  const [used, setUsed] = useState(false);
  if (!used && (open || query)) setUsed(true);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [error, setError] = useState<EntryError>();
  const problem = queryError || (error && t(`sharing.${error}`));
  const [chosen, setChosen] = useState<PersonWithoutAccount>();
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
  const results = candidates
    .flatMap((person) => {
      const names = `${personName(person, profiles[person.webId])} ${person.displayName ?? ""}`;
      const order = matchOrder(names, person, sought);
      return order === undefined ? [] : [{ person, order }];
    })
    .sort((a, b) => a.order - b.order)
    .map(({ person }) => person);
  // Only once something is typed: without it the list is of people who can be added.
  const unable =
    sought && hasSharingContent(contacts.state)
      ? (contacts.withoutAccount ?? []).filter(
          ({ displayName, emails }) =>
            displayName.toLowerCase().includes(sought) || byEmail(emails, sought),
        )
      : [];
  const options = [
    ...results.map((person) => ({ key: person.webId, person, without: undefined })),
    ...unable.map((without, index) => ({
      // Two contacts can have the same name, and neither has an address of its own here.
      key: `${index} ${without.displayName}`,
      person: undefined,
      without,
    })),
  ];
  const active = options.findIndex(({ key }) => key === activeKey);
  const activeOption = options[active];
  // The unfiltered picker can open a dismissible prompt for entering an ID. Filter
  // misses and contact load states are inline feedback, not an open suggestion list.
  const prompt = !query && !options.length && contacts.state.kind === "ready";
  const expanded = open && !offline && (options.length > 0 || prompt);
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
      setActiveKey(null);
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
    setActiveKey(null);
    setError(undefined);
    setChosen(undefined);
    setAnnouncement({ key: "sharing.added", name: person.displayName || person.webId });
  }
  /** They can't be added, so say why and what can be done instead. */
  function explain(person: PersonWithoutAccount) {
    setChosen(person);
    setOpen(false);
    setActiveKey(null);
    setError(undefined);
  }
  function choose({ person, without }: (typeof options)[number]) {
    if (person) add(person);
    else explain(without);
  }
  function addEntry() {
    const result = validateEntry(query, contacts.people);
    // Somebody without an account can have the same email, and only the person knows who is meant.
    const shared =
      result.valid &&
      !!result.person.emails &&
      unable.some(({ emails }) => emails?.some((email) => email.toLowerCase() === sought));
    if (result.valid && !shared) return add(result.person);
    const only = options.length === 1 ? options[0] : undefined;
    if (only?.without) return explain(only.without);
    // Enter can accept a sole name shown in the open list. Never substitute
    // a new match for a highlighted result that has since disappeared.
    if (
      only?.person &&
      expanded &&
      activeKey === null &&
      !contacts.requireChoice &&
      !result.valid &&
      result.code === "noContact" &&
      [only.person.displayName, profiles[only.person.webId]?.displayName].some((name) =>
        name?.toLowerCase().includes(sought),
      )
    )
      return add(only.person);
    const code = result.valid ? "choosePerson" : result.code;
    const several = code === "chooseContact" || options.length > 0;
    const listed = code === "noContact" || code === "noEmail";
    setError(several && listed ? "choosePerson" : code);
    if (several) {
      setOpen(true);
      inputRef.current?.focus();
    }
  }
  return (
    <div className="su-people-picker su-stack">
      {/* Keep profile lookups mounted while contacts are filtered out. */}
      {(used ? candidates : []).map((person) => (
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
        <ul ref={chosenRef} className="su-stack su-chosen" aria-label={t("sharing.selected")}>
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
          aria-activedescendant={expanded && activeOption ? `${id}-option-${active}` : undefined}
          aria-invalid={!!problem}
          aria-describedby={`${id}-help${expanded && prompt ? ` ${id}-prompt` : ""}${problem ? ` ${id}-error` : ""}`}
          onFocus={() => openOnFocus && setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            setActiveKey(null);
          }}
          onChange={(event) => {
            onQueryChange(event.target.value);
            setOpen(true);
            setActiveKey(null);
            setError(undefined);
            setChosen(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              if (!options.length) setActiveKey(null);
              else {
                const next =
                  active < 0
                    ? event.key === "ArrowDown"
                      ? 0
                      : options.length - 1
                    : (active + (event.key === "ArrowDown" ? 1 : -1) + options.length) %
                      options.length;
                setActiveKey(options[next]?.key ?? null);
              }
            }
            if (event.key === "Enter") {
              event.preventDefault();
              if (event.repeat) return;
              if (open && activeOption) choose(activeOption);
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
      {problem && (
        <p className="su-error" role="alert" id={`${id}-error`}>
          {problem}
        </p>
      )}
      {chosen && (
        <div className="su-instead" role="status">
          <p>{t("sharing.noAccountNote", { name: chosen.displayName })}</p>
          {instead?.(chosen)}
        </div>
      )}
      <div
        ref={listRef}
        role="listbox"
        id={`${id}-list`}
        aria-label={t("apps.contacts")}
        // A list that scrolls is otherwise a stop of its own, which closes as Tab reaches it.
        tabIndex={-1}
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
        {(used ? options : []).map((option, index) => (
          <div
            role="option"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Enter") choose(option);
            }}
            aria-selected={active === index}
            id={`${id}-option-${index}`}
            key={option.key}
            className="su-contact-option"
            data-without-account={option.without ? "" : undefined}
            onClick={() => choose(option)}
          >
            {option.person ? (
              <PersonLabel person={option.person} profile={profiles[option.person.webId]} />
            ) : (
              <>
                <span className="su-avatar" aria-hidden="true">
                  {option.without.displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="su-person-label">
                  <strong>{option.without.displayName}</strong>
                  <span className="su-muted">{t("sharing.noAccount")}</span>
                </span>
              </>
            )}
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
      {query && hasSharingContent(contacts.state) && options.length === 0 && (
        <p role="status" className="su-muted" hidden={!open}>
          {t("navigation.noResults", { filter: query })}
        </p>
      )}
      <span className="su-sr-only" role="status">
        {expanded && sought
          ? t("search.count", { count: options.length })
          : announcement && t(announcement.key, { name: announcement.name })}
      </span>
    </div>
  );
}
