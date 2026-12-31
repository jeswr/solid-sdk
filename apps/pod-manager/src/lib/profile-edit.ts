// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * Profile editing — read + edit the user's WebID profile *document* (the card).
 *
 * The read side (`profile.ts` + `ProfileAgent`) renders a profile as it appears
 * to others; this module adds the **write** side: a bounded set of editable
 * display fields, written back via a read-modify-write that preserves every
 * triple this app does not own (house rule: never clobber the document, never
 * hand-build quads — all mutation goes through typed `@rdfjs/wrapper`
 * accessors).
 *
 * What we edit (the WebID subject of the card):
 *   - name        — `vcard:fn` + `foaf:name` (kept in step so both ecosystems read it)
 *   - nickname    — `vcard:nickname` + `foaf:nick`
 *   - photo       — `vcard:hasPhoto` (IRI)
 *   - role, organisation — the current job in Resume, or the older direct vCard fields
 *   - pronouns    — Solid subject and object pronouns and the older free text
 *   - description — `vcard:note`
 *   - homepage    — `foaf:homepage` (IRI)
 *
 * What we DELIBERATELY do not edit:
 *   - the WebID itself / identity claims. Per ADR-0004 the `webid` is an
 *     admin-controlled Keycloak attribute, not a user-writable profile triple;
 *     this editor never mints or rewrites the WebID subject IRI.
 *   - `pim:storage`, `solid:oidcIssuer`, `solid:*TypeIndex`, `ldp:inbox` —
 *     power-user pointers managed elsewhere (type-index UI / server). The
 *     read-modify-write preserves them untouched.
 *
 * `foaf:knows` (the social graph) is handled in `social.ts`, which shares the
 * same read-modify-write discipline against the card.
 */
import { isStrongEtag } from "@jeswr/pod-connectors/core/pod-writer-policy";
import { currentProfileJobs } from "@jeswr/solid-task-model/contacts";
import type { DatasetCore, Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { freshRdf } from "./rdf-read.js";
import { writeResource } from "./pod-data.js";

const FOAF = "http://xmlns.com/foaf/0.1/";
const VCARD = "http://www.w3.org/2006/vcard/ns#";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const ORG = "http://www.w3.org/ns/org#";
const TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const ORG_NAME = "http://schema.org/name";

/** Turtle prefixes for a readable profile document. */
export const PROFILE_PREFIXES = {
  foaf: FOAF,
  vcard: VCARD,
  solid: SOLID,
} as const;

/** The editable profile fields, as the UI works with them (plain strings). */
export interface EditableProfile {
  name: string;
  nickname?: string;
  /** Photo IRI (`vcard:hasPhoto`). */
  photo?: string;
  role?: string;
  organisation?: string;
  pronouns?: string;
  description?: string;
  /** Homepage IRI (`foaf:homepage`). */
  homepage?: string;
}

/**
 * Typed read/write view of the WebID subject in the profile card. Only the
 * editable fields are exposed; everything else on the subject is left alone.
 */
export class ProfileCard extends TermWrapper {
  private terms(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself);
  }

  private displayed(predicate: string, iri = false) {
    return [...this.terms(predicate)].find((term) =>
      iri
        ? term.termType === "NamedNode"
        : term.termType === "Literal" &&
          (term.language || term.datatype.value === "http://www.w3.org/2001/XMLSchema#string"),
    );
  }

  /** Edit just the displayed value. Other languages and other term kinds stay in the card. */
  private replace(predicate: string, value: string | undefined, iri = false) {
    const previous = this.displayed(predicate, iri);
    if (previous?.value === value) return;
    const terms = this.terms(predicate);
    if (previous) terms.delete(previous);
    if (value !== undefined) {
      const language = previous?.termType === "Literal" ? previous.language : undefined;
      terms.add(iri ? DataFactory.namedNode(value) : DataFactory.literal(value, language || undefined));
    }
  }

  get vcardFn(): string | undefined {
    return this.displayed(`${VCARD}fn`)?.value;
  }
  set vcardFn(v: string | undefined) {
    this.replace(`${VCARD}fn`, v);
  }
  get foafName(): string | undefined {
    return this.displayed(`${FOAF}name`)?.value;
  }
  set foafName(v: string | undefined) {
    this.replace(`${FOAF}name`, v);
  }
  get nickname(): string | undefined {
    return this.displayed(`${VCARD}nickname`)?.value ?? this.displayed(`${FOAF}nick`)?.value;
  }
  set nickname(v: string | undefined) {
    const old = this.displayed(`${FOAF}nick`)?.value;
    if (!old || old === this.nickname) this.replace(`${FOAF}nick`, v);
    this.replace(`${VCARD}nickname`, v);
  }
  get photo(): string | undefined {
    return this.displayed(`${VCARD}hasPhoto`, true)?.value;
  }
  set photo(v: string | undefined) {
    this.replace(`${VCARD}hasPhoto`, v, true);
  }
  get role(): string | undefined {
    return this.displayed(`${VCARD}role`)?.value;
  }
  set role(v: string | undefined) {
    this.replace(`${VCARD}role`, v);
  }
  get organisation(): string | undefined {
    return this.displayed(`${VCARD}organization-name`)?.value;
  }
  set organisation(v: string | undefined) {
    this.replace(`${VCARD}organization-name`, v);
  }

  get employment() {
    const jobs = currentProfileJobs(this.value, this.dataset);
    const job = jobs[0];
    return {
      job, multiple: jobs.length > 1,
      role: job?.role ?? job?.title ?? this.role,
      organisation: job?.organizationName ?? this.organisation,
    };
  }

  /** Resume uses an inverse membership. Friends reads the direct fields. */
  editEmployment(edit: EditableProfile) {
    const old = this.employment;
    const role = "role" in edit ? clean(edit.role) : old.role;
    const organisation = "organisation" in edit ? clean(edit.organisation) : old.organisation;
    const changeRole = role !== clean(old.role);
    const changeOrg = organisation !== clean(old.organisation);
    if (!changeRole && !changeOrg) return;

    const { job } = old;
    const doc = profileDocUrl(this.value);
    const local = (term: Term) =>
      term.termType === "BlankNode" ||
      (term.termType === "NamedNode" && term.value.startsWith(`${doc}#`) && term.value !== this.value);
    const ambiguous = () => {
      throw new Error("This job has other links. Edit it in SolidOS.");
    };
    if (old.multiple || (job && !local(job.membership))) ambiguous();
    const newNode = () => DataFactory.namedNode(`${doc}#id-${crypto.randomUUID()}`);
    const entry = new ProfileCard(job?.membership ?? newNode(), this.dataset, DataFactory);
    const members = entry.terms(`${ORG}member`);
    if (job && members.size !== 1) ambiguous();
    const employers = entry.terms(`${ORG}organization`);
    const employer = new ProfileCard(job?.organization ?? newNode(), this.dataset, DataFactory);
    if (changeOrg && employers.size && (
      employers.size !== 1 || !job?.organization || !local(job.organization) ||
      this.dataset.match(null, null, job.organization).size !== 1 ||
      employer.terms(`${SOLID}publicId`).size
    )) ambiguous();

    if (!job && role) {
      members.add(DataFactory.namedNode(this.value));
      entry.terms(TYPE).add(DataFactory.namedNode(`${SOLID}CurrentRole`));
    }
    if (changeRole || !job) entry.role = role;
    if ((changeOrg || !job) && (job || role)) {
      if (!employers.size && organisation) {
        employers.add(employer as Term);
        employer.terms(TYPE).add(DataFactory.namedNode(`${VCARD}Organization`));
      }
      employer.replace(ORG_NAME, organisation);
    }
    if (changeRole && (!job || this.role === old.role)) this.role = role;
    if (changeOrg && (!job || this.organisation === old.organisation)) this.organisation = organisation;
  }
  get pronouns(): string | undefined {
    const subject = this.displayed(`${SOLID}preferredSubjectPronoun`)?.value;
    const object = this.displayed(`${SOLID}preferredObjectPronoun`)?.value;
    const original = this.displayed(`${SOLID}preferredPronouns`)?.value;
    if (!subject) return original;
    const parts = original?.split("/").map(clean);
    if (parts && parts.length > 2 && parts[0] === subject && parts[1] === object) return original;
    return object ? `${subject}/${object}` : subject;
  }
  set pronouns(v: string | undefined) {
    const [subject, object] = v?.split("/").map(clean) ?? [];
    this.replace(`${SOLID}preferredSubjectPronoun`, subject);
    this.replace(`${SOLID}preferredObjectPronoun`, object);
    this.replace(`${SOLID}preferredPronouns`, v);
  }
  get description(): string | undefined {
    return this.displayed(`${VCARD}note`)?.value;
  }
  set description(v: string | undefined) {
    this.replace(`${VCARD}note`, v);
  }
  get homepage(): string | undefined {
    return this.displayed(`${FOAF}homepage`, true)?.value;
  }
  set homepage(v: string | undefined) {
    this.replace(`${FOAF}homepage`, v, true);
  }
}

/** Trim to `undefined` so empty form fields clear the triple rather than writing "". */
function clean(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

/** The profile *document* URL a WebID lives in (fragment stripped). */
export function profileDocUrl(webId: string): string {
  const u = new URL(webId);
  u.hash = "";
  return u.toString();
}

/** Read the editable fields off an already-parsed profile dataset (pure). */
export function readEditableProfile(
  webId: string,
  dataset: DatasetCore,
): EditableProfile {
  const card = new ProfileCard(webId, dataset, DataFactory);
  const { role, organisation } = card.employment;
  // Name display follows the read fallback chain (vcard:fn → foaf:name) so the
  // form is pre-filled even on a card that only carries one of them.
  return {
    name: card.vcardFn ?? card.foafName ?? "",
    nickname: card.nickname,
    photo: card.photo,
    role,
    organisation,
    pronouns: card.pronouns,
    description: card.description,
    homepage: card.homepage,
  };
}

/**
 * Apply the editable fields onto the WebID subject of a profile dataset,
 * in place. Omitted fields are left as they are. Empty fields clear a value.
 * Keep matching name aliases together, preserving distinct names. Pure mutation —
 * the caller owns the I/O.
 */
export function applyEditableProfile(
  webId: string,
  dataset: DatasetCore,
  edit: EditableProfile,
): void {
  const card = new ProfileCard(webId, dataset, DataFactory);
  card.editEmployment(edit);
  const name = clean(edit.name);
  const displayed = card.vcardFn ?? card.foafName;
  if (name !== clean(displayed)) {
    if (!card.foafName || card.foafName === displayed) card.foafName = name;
    card.vcardFn = name;
  }
  for (const field of [
    "nickname", "photo", "pronouns", "description", "homepage",
  ] as const) {
    if (field in edit && clean(card[field]) !== clean(edit[field])) card[field] = clean(edit[field]);
  }
}

/**
 * Fetch the profile card, returning the editable fields + the document URL +
 * ETag (for a later conditional write).
 *
 * @param fetchImpl - test-only override; **omit in production** so the
 *   auth-patched global fetch runs (AGENTS.md §Reading data).
 */
export async function fetchEditableProfile(
  webId: string,
  fetchImpl?: typeof fetch,
): Promise<{ profile: EditableProfile; docUrl: string; etag: string | null }> {
  const docUrl = profileDocUrl(webId);
  const { dataset, etag } = await freshRdf(docUrl, fetchImpl);
  return { profile: readEditableProfile(webId, dataset), docUrl, etag };
}

/**
 * Save edited profile fields back to the card with a read-modify-write that
 * detects concurrent edits.
 *
 * Re-reads the document fresh so the write preserves every triple this app
 * does not own, then conditionally PUTs with `If-Match` set to the **ETag the
 * editor loaded** (`opts.etag`) — NOT the just-re-read ETag. That distinction
 * is what makes a concurrent edit fail: if another client changed the card
 * after this editor opened, the loaded ETag no longer matches the server's and
 * the PUT returns 412 instead of silently clobbering their change. A 412
 * (concurrent edit) or 403 (no write access) surfaces as `ResourceWriteError`
 * with `.status` — the UI re-reads on 412 and explains permissions on 403.
 *
 * When `opts.etag` is absent OR `null` (the card carried no ETag), the
 * re-read ETag is used as a best-effort guard rather than writing
 * unconditionally.
 *
 * @param fetchImpl - test-only override; omit in production.
 */
export async function saveProfile(opts: {
  webId: string;
  edit: EditableProfile;
  /** The ETag from the read the editor was working against (concurrency guard). */
  etag?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{ etag: string | null }> {
  const { webId, edit, fetchImpl } = opts;
  const docUrl = profileDocUrl(webId);
  const { dataset, etag: freshEtag } = await freshRdf(docUrl, fetchImpl);
  const before = [...dataset];
  applyEditableProfile(webId, dataset, edit);
  if (before.length === dataset.size && before.every((quad) => dataset.has(quad)))
    return { etag: freshEtag };
  return writeProfileCard(docUrl, dataset, opts.etag ?? freshEtag, fetchImpl);
}

/** A card can also contain other people's data or linked lists. Never flatten a named graph. */
export function writeProfileCard(
  docUrl: string,
  dataset: DatasetCore,
  etag: string | null,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ etag: string | null }> {
  if (!isStrongEtag(etag)) throw new Error("The profile has no version. Reload and try again.");
  if ([...dataset].some((quad) => quad.graph.termType !== "DefaultGraph"))
    throw new Error("This profile contains named graphs. It cannot be saved as Turtle.");
  return writeResource(docUrl, dataset, {
    etag,
    fetchImpl: (input, init) => fetchImpl(input, { ...init, redirect: "error" }),
    prefixes: PROFILE_PREFIXES,
  });
}
