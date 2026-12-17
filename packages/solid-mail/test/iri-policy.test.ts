// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// Scheme policy for IRI fields (src/iri.ts): untrusted values never reach a consumer.
import { expect, it } from "vitest";
import {
  type Folder,
  isAddressIri,
  isHttpIri,
  type Message,
  parseMailbox,
  serialiseToTurtle,
  type Thread,
} from "../src/index.js";
import { emptyMailbox } from "./helpers.js";

const DOC = "https://pod.example/mail/all.ttl";
const M = `${DOC}#message`;
const UNSAFE = [
  "javascript:alert(1)",
  "data:text/html,x",
  "file:///etc/passwd",
  "urn:contact:carol",
  "https://user:secret@pod.example/x",
];

async function hostile() {
  const mailbox = await parseMailbox(
    `@prefix schema: <http://schema.org/> . @prefix sioc: <http://rdfs.org/sioc/ns#> .
    <#message> a schema:EmailMessage ;
      schema:sender <javascript:alert(1)> ;
      schema:toRecipient <data:text/html,x>, <file:///etc/passwd>, <mailto:bob@example.org> ;
      schema:ccRecipient <javascript:alert(2)>, <https://carol.example/#me> ;
      schema:bccRecipient <urn:contact:dave> ;
      schema:messageAttachment <javascript:alert(3)>, <mailto:x@example.org>, <https://pod.example/a.bin> ;
      schema:encoding <file:///etc/passwd> ;
      sioc:has_container <data:text/html,y>, <https://pod.example/mail/inbox.ttl#it> .
    <#thread> a schema:Conversation ; schema:hasPart <javascript:alert(4)>, <${M}> .
    <#folder> a schema:Collection ; schema:hasPart <mailto:x@example.org>, <${M}> .`,
    DOC,
  );
  const message = mailbox.findMessage(M) as Message;
  const thread = mailbox.findThread(`${DOC}#thread`) as Thread;
  const folder = mailbox.findFolder(`${DOC}#folder`) as Folder;
  return { mailbox, message, thread, folder };
}

it("classifies schemes", () => {
  for (const value of UNSAFE) expect(isAddressIri(value)).toBe(false);
  for (const value of [...UNSAFE, "mailto:bob@example.org", "relative", " https://a.example/", 5])
    expect(isHttpIri(value)).toBe(false);
  expect(isHttpIri("HTTP://Pod.Example/a")).toBe(true);
  expect(isAddressIri("https://alice.example/#me")).toBe(true);
  expect(isAddressIri("mailto:bob@example.org")).toBe(true);
});

it("hides javascript:, data:, file:, urn: and credentialed IRIs on read", async () => {
  const { mailbox, message, thread, folder } = await hostile();
  const before = mailbox.size;
  expect(message.sender).toBeUndefined();
  expect([...message.to]).toEqual(["mailto:bob@example.org"]);
  expect(message.to.size).toBe(1);
  expect(message.to.has("data:text/html,x")).toBe(false);
  expect(message.to.has("mailto:bob@example.org")).toBe(true);
  expect([...message.cc]).toEqual(["https://carol.example/#me"]);
  expect([...message.bcc]).toEqual([]);
  expect([...message.attachments]).toEqual(["https://pod.example/a.bin"]);
  expect(message.encoding).toBeUndefined();
  expect([...message.folderIris.keys()]).toEqual(["https://pod.example/mail/inbox.ttl#it"]);
  expect([...message.folderIris.values()]).toEqual(["https://pod.example/mail/inbox.ttl#it"]);
  expect([...message.folderIris.entries()]).toEqual([
    ["https://pod.example/mail/inbox.ttl#it", "https://pod.example/mail/inbox.ttl#it"],
  ]);
  const seen: string[] = [];
  thread.messageIris.forEach((value) => {
    seen.push(value);
  });
  expect(seen).toEqual([M]);
  expect(thread.size).toBe(1);
  expect(folder.size).toBe(1);
  expect(folder.has("mailto:x@example.org")).toBe(false);
  expect(Object.prototype.toString.call(folder.messageIris)).toBe("[object Set]");
  // Reads never mutate: the unreadable terms stay in the document.
  expect(mailbox.size).toBe(before);
  expect(serialiseToTurtle(mailbox)).toContain("javascript:alert(1)");
});

it("hides a disallowed scalar link", async () => {
  const mailbox = await parseMailbox(
    `@prefix schema: <http://schema.org/> . @prefix sioc: <http://rdfs.org/sioc/ns#> .
    <#message> a schema:EmailMessage ; schema:isPartOf <javascript:alert(1)> ;
      schema:replyToUrl <urn:mid:1> .`,
    DOC,
  );
  const message = mailbox.findMessage(M) as Message;
  expect(message.partOfThread).toBeUndefined();
  expect(message.inReplyTo).toBeUndefined();
});

it("refuses to write a disallowed scheme and leaves the stored value alone", () => {
  const mailbox = emptyMailbox();
  const message = mailbox.createMessage(M);
  const thread = mailbox.createThread(`${DOC}#thread`);
  const folder = mailbox.createFolder(`${DOC}#folder`);
  message.sender = "mailto:alice@example.org";
  message.encoding = "https://pod.example/mail/1.eml";
  const before = mailbox.size;
  for (const value of UNSAFE) {
    expect(() => {
      message.sender = value;
    }).toThrow(TypeError);
    expect(() => message.to.add(value)).toThrow(TypeError);
    expect(() => message.cc.add(value)).toThrow(TypeError);
    expect(() => message.bcc.add(value)).toThrow(TypeError);
    for (const set of [message.attachments, message.folderIris, thread.messageIris])
      expect(() => set.add(value)).toThrow(TypeError);
    expect(() => folder.addMessage(value)).toThrow(TypeError);
    for (const field of ["encoding", "partOfThread", "inReplyTo"] as const)
      expect(() => {
        message[field] = value;
      }).toThrow(TypeError);
  }
  for (const field of ["encoding", "partOfThread", "inReplyTo"] as const)
    expect(() => {
      message[field] = "mailto:bob@example.org";
    }).toThrow("refuses this IRI scheme");
  expect(mailbox.size).toBe(before);
  expect(message.sender).toBe("mailto:alice@example.org");
  expect(message.encoding).toBe("https://pod.example/mail/1.eml");
  // Malformed values keep the generated behaviour: a set ignores them.
  const recipients = message.to;
  expect(recipients.add("relative")).toBe(recipients);
  expect(message.to.size).toBe(0);
  message.sender = undefined;
  expect(message.sender).toBeUndefined();
});

it("still lets a caller remove a member it cannot read", async () => {
  const { message, thread } = await hostile();
  expect(message.to.delete("data:text/html,x")).toBe(true);
  expect(serialiseToTurtle(message.dataset)).not.toContain("data:text/html,x");
  thread.messageIris.clear();
  expect(serialiseToTurtle(thread.dataset)).not.toContain("javascript:alert(4)");
});

it("gives IRI sets a real Set view whose ES2025 methods see only accepted members (sdk-followups C-8)", async () => {
  const { message } = await hostile();
  const to = message.to;
  expect(to).toBeInstanceOf(Set);
  expect(Object.prototype.toString.call(to)).toBe("[object Set]");
  // Native set methods are called by name: this package compiles against an older lib.
  type Es2025 = Record<string, (other: ReadonlySet<string>) => unknown>;
  const call = (set: Set<string>, method: string, other: ReadonlySet<string>) =>
    (set as unknown as Es2025)[method]?.call(set, other);
  const other = new Set(["mailto:carol@example.org", "file:///etc/passwd"]);
  expect([...(call(to, "union", other) as Set<string>)].sort()).toEqual([
    "file:///etc/passwd",
    "mailto:bob@example.org",
    "mailto:carol@example.org",
  ]);
  expect([...(call(to, "intersection", other) as Set<string>)]).toEqual([]);
  expect([...(call(to, "difference", other) as Set<string>)]).toEqual(["mailto:bob@example.org"]);
  expect([
    ...(call(to, "symmetricDifference", new Set(["mailto:bob@example.org"])) as Set<string>),
  ]).toEqual([]);
  expect(call(to, "isSubsetOf", new Set(["mailto:bob@example.org"]))).toBe(true);
  expect(call(to, "isSupersetOf", new Set(["data:text/html,x"]))).toBe(false);
  expect(call(to, "isDisjointFrom", new Set(["file:///etc/passwd"]))).toBe(true);
  // As the argument of a plain Set, the view answers with its accepted members too.
  const probe = new Set(["data:text/html,x", "mailto:bob@example.org"]);
  expect([...(call(probe, "intersection", to) as Set<string>)]).toEqual(["mailto:bob@example.org"]);
  // The view stays live: a write through it shows in the next native call.
  to.add("mailto:erin@example.org");
  expect(call(to, "isSupersetOf", new Set(["mailto:erin@example.org"]))).toBe(true);
  to.delete("mailto:erin@example.org");
  expect(to.has("mailto:erin@example.org")).toBe(false);
  expect([...to.entries()]).toEqual([["mailto:bob@example.org", "mailto:bob@example.org"]]);
  expect([...to.keys()]).toEqual(["mailto:bob@example.org"]);
  const seen: string[] = [];
  to.forEach((value, key, set) => {
    expect(set).toBe(to);
    seen.push(`${key}=${value}`);
  });
  expect(seen).toEqual(["mailto:bob@example.org=mailto:bob@example.org"]);
});

// Review dec16-L5-pr896-A finding 1: reading one view during its own iteration once
// cleared and refilled the entries under a live native iterator, which then never ended.
it("lets one IRI set view be read, nested and synced during its own iteration", async () => {
  const { message } = await hostile();
  const to = message.to;
  to.add("mailto:erin@example.org");
  const expected = ["mailto:bob@example.org", "mailto:erin@example.org"];
  const limit = 50;
  // size inside for...of
  const sizes: number[] = [];
  for (const _ of to) {
    sizes.push(to.size);
    if (sizes.length > limit) break;
  }
  expect(sizes).toEqual([2, 2]);
  // nested iteration over the same view
  const pairs: string[] = [];
  for (const a of to) {
    for (const b of to) {
      pairs.push(`${a}|${b}`);
      if (pairs.length > limit) break;
    }
    if (pairs.length > limit) break;
  }
  expect(pairs).toHaveLength(4);
  // an ES2025 method (which syncs the view's own entries) and every other read inside
  type Es2025 = Record<string, (other: ReadonlySet<string>) => unknown>;
  const seen: string[] = [];
  for (const value of to.values()) {
    (to as unknown as Es2025).union?.call(to, new Set<string>());
    [...to.keys()];
    [...to.entries()];
    to.forEach(() => {});
    seen.push(value);
    if (seen.length > limit) break;
  }
  expect(seen).toEqual(expected);
  // a partly consumed iterator yields no duplicates after a later read
  const iterator = to[Symbol.iterator]();
  const first = iterator.next().value;
  expect(to.size).toBe(2);
  (to as unknown as Es2025).isSubsetOf?.call(to, new Set(expected));
  expect([first, ...iterator]).toEqual(expected);
  // a member added during iteration is seen by the next read, not the live iterator
  const during: string[] = [];
  for (const value of to) {
    if (during.length === 0) to.add("mailto:frank@example.org");
    during.push(value);
    if (during.length > limit) break;
  }
  expect(during).toEqual(expected);
  expect(to.size).toBe(3);
});
