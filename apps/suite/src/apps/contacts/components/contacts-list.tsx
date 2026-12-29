// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  type DataColumn,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  EmptyState,
  LoadingSkeleton,
  renderAsync,
  useSelection,
} from "@jeswr/suite-ui";
import { ArrowDownAZ, Plus, Search, Star, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  type ReactNode,
  type RefObject,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CONTACT_HUES,
  contactAvatar,
  type HighlightField,
  type HighlightRange,
  homeCallingCode,
  type ListContact,
  matchReason,
  searchContacts,
  sectionByLastName,
  sectionContacts,
} from "../lib/list";
import { useContacts, useStarred } from "../state/contacts-context";
import { decodeContactRef, encodeContactRef, filterContacts, homeCountry } from "../state/data";
import { frequentContacts } from "../state/usage";
import { useStoredPhoto } from "../state/use-photo";
import { type ContactSort, useContactSort } from "../state/use-sort";
import { useUsage } from "../state/use-usage";
import { ContactLoadError } from "./contact-load-error";
import { ContactsPrint } from "./contacts-print";
import { SelectionBar } from "./contacts-selection";
import { LetterJump } from "./letter-jump";
import { UpcomingBirthdays } from "./upcoming-birthdays";

const ROW_HEIGHT = 64;
/** Room for the column headings and the border around the rows. */
const TABLE_CHROME = 48;
/** The letter picker appears once a list is longer than this. */
const LONG_LIST = 25;

export function ContactAvatar({
  contact,
  large = false,
  photo,
  onPhotoError,
}: {
  contact: ListContact;
  large?: boolean;
  /**
   * An http(s) image of the contact on another host, once the person asked for it. A photo in
   * their own storage shows by itself. The initials show until it loads, or if it fails.
   */
  photo?: string | undefined;
  onPhotoError?(): void;
}) {
  const stored = useStoredPhoto(contact.photo);
  const shown = photo ?? stored;
  const avatar = contactAvatar(contact);
  const hue = CONTACT_HUES[avatar.colourIndex];
  const hueApps: Record<number, string> = {
    205: "home",
    250: "drive",
    280: "docs",
    150: "tasks",
    40: "calendar",
    320: "contacts",
    85: "notes",
    350: "photos",
    300: "chat",
    170: "sheets",
    20: "mail",
    335: "music",
    130: "money",
    10: "health",
    225: "permissions",
  };
  const app = hueApps[hue as number];
  return (
    <Avatar className={large ? "con-avatar con-avatar-large" : "con-avatar"} aria-hidden="true">
      {shown && (
        <AvatarImage
          src={shown}
          alt=""
          referrerPolicy="no-referrer"
          onLoadingStatusChange={(status) => {
            if (status === "error") onPhotoError?.();
          }}
        />
      )}
      <AvatarFallback
        style={{
          background: `var(--app-${app}-soft)`,
          color: "var(--foreground)",
        }}
      >
        {avatar.initials}
      </AvatarFallback>
    </Avatar>
  );
}
/** What the person does and where, on one line. */
const work = ({ jobTitle, organization }: ListContact) =>
  [jobTitle, organization].filter(Boolean).join(", ");
const REASONS: Partial<Record<HighlightField, string>> = {
  emails: "Email",
  phones: "Phone",
  organization: "Organisation",
  jobTitle: "Job title",
  websites: "Website",
  nickname: "Nickname",
  labels: "Label",
  addresses: "Address",
  birthday: "Birthday",
  note: "Note",
};
function Highlight({
  text,
  ranges,
}: {
  text: string;
  ranges: readonly { start: number; end: number }[];
}) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    parts.push(
      text.slice(cursor, range.start),
      <mark key={range.start}>{text.slice(range.start, range.end)}</mark>,
    );
    cursor = range.end;
  }
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}
export function ContactsList({
  path,
  query: typed,
  openId,
  onOpen,
  bestMatch,
}: {
  path: string;
  /** What is typed in the header's search box, or in the address. */
  query: string;
  /** The contact shown beside the list, marked in it. */
  openId?: string | undefined;
  onOpen(contact: ListContact): void;
  /** Kept as the first match of the search, for Enter in the header's box to open. */
  bestMatch?: RefObject<ListContact | undefined>;
}) {
  const state = useContacts();
  const { stars, toggle } = useStarred();
  const { usage } = useUsage();
  const frequent = path === "/contacts/frequent";
  const params = useSearchParams();
  // Typing stays quick in a long list: the matches follow when there is time for them.
  const query = useDeferredValue(typed);
  const clearedParams = new URLSearchParams(params.toString());
  clearedParams.delete("q");
  // Not `URLSearchParams.size`: older browsers lack it, and every other filter would be lost.
  const remainingParams = clearedParams.toString();
  const clearSearchHref = path + (remainingParams ? `?${remainingParams}` : "");
  const [stickyLetter, setStickyLetter] = useState("");
  const [sort, setSort] = useContactSort();
  const selection = useSelection();
  /** Phones show the boxes, and select on tap, only after Select. */
  const [selecting, setSelecting] = useState(false);
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 639px)");
    const change = () => setPhone(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  const table = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const jump = useRef(0);
  useEffect(() => () => cancelAnimationFrame(jump.current), []);
  // Another view starts with nothing selected.
  const clear = useRef(selection.clear);
  clear.current = selection.clear;
  // biome-ignore lint/correctness/useExhaustiveDependencies: The view is the trigger.
  useEffect(() => {
    clear.current();
    setSelecting(false);
  }, [path]);
  let groupUrl: string | undefined;
  try {
    if (path.startsWith("/contacts/label/"))
      groupUrl = decodeContactRef(state.bookUrl, path.slice("/contacts/label/".length));
  } catch {
    /* Invalid references use the same not-found state as a removed label. */
  }
  const group = state.data.groups.find((g) => g.url === groupUrl);
  // Searching thousands of contacts is slow, so none of this is worked out again for a selection
  // or a scroll.
  const created = params.get("created");
  const { people } = state.data;
  const { bookUrl } = state;
  const imported = useMemo(() => {
    if (created === null) return undefined;
    const refs = new Set(created.split(","));
    return new Set(
      people
        .filter((person) => refs.has(encodeContactRef(bookUrl, person.url)))
        .map((person) => `${person.url}#this`),
    );
  }, [created, bookUrl, people]);
  const onlyStarred = path === "/contacts/starred";
  const { contacts } = state;
  const listed = useMemo(() => {
    const filtered = filterContacts(contacts, stars, group, onlyStarred).filter(
      (contact) => !imported || imported.has(contact.id),
    );
    return frequent ? frequentContacts(filtered, usage) : filtered;
  }, [contacts, stars, group, onlyStarred, imported, frequent, usage]);
  const [callingCode] = useState(() =>
    homeCallingCode(
      homeCountry(navigator.language),
      new Intl.DateTimeFormat().resolvedOptions().timeZone,
    ),
  );
  const missingLabel = path.startsWith("/contacts/label/") && !group;
  const { hits, invalidQuery } = useMemo(() => {
    try {
      const options = callingCode ? { callingCode } : {};
      return {
        hits: searchContacts(missingLabel ? [] : listed, query, options),
        invalidQuery: false,
      };
    } catch {
      return { hits: [], invalidQuery: true };
    }
  }, [listed, missingLabel, query, callingCode]);
  // AUTHORED-BY Claude Opus 5.5
  // A search lists the best match first, and Frequently contacted the most used, so neither has
  // letter sections.
  const searching = query.trim() !== "";
  const sections = useMemo(() => {
    if (searching) return [{ label: "", contacts: hits.map((hit) => hit.contact) }];
    if (frequent) return [{ label: "", contacts: listed }];
    return (sort === "last" ? sectionByLastName : sectionContacts)(hits.map((hit) => hit.contact));
  }, [searching, frequent, hits, listed, sort]);
  const items = sections.flatMap((section) => section.contacts);
  const best = searching ? items[0] : undefined;
  useEffect(() => {
    if (bestMatch) bestMatch.current = best;
  }, [bestMatch, best]);
  const letters = new Map(
    sections.flatMap((section) =>
      section.contacts.map((contact) => [contact.id, section.label] as const),
    ),
  );
  // Only what the list shows is acted on: a search can hide contacts chosen before it.
  const selectedIds = new Set(
    items.filter((contact) => selection.selectedKeys.has(contact.id)).map((contact) => contact.id),
  );
  const chosen = state.data.people.filter((person) => selectedIds.has(`${person.url}#this`));
  const sectionStarts = new Set(sections.map((section) => section.contacts[0]?.id));
  const byId = new Map(hits.map((hit) => [hit.contact.id, hit]));
  const high = (contact: ListContact, field: HighlightRange["field"], text: string) => (
    <Highlight
      text={text}
      ranges={
        byId
          .get(contact.id)
          ?.highlights.filter((range) => range.field === field && range.index === 0) ?? []
      }
    />
  );
  const reason = (contact: ListContact) => {
    const found = matchReason(contact, byId.get(contact.id)?.highlights ?? []);
    return (
      found && (
        <span className="con-match">
          {REASONS[found.field]}:{" "}
          <bdi dir={found.field === "phones" || found.field === "emails" ? "ltr" : "auto"}>
            <Highlight text={found.text} ranges={found.ranges} />
          </bdi>
        </span>
      )
    );
  };
  const columns: DataColumn<ListContact>[] = [
    {
      id: "name",
      header: "Name",
      accessor: (c) => c.displayName ?? c.emails?.[0] ?? "Unnamed contact",
      size: 250,
      minSize: 180,
      sortable: false,
      hideable: false,
      render: (c) => (
        <div className="con-person" data-contact-id={c.id} data-letter={letters.get(c.id)}>
          <span
            className="con-section-letter"
            title={sectionStarts.has(c.id) ? `Section ${letters.get(c.id)}` : undefined}
          >
            {sectionStarts.has(c.id) ? letters.get(c.id) : ""}
          </span>
          <ContactAvatar contact={c} />
          <span className="con-person-text">
            <span dir="auto" className="con-name">
              {high(c, "displayName", c.displayName ?? c.emails?.[0] ?? "Unnamed contact")}
            </span>
            {reason(c) ?? (
              <span className="con-mobile-point" dir="ltr">
                {c.emails?.[0]
                  ? high(c, "emails", c.emails[0])
                  : high(c, "phones", c.phones?.[0] ?? "")}
              </span>
            )}
          </span>
        </div>
      ),
    },
    {
      id: "email",
      header: "Email",
      visibleFrom: 570,
      accessor: (c) => c.emails?.[0] ?? "",
      size: 210,
      minSize: 120,
      sortable: false,
      render: (c) => <bdi dir="ltr">{high(c, "emails", c.emails?.[0] ?? "")}</bdi>,
    },
    {
      id: "phone",
      header: "Phone",
      visibleFrom: 660,
      accessor: (c) => c.phones?.[0] ?? "",
      size: 160,
      minSize: 120,
      sortable: false,
      render: (c) => <bdi dir="ltr">{high(c, "phones", c.phones?.[0] ?? "")}</bdi>,
    },
    {
      id: "work",
      header: "Job title and organisation",
      visibleFrom: 810,
      accessor: work,
      size: 200,
      minSize: 120,
      sortable: false,
      render: (c) => {
        const { jobTitle, organization } = c;
        return (
          <span className="con-work" title={work(c)}>
            {jobTitle && high(c, "jobTitle", jobTitle)}
            {jobTitle && organization && ", "}
            {organization && high(c, "organization", organization)}
          </span>
        );
      },
    },
    {
      id: "labels",
      header: "Labels",
      visibleFrom: 570,
      accessor: (c) =>
        state
          .labels(c.id)
          .map((g) => g.data.name)
          .join(", "),
      size: 160,
      minSize: 100,
      sortable: false,
      render: (c) => (
        <div className="con-chips">
          {state.labels(c.id).map((g) => (
            <Badge key={g.url} variant="secondary">
              {g.data.name}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      id: "star",
      header: "Star",
      accessor: (c) => Number(stars.has(c.id)),
      size: 56,
      minSize: 56,
      maxSize: 56,
      sortable: false,
      hideable: false,
      render: (c) => (
        <button
          type="button"
          className="con-icon con-star"
          aria-label={`Star ${c.displayName ?? "contact"}`}
          aria-pressed={stars.has(c.id)}
          onClick={() => toggle(c.id)}
        >
          <Star size={18} fill={stars.has(c.id) ? "currentColor" : "none"} aria-hidden="true" />
        </button>
      ),
    },
  ];
  const jumpTo = (letter: string) => {
    const target = sections.find((section) => section.label === letter)?.contacts[0];
    const viewport = table.current?.querySelector<HTMLElement>(".suite-table-viewport");
    if (!target || !viewport) return;
    viewport.scrollTop = items.indexOf(target) * ROW_HEIGHT;
    setStickyLetter(letter);
    // The row is virtual: it exists a frame or two after the scroll.
    let attempts = 0;
    const focus = () => {
      const row = [...viewport.querySelectorAll<HTMLElement>("[data-contact-id]")]
        .find((element) => element.dataset.contactId === target.id)
        ?.closest<HTMLElement>("[data-collection-item]");
      if (row) row.focus({ preventScroll: true });
      else if (++attempts < 30) jump.current = requestAnimationFrame(focus);
    };
    cancelAnimationFrame(jump.current);
    jump.current = requestAnimationFrame(focus);
  };
  const leaveSelection = () => {
    selection.clear();
    setSelecting(false);
    heading.current?.focus();
  };
  if (state.status === "ready" && missingLabel)
    return (
      <section className="con-list" aria-labelledby="con-missing-label">
        <h1 id="con-missing-label">Label not found</h1>
        <p>This label isn't here any more.</p>
        <Button asChild>
          <Link href="/contacts">All contacts</Link>
        </Button>
      </section>
    );
  const title =
    group?.data.name ??
    (path === "/contacts/starred"
      ? "Starred"
      : frequent
        ? "Frequently contacted"
        : imported
          ? "Imported contacts"
          : "All contacts");
  return (
    <section className="con-list" aria-labelledby="con-list-title">
      <div className="con-list-heading">
        <h1 id="con-list-title" ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <span role="status" aria-live="polite" className={query ? undefined : "con-count-only"}>
          {/* Only a loaded book has a count: "0 contacts" beside a load error would be false. */}
          {state.status === "ready" &&
            `${items.length} ${items.length === 1 ? "contact" : "contacts"}${query ? ` matching “${query}”` : ""}`}
        </span>
        {state.status === "ready" && (
          <div className="con-list-tools">
            {!frequent && !searching && items.length > LONG_LIST && sections.length > 3 && (
              <LetterJump letters={sections.map((section) => section.label)} onJump={jumpTo} />
            )}
            {!frequent && !searching && items.length > 1 && !selecting && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline">
                    <ArrowDownAZ size={16} aria-hidden="true" />
                    Sort
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Sort by</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={sort}
                    onValueChange={(value) => setSort(value as ContactSort)}
                  >
                    <DropdownMenuRadioItem value="first">First name</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="last">Last name</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {items.length > 0 && !selecting && (
              <Button
                size="sm"
                variant="outline"
                className="con-only-narrow"
                onClick={() => setSelecting(true)}
              >
                Select
              </Button>
            )}
            {/* On a phone this floats over the list: it would cover a row's star while selecting. */}
            {!selecting && !chosen.length && (
              <Button
                size="sm"
                // An empty list says New contact in the middle too, so only phones keep the + there.
                className={`con-only-drawer con-new-contact${items.length || query ? "" : " con-only-phone"}`}
                asChild
              >
                <Link href="/contacts/new">
                  <Plus size={16} aria-hidden="true" />
                  <span className="con-new-label">
                    New<span className="sr-only"> contact</span>
                  </span>
                </Link>
              </Button>
            )}
          </div>
        )}
      </div>
      {(chosen.length > 0 || selecting) && (
        <SelectionBar
          people={chosen}
          groups={state.data.groups}
          allGroups={state.allGroups}
          total={items.length}
          onSelectAll={() => selection.selectAll(items.map((contact) => contact.id))}
          onClear={leaveSelection}
          onFocusList={() => heading.current?.focus()}
        />
      )}
      {path === "/contacts" && !query && !imported && !selecting && !chosen.length && (
        <UpcomingBirthdays />
      )}
      {state.data.incomplete && (
        <p>
          Your whole address book is here, but contacts that other apps keep outside it may be
          missing.
        </p>
      )}
      <ContactsPrint
        contacts={chosen.length ? items.filter(({ id }) => selectedIds.has(id)) : items}
      />
      {renderAsync({
        loading: state.status === "loading" && (
          <LoadingSkeleton preset="table" label="Loading contacts" />
        ),
        error: state.status === "error" && (
          <ContactLoadError error={state.error} onRetry={state.retry} />
        ),
        empty: !items.length ? (
          <EmptyState
            title={
              frequent && !query
                ? "No frequent contacts yet"
                : path === "/contacts/starred" && !query
                  ? "No starred contacts yet"
                  : group && !query
                    ? "No contacts with this label"
                    : query || group || missingLabel || imported || path === "/contacts/starred"
                      ? "No matches"
                      : "No contacts yet"
            }
            body={
              invalidQuery
                ? "Try a shorter search without special characters."
                : query || missingLabel
                  ? "Try another search or label."
                  : group
                    ? "Open a contact and choose Add label, or select several in All contacts."
                    : path === "/contacts/starred"
                      ? "Star a contact to find them here."
                      : frequent
                        ? "When you email, message or call someone from their contact, they appear here, most often first. The count stays in this browser."
                        : imported
                          ? "These imported contacts aren't here any more."
                          : "Add the people you know, or import them from Google, iPhone or Outlook."
            }
            icon={query ? <Search aria-hidden="true" /> : <Users aria-hidden="true" />}
            primaryAction={
              <Button asChild>
                {query ? (
                  <Link href={clearSearchHref}>Clear search</Link>
                ) : (
                  <Link href="/contacts/new">New contact</Link>
                )}
              </Button>
            }
            secondaryAction={
              !query && !group && path !== "/contacts/starred" && !frequent && !imported ? (
                <Button variant="outline" asChild>
                  <Link href="/contacts/import">Import</Link>
                </Button>
              ) : undefined
            }
          />
        ) : null,
        children: (
          // biome-ignore lint/a11y/noStaticElementInteractions: Delegates clicks to grid rows; DataTable owns roving keyboard navigation.
          // biome-ignore lint/a11y/useKeyWithClickEvents: DataTable handles Enter on its focused row.
          <div
            className="con-table"
            ref={table}
            data-sections={sections[0]?.label ? true : undefined}
            onScrollCapture={(event) => {
              const viewport = event.target as HTMLElement;
              const index = Math.floor(viewport.scrollTop / ROW_HEIGHT);
              setStickyLetter(letters.get(items[index]?.id ?? "") ?? "");
            }}
            onClick={(event) => {
              const target = event.target as HTMLElement;
              if (target.closest("button, input, a")) return;
              // Ctrl, Cmd and Shift clicks select, as in a file list.
              if (selecting || event.ctrlKey || event.metaKey || event.shiftKey) return;
              const row = target.closest("tr");
              const id = row?.querySelector<HTMLElement>("[data-contact-id]")?.dataset.contactId;
              const contact = items.find((c) => c.id === id);
              if (contact) {
                row?.focus();
                onOpen(contact);
              }
            }}
          >
            <div className="con-sticky-letter" aria-hidden="true">
              {stickyLetter || sections[0]?.label}
            </div>
            <DataTable
              items={items}
              columns={
                phone ? columns.filter((column) => column.visibleFrom === undefined) : columns
              }
              showSelectionCheckboxes={!phone || selecting}
              showColumnOptions={false}
              resizableColumns={false}
              getKey={(c) => c.id}
              getLabel={(c) => c.displayName ?? "Unnamed contact"}
              label="Contacts"
              onOpen={onOpen}
              selection={selection}
              getRowProps={(contact) => ({
                "data-open": contact.id === openId || undefined,
                onClick: (event) => {
                  if (selecting) {
                    event.preventDefault();
                    selection.toggle(contact.id);
                  } else if (!event.ctrlKey && !event.metaKey && !event.shiftKey)
                    // A plain click opens the contact, and leaves what is selected alone.
                    event.preventDefault();
                },
              })}
              height={Math.min(items.length * ROW_HEIGHT + TABLE_CHROME, 1200)}
            />
          </div>
        ),
      })}
    </section>
  );
}
