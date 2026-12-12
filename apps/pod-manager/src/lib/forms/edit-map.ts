// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
/**
 * Per-typed-view edit maps (Wave 5 §1). For each #61 typed view
 * (contacts/music/photo/event/bookmark) this declares the field→predicate
 * bindings that make its extracted fields editable IN PLACE. Each map mirrors
 * exactly the predicates the matching extractor reads (so what you see is what
 * you edit) and the shapes the first-party stores write
 * (`contacts.ts`, `vocab.ts`) — keeping a round-trip re-readable by the same
 * extractor and by other Solid apps.
 *
 * The maps are keyed by the typed-viewer `id` (the same ids the registry uses),
 * so the editable-card wrapper can look up "how do I edit a <contacts> subject"
 * with one call. Pure + node-testable; the writer (`subject-edit.ts`) turns a
 * field + value into quads, and `EditableField` renders the widget.
 *
 * Scheme note: extractors accept both `https://schema.org/` and the legacy
 * `http://` form for *reading*, but on WRITE we always emit the `https://`
 * canonical predicate (matching `vocab.ts` `SCHEMA`), so edits converge the data
 * onto one vocabulary without disturbing the rest of the document.
 */
import {
  VCARD_FN,
  VCARD_HAS_EMAIL,
  VCARD_HAS_TELEPHONE,
  VCARD_NOTE,
  VCARD_ORGANIZATION_NAME,
} from "@jeswr/solid-task-model";
import { SCHEMA } from "../integrations/core/vocab.js";
import { type FieldSpec, normaliseField } from "./field-types.js";

const BOOKMARK = "http://www.w3.org/2002/01/bookmark#";
const DCT = "http://purl.org/dc/terms/";

/** Common literal binding for the contact editor and the other typed forms. */
function literalField(
  label: string,
  predicate: string,
  options: Partial<Pick<FieldSpec, "kind" | "required" | "hint">> = {},
): FieldSpec {
  return normaliseField({ label, predicate, kind: "text", mode: "literal", ...options });
}

/** Contacts (`vcard:Individual`) — mirrors `contacts.ts` + `contacts-view.ts`. */
export const CONTACT_FIELDS: readonly FieldSpec[] = [
  literalField("Name", VCARD_FN, { required: true }),
  literalField("Organization", VCARD_ORGANIZATION_NAME),
  normaliseField({ label: "Email", predicate: VCARD_HAS_EMAIL, kind: "email", mode: "mailto" }),
  normaliseField({ label: "Phone", predicate: VCARD_HAS_TELEPHONE, kind: "tel", mode: "tel" }),
  literalField("Note", VCARD_NOTE, { kind: "textarea" }),
];

/** Music (`schema:MusicRecording`) — mirrors `music-view.ts` + `vocab.ts`. */
export const MUSIC_FIELDS: readonly FieldSpec[] = [
  literalField("Title", `${SCHEMA}name`, { required: true }),
  literalField("Artist", `${SCHEMA}byArtist`),
  literalField("Album", `${SCHEMA}inAlbum`),
  literalField("Duration", `${SCHEMA}duration`, { hint: "ISO-8601, e.g. PT3M33S" }),
];

/** Photo (`schema:ImageObject`) — mirrors `photo-view.ts` + `vocab.ts`. */
export const PHOTO_FIELDS: readonly FieldSpec[] = [
  literalField("Title", `${SCHEMA}name`),
  normaliseField({ label: "Image URL", predicate: `${SCHEMA}contentUrl`, kind: "url", mode: "iri" }),
  literalField("Width", `${SCHEMA}width`, { kind: "number" }),
  literalField("Height", `${SCHEMA}height`, { kind: "number" }),
];

/** Event (`schema:Event`) — mirrors `event-view.ts` + `vocab.ts` (CalendarEvent). */
export const EVENT_FIELDS: readonly FieldSpec[] = [
  literalField("Title", `${SCHEMA}name`, { required: true }),
  literalField("Starts", `${SCHEMA}startDate`, { kind: "datetime" }),
  literalField("Ends", `${SCHEMA}endDate`, { kind: "datetime" }),
  literalField("Location", `${SCHEMA}location`),
  literalField("Description", `${SCHEMA}description`, { kind: "textarea" }),
];

/** Bookmark (`bookmark:Bookmark`) — mirrors `bookmark-view.ts`. */
export const BOOKMARK_FIELDS: readonly FieldSpec[] = [
  literalField("Title", `${DCT}title`, { required: true }),
  normaliseField({ label: "Link", predicate: `${BOOKMARK}recalls`, kind: "url", mode: "iri", required: true }),
];

/** The edit map by typed-viewer id (the keys `registry.tsx` selects on). */
export const EDIT_MAP: Readonly<Record<string, readonly FieldSpec[]>> = {
  contacts: CONTACT_FIELDS,
  music: MUSIC_FIELDS,
  photo: PHOTO_FIELDS,
  event: EVENT_FIELDS,
  bookmark: BOOKMARK_FIELDS,
};

/** The fields for a typed-viewer id, or `undefined` if the view isn't editable. */
export function editFieldsFor(viewerId: string): readonly FieldSpec[] | undefined {
  return EDIT_MAP[viewerId];
}
