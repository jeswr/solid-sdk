// AUTHORED-BY Claude Fable 5.2
/**
 * GPX read as markup, in place: one linear scan over the file's own text that reports where
 * each piece of markup starts and ends. Nothing is copied or rewritten, so reading a file
 * costs no memory beyond the file (plus the few short strings in flight for one tag), and the
 * track and point caps stop the work as it goes.
 *
 * This is not a validating parser. It knows exactly enough XML that text which is not an
 * element can never be read as one: comments, CDATA sections, processing instructions, a
 * DOCTYPE with its internal subset, and quoted attribute values. An element's name is compared
 * whole (`<trkö>` is not `<trk>`), and no entity beyond the five predefined ones and character
 * references is ever resolved (`decodeXmlEntities`).
 */
import { decodeXmlEntities, parseAttrs, type XmlAttrs } from "../core/mini-xml.js";

/** What the scanner stopped at. */
export const GpxToken = {
  /** The end of the file: no markup is left. */
  End: 0,
  /** A start tag (or an empty-element tag: see `selfClosing`). */
  Start: 1,
  /** An end tag. */
  Close: 2,
  /** A comment, processing instruction or declaration: nothing in it is content. */
  Hidden: 3,
  /** A CDATA section: its content is text, never markup. */
  Cdata: 4,
  /** A `<` that starts no markup. */
  Stray: 5,
  /**
   * Markup that never ends: a comment, CDATA section, processing instruction, declaration or
   * tag with no close, or a tag with a `<` in it outside a quoted value (the start of other
   * markup inside an unfinished tag). Nothing after its `<` can be read.
   */
  Broken: 6,
} as const;
export type GpxTokenKind = (typeof GpxToken)[keyof typeof GpxToken];

const BANG = 33;
const QUOTE = 34;
const APOSTROPHE = 39;
const SLASH = 47;
const LESS = 60;
const GREATER = 62;
const QUERY = 63;
const BRACKET_OPEN = 91;
const BRACKET_CLOSE = 93;
const CDATA_OPEN = "<![CDATA[".length;
const CDATA_CLOSE = "]]>".length;

/**
 * Whether a character can start an element name. XML's NameStartChar is a letter, `_` or `:`
 * and most of the non-ASCII range; every non-ASCII character is accepted here, so a name that
 * starts with one is still read as a tag and its attribute values stay hidden.
 */
function startsName(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 58 || c >= 128;
}
/** Whether a character ends an element name: XML white space, `/` or `>`. */
function endsName(c: number): boolean {
  return c === GREATER || c === SLASH || c === 32 || c === 9 || c === 10 || c === 13;
}

/**
 * Index of the `>` that ends the declaration (`<!DOCTYPE …>`) whose text starts at `from`, or
 * -1 when it never ends. A `>` inside a quoted literal, a comment, a processing instruction or
 * the `[…]` internal subset does not end it, and neither a quote nor a `]` inside a comment or
 * processing instruction counts.
 */
function declarationEnd(xml: string, from: number): number {
  let depth = 0;
  for (let i = from; i < xml.length; i++) {
    const c = xml.charCodeAt(i);
    if (c === QUOTE || c === APOSTROPHE) {
      i = xml.indexOf(c === QUOTE ? '"' : "'", i + 1);
      if (i < 0) return -1;
    } else if (c === LESS) {
      const comment = xml.startsWith("!--", i + 1);
      if (comment || xml.charCodeAt(i + 1) === QUERY) {
        i = comment ? xml.indexOf("-->", i + 4) : xml.indexOf("?>", i + 2);
        if (i < 0) return -1;
        i += comment ? 2 : 1;
      }
    } else if (c === BRACKET_OPEN) depth++;
    else if (c === BRACKET_CLOSE) depth--;
    else if (c === GREATER && depth <= 0) return i;
  }
  return -1;
}

/**
 * Steps through the markup of a GPX file. After `next()`, `start` and `end` bound the token in
 * `xml`; the text between two tokens is the gap between one's `end` and the next one's `start`.
 * Every step moves forward, and each character is looked at a bounded number of times.
 */
export class GpxScanner {
  /** Offset of the token's `<` (the file length at `End`). */
  start = 0;
  /** Offset just past the token (the file length at `End` and `Broken`). */
  end = 0;
  /** For a tag: its name as written. */
  raw = "";
  /**
   * For a tag: its GPX name. A file whose root is `<prefix:gpx>` writes its GPX elements with
   * that prefix, which is dropped here; an element under any other prefix keeps its full name
   * and so is never a GPX element.
   */
  name = "";
  /** For a start tag: whether it is an empty-element tag (`<trkpt …/>`). */
  selfClosing = false;
  /** For a tag: offset just past its name, where its attributes start. */
  attrs = 0;
  /**
   * A quoted attribute value held the start or end of a track or track point (`<trk>`,
   * `</trkpt>`, with the root's prefix or none). XML allows no `<` in an attribute value, so
   * a well-formed file never sets this: it means a quote opened by mistake paired with a
   * later one and took the elements between them for a value (or that the file wrote a track
   * into an attribute). They are not read, as before; this records that they were there.
   */
  swallowed = false;
  /** The root's GPX prefix with its colon, `""` for none; unset before the first start tag. */
  private prefix: string | undefined;
  /** Offset of the first `<` at or after the last place `lessFrom` looked (the length for none). */
  private less = -1;

  constructor(readonly xml: string) {}

  next(): GpxTokenKind {
    const { xml } = this;
    const at = xml.indexOf("<", this.end);
    if (at < 0) {
      this.start = xml.length;
      this.end = xml.length;
      return GpxToken.End;
    }
    this.start = at;
    const c = xml.charCodeAt(at + 1);
    if (c === QUERY) return this.hidden(GpxToken.Hidden, xml.indexOf("?>", at + 2), 2);
    if (c !== BANG) return this.tag(at);
    if (xml.startsWith("--", at + 2))
      return this.hidden(GpxToken.Hidden, xml.indexOf("-->", at + 4), 3);
    if (xml.startsWith("[CDATA[", at + 2))
      return this.hidden(GpxToken.Cdata, xml.indexOf("]]>", at + CDATA_OPEN), CDATA_CLOSE);
    return this.hidden(GpxToken.Hidden, declarationEnd(xml, at + 2), 1);
  }

  /** The text of the CDATA section the scanner is at. */
  cdata(): string {
    return this.xml.slice(this.start + CDATA_OPEN, this.end - CDATA_CLOSE);
  }

  private hidden(kind: GpxTokenKind, close: number, width: number): GpxTokenKind {
    if (close < 0) return this.broken();
    this.end = close + width;
    return kind;
  }

  private broken(): GpxTokenKind {
    this.end = this.xml.length;
    return GpxToken.Broken;
  }

  private tag(at: number): GpxTokenKind {
    const { xml } = this;
    const length = xml.length;
    let i = at + 1;
    const closing = xml.charCodeAt(i) === SLASH;
    if (closing) i++;
    if (!startsName(xml.charCodeAt(i))) {
      this.end = at + 1;
      return GpxToken.Stray;
    }
    const nameStart = i;
    // A "<" before the tag's ">" (outside a quoted attribute value) means the tag was never
    // finished: another piece of markup starts inside it.
    for (; i < length; i++) {
      const c = xml.charCodeAt(i);
      if (endsName(c)) break;
      if (c === LESS) return this.broken();
    }
    const nameEnd = i;
    const raw = xml.slice(nameStart, nameEnd);
    if (!closing && this.prefix === undefined) {
      // The first start tag is the root: only it can bind the GPX prefix.
      const colon = raw.indexOf(":") + 1;
      this.prefix = raw.slice(colon) === "gpx" ? raw.slice(0, colon) : "";
    }
    // The tag ends at the first ">" outside a quoted attribute value.
    for (; i < length; i++) {
      const c = xml.charCodeAt(i);
      if (c === GREATER) break;
      if (c === LESS) return this.broken();
      if (c === QUOTE || c === APOSTROPHE) {
        const close = xml.indexOf(c === QUOTE ? '"' : "'", i + 1);
        if (close < 0) return this.broken();
        if (!this.swallowed) this.swallowed = this.holdsTrack(i + 1, close);
        i = close;
      }
    }
    if (i >= length) return this.broken();
    this.raw = raw;
    this.attrs = nameEnd;
    this.end = i + 1;
    this.name = this.prefix && raw.startsWith(this.prefix) ? raw.slice(this.prefix.length) : raw;
    if (closing) return GpxToken.Close;
    this.selfClosing = xml.charCodeAt(i - 1) === SLASH;
    return GpxToken.Start;
  }

  /**
   * Whether the quoted value `[from, to)` holds a `<` that starts or ends a track or a track
   * point: `<`, an optional `/`, the root's prefix or none, `trk` or `trkpt`, then the end of a
   * name. Every `<` of the value is looked at once.
   */
  private holdsTrack(from: number, to: number): boolean {
    const { xml } = this;
    for (let at = this.lessFrom(from); at < to; at = this.lessFrom(at + 1)) {
      let i = xml.charCodeAt(at + 1) === SLASH ? at + 2 : at + 1;
      if (this.prefix && xml.startsWith(this.prefix, i)) i += this.prefix.length;
      if (!xml.startsWith("trk", i)) continue;
      i += xml.startsWith("pt", i + 3) ? 5 : 3;
      if (endsName(xml.charCodeAt(i))) return true;
    }
    return false;
  }

  /**
   * Offset of the first `<` at or after `from` (the file length for none). The answer is kept
   * while it still lies ahead, so a tag of millions of values is searched once, not once per
   * value; `from` never moves back.
   */
  private lessFrom(from: number): number {
    if (this.less < from) {
      const at = this.xml.indexOf("<", from);
      this.less = at < 0 ? this.xml.length : at;
    }
    return this.less;
  }
}

/**
 * Element paths (outermost first) under which a `<time>` is the file's own time. Names are
 * GPX names: the root's namespace prefix, when it has one, is dropped.
 */
const HEADER_TIME_PARENTS = new Set(["", "gpx", "gpx/metadata", "metadata"]);
/**
 * Open elements the header scan follows. A header time sits at depth 1 or 2 and real headers
 * nest a few levels below that (`metadata/author/link/text`); the bound keeps the scan's
 * memory constant however deep a (hostile) file nests.
 */
export const MAX_GPX_HEADER_DEPTH = 32;

/**
 * The file's own time: the text of the first `<time>` that is a child of `<gpx>` (GPX 1.0) or
 * of `<metadata>` (GPX 1.1) and comes before the first track, waypoint or route. `undefined`
 * when there is none, or when that element is empty or holds an element. Comments and
 * processing instructions inside it are dropped, a CDATA section there is text, and its end
 * tag may hold white space (`</time >`), as for a track point's time.
 *
 * The header is read as markup, in one pass. Comments, CDATA sections, processing
 * instructions, declarations (DOCTYPE) and quoted attribute values are skipped, so text inside
 * them is neither a time nor the end of the header. A `<time>` under any other element (a
 * stray `<trkpt>`, `<extensions>`) is not the file's time. The header ends at the first
 * `<trk>`, `<wpt>` or `<rte>` start tag, in any case and with any namespace prefix
 * (`<gpx:trk>`); `<trkpt>`/`<rtept>` are not `<trk>`/`<rte>`, and neither is `<trkö>`. When
 * the root is written with a namespace prefix (`<gpx:gpx>`), `<gpx:metadata>` and `<gpx:time>`
 * are the header's elements, with or without that prefix. An end tag that does not close the
 * open element makes the header unreadable: no time is taken from it, and neither is one from
 * a header that nests more than `MAX_GPX_HEADER_DEPTH` elements or holds markup that never
 * ends. A `<metadata>` after the first track is not schema-valid GPX and is deliberately not
 * supported.
 */
export function gpxHeaderTime(xml: string): string | undefined {
  const scan = new GpxScanner(xml);
  const open: string[] = [];
  /** The GPX names of the open elements, for the header-path check. */
  const path: string[] = [];
  for (;;) {
    const kind = scan.next();
    if (kind === GpxToken.End || kind === GpxToken.Broken) return undefined;
    if (kind === GpxToken.Close) {
      if (open.pop() !== scan.raw) return undefined;
      path.pop();
    } else if (kind === GpxToken.Start) {
      if (/^(?:trk|wpt|rte)$/i.test(scan.raw.slice(scan.raw.indexOf(":") + 1))) return undefined;
      if (scan.selfClosing) continue;
      // Only a short path can match: never join a deep (hostile) one.
      if (scan.name === "time" && path.length <= 2 && HEADER_TIME_PARENTS.has(path.join("/"))) {
        return headerTimeText(scan, kind);
      }
      if (open.length >= MAX_GPX_HEADER_DEPTH) return undefined;
      open.push(scan.raw);
      path.push(scan.name);
    }
  }
}

/**
 * The text of the header `<time>` whose start tag the scanner is at: what a track point's time
 * gets (`GpxLeaf`), with the end tag required. Comments and processing instructions in it are
 * dropped, a CDATA section is its literal text, and its end tag is the start tag's own name
 * (white space before the `>` allowed). `undefined` when the element is empty, holds an
 * element or a stray `<`, is closed by another name, or never ends.
 */
function headerTimeText(scan: GpxScanner, start: GpxTokenKind): string | undefined {
  const raw = scan.raw;
  const leaf = new GpxLeaf("time");
  leaf.feed(scan, start);
  for (;;) {
    const kind = scan.next();
    if (kind === GpxToken.Close && scan.raw === raw) return leaf.close(scan.xml, scan.start);
    if (kind !== GpxToken.Hidden && kind !== GpxToken.Cdata) return undefined;
    leaf.feed(scan, kind);
  }
}

/** Text pieces joined in batches, so a text cut into millions of pieces costs no more than itself. */
const PIECE_BATCH = 1024;

const UNSEEN = 0;
const OPEN = 1;
const DONE = 2;

/**
 * The text of the first element of one GPX name inside a scope (a track, or a track point), at
 * any depth: decoded, trimmed, and `undefined` when the element is absent, empty or holds an
 * element (it is then not a leaf, and no later element of that name is looked at). Comments
 * and processing instructions inside it are dropped and a CDATA section is its literal text.
 */
class GpxLeaf {
  private state = UNSEEN;
  private from = 0;
  private batches: string[] = [];
  private pieces: string[] = [];
  private value: string | undefined;

  constructor(private readonly tag: string) {}

  /** Start over for a new scope. */
  reset(): void {
    this.state = UNSEEN;
    this.value = undefined;
  }

  /** Take in the token the scanner is at, inside the scope. */
  feed(scan: GpxScanner, kind: GpxTokenKind): void {
    if (this.state === DONE) return;
    if (this.state === UNSEEN) {
      if (kind !== GpxToken.Start || scan.name !== this.tag) return;
      this.state = scan.selfClosing ? DONE : OPEN;
      this.from = scan.end;
    } else if (kind === GpxToken.Hidden || kind === GpxToken.Cdata) {
      this.add(decodeXmlEntities(scan.xml.slice(this.from, scan.start)));
      if (kind === GpxToken.Cdata) this.add(scan.cdata());
      this.from = scan.end;
    } else if (kind === GpxToken.Close && scan.name === this.tag) this.finish(scan.xml, scan.start);
    else this.finish(scan.xml, -1); // an element (or a stray "<") inside: not a leaf
  }

  /** The scope ends at offset `at`: the element's text, or `undefined`. */
  close(xml: string, at: number): string | undefined {
    if (this.state === OPEN) this.finish(xml, at);
    return this.value;
  }

  private add(piece: string): void {
    this.pieces.push(piece);
    if (this.pieces.length < PIECE_BATCH) return;
    this.batches.push(this.pieces.join(""));
    this.pieces = [];
  }

  /** The element ends at `at`; a negative `at` discards what was read. */
  private finish(xml: string, at: number): void {
    this.state = DONE;
    if (at >= 0) {
      this.add(decodeXmlEntities(xml.slice(this.from, at)));
      const text = (this.batches.join("") + this.pieces.join("")).trim();
      if (text.length > 0) this.value = text;
    }
    this.batches = [];
    this.pieces = [];
  }
}

/** Tracks read from one file. Later `<trk>` elements are not read. */
export const MAX_GPX_TRACKS = 50;

/** The track point attributes that are read; the rest of a start tag is never kept. */
const POINT_ATTRIBUTES: ReadonlySet<string> = new Set(["lat", "lon"]);

/** Receives what the track reader finds, in document order. */
export interface GpxTrackVisitor {
  /** One track point of the current track: its `lat`/`lon` attributes and its `<time>` text. */
  point(attrs: XmlAttrs, time: string | undefined): void;
  /** The current track ended, after `points` calls to `point` (0 for an empty track). */
  track(name: string | undefined, type: string | undefined, points: number): void;
}

/**
 * Reads the tracks of a GPX file in one pass over its text, without copying it. A track is a
 * `<trk>` element, running to the first `</trk>`; its points are the `<trkpt>` elements inside
 * it, each running to the first `</trkpt>` (elements do not nest inside themselves in GPX, and
 * an element left open ends with its parent or the file). The track's name and type and a
 * point's time are the first `<name>`, `<type>` and `<time>` inside them. Markup inside a
 * comment, CDATA section, processing instruction, DOCTYPE or attribute value is never an
 * element. At most `MAX_GPX_TRACKS` tracks are read, and `maxPoints` points of each track;
 * reading stops at the end of the last track allowed.
 *
 * Returns `false` when the file holds markup that never ends (an unterminated comment, CDATA
 * section, processing instruction, declaration or tag). Nothing after the start of that markup
 * is read; what precedes it is reported as usual, an open track included.
 *
 * Also returns `false` when a quoted attribute value in the part that was read held the start
 * or end of a track or track point (`GpxScanner.swallowed`): a stray quote paired with a later
 * one and hid those elements. Reading goes on after such a value exactly as it did before;
 * only the result says that something was not read.
 */
export function readGpxTracks(xml: string, maxPoints: number, visitor: GpxTrackVisitor): boolean {
  const scan = new GpxScanner(xml);
  const name = new GpxLeaf("name");
  const type = new GpxLeaf("type");
  const time = new GpxLeaf("time");
  let tracks = 0;
  let inTrack = false;
  let points = 0;
  let point: XmlAttrs | undefined;
  const endPoint = (attrs: XmlAttrs, at: number) => {
    visitor.point(attrs, time.close(xml, at));
    point = undefined;
  };
  const endTrack = (at: number) => {
    if (point) endPoint(point, at);
    visitor.track(name.close(xml, at), type.close(xml, at), points);
    inTrack = false;
  };
  for (;;) {
    const kind = scan.next();
    if (kind === GpxToken.End || kind === GpxToken.Broken) {
      if (inTrack) endTrack(scan.start);
      return kind === GpxToken.End && !scan.swallowed;
    }
    const tag = kind === GpxToken.Start || kind === GpxToken.Close ? scan.name : "";
    if (!inTrack) {
      if (kind !== GpxToken.Start || tag !== "trk") continue;
      tracks++;
      inTrack = true;
      points = 0;
      name.reset();
      type.reset();
      if (scan.selfClosing) endTrack(scan.end);
    } else if (kind === GpxToken.Close && tag === "trk") endTrack(scan.start);
    else {
      name.feed(scan, kind);
      type.feed(scan, kind);
      if (point) {
        if (kind === GpxToken.Close && tag === "trkpt") endPoint(point, scan.start);
        else time.feed(scan, kind);
      } else if (kind === GpxToken.Start && tag === "trkpt" && points < maxPoints) {
        points++;
        point = parseAttrs(xml.slice(scan.attrs, scan.end - 1), POINT_ATTRIBUTES);
        time.reset();
        if (scan.selfClosing) endPoint(point, scan.end);
      }
      continue;
    }
    if (!inTrack && tracks >= MAX_GPX_TRACKS) return !scan.swallowed;
  }
}
