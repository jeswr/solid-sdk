// AUTHORED-BY Claude Fable 5.2
/** Markup writer refusals and bookkeeping edges: provider identity fallbacks, a full source
 * inventory, an item the Pod refuses as too large, prune candidates that must be kept and
 * bounded cleanup. All data is synthetic (reserved example.test domains). */
import type { DatasetCore } from "@rdfjs/types";
import { Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { jsonLdFixture } from "../../test-support/markup-fixtures.js";
import type { NormalisedDoc } from "../core/types.js";
import { RDF } from "./constants.js";
import { MailMarkupResource } from "./markup-vocab.js";
import {
  createMailMarkupWriter,
  removeMailMarkupResources,
  rescanMailMarkup,
} from "./markup-writer.js";
import { accountRoot, messageSlug } from "./paths.js";
import { MAIL_CLASSES, MailMessage } from "./vocab.js";

const account = "v@example.test";
const ROOT = "https://pod.example.test/integrations/markup/";
const DIR = accountRoot(account);
const message = (id: string) => `${ROOT}${messageSlug(account, id)}#it`;
const key = (char: string) => `${char.repeat(64)}.ttl`;

/** In-memory ports: datasets by slug; a container lists its stored children plus `extra`. */
function memoryPorts(extra: Record<string, string[]> = {}) {
  const docs = new Map<string, DatasetCore>();
  const writes: NormalisedDoc[] = [];
  const removed: string[] = [];
  const reads: string[] = [];
  const released: string[] = [];
  let refuse: ((doc: NormalisedDoc) => Error | undefined) | undefined;
  const ctx = {
    resolve: (slug: string) => `${ROOT}${slug}`,
    async read(slug: string): Promise<DatasetCore | undefined> {
      reads.push(slug);
      if (!slug.endsWith("/")) {
        const doc = docs.get(slug);
        return doc && new Store([...doc]);
      }
      const children = [
        ...[...docs.keys()]
          .filter((name) => name.startsWith(slug) && !name.slice(slug.length).includes("/"))
          .map((name) => `${ROOT}${name}`),
        ...(extra[slug] ?? []),
      ];
      if (!children.length) return undefined;
      const listing = new Store();
      const container = new Container(`${ROOT}${slug}`, listing, DataFactory);
      for (const child of children)
        container.contains.add(new Resource(child, listing, DataFactory));
      return listing;
    },
    async write(doc: NormalisedDoc) {
      const error = refuse?.(doc);
      if (error) throw error;
      writes.push(doc);
      docs.set(doc.slug, new Store([...doc.dataset]));
      return { url: `${ROOT}${doc.slug}`, slug: doc.slug, category: doc.category, items: 1 };
    },
    async remove(slug: string) {
      removed.push(slug);
      docs.delete(slug);
    },
    releaseRead: (slug: string) => void released.push(slug),
  };
  /** Store a source EmailMessage, optionally with HTML or an existing cleanup inventory. */
  function seed(id: string, options: { html?: string; inventory?: number } = {}) {
    const dataset = new Store();
    const mail = new MailMessage(message(id), dataset, DataFactory);
    mail.types.add(MAIL_CLASSES.EmailMessage);
    mail.bodyHtml = options.html;
    mail.sender = "mailto:receipts%40example.test";
    const inventory = new MailMarkupResource(message(id), dataset, DataFactory).markupSlugs;
    for (let i = 0; i < (options.inventory ?? 0); i++)
      inventory.add(`${DIR}purchases/${i.toString(16).padStart(64, "0")}.ttl`);
    docs.set(messageSlug(account, id), dataset);
  }
  /** Store a markup resource derived from `sources`. */
  function markup(slug: string, ...sources: string[]) {
    const dataset = new Store();
    const derived = new MailMarkupResource(`${ROOT}${slug}#it`, dataset, DataFactory).derivedFrom;
    for (const source of sources) derived.add(source);
    docs.set(slug, dataset);
  }
  return {
    ctx,
    docs,
    writes,
    removed,
    reads,
    released,
    seed,
    markup,
    refuseWrites(when: typeof refuse) {
      refuse = when;
    },
  };
}
const itemWrites = (writes: readonly NormalisedDoc[]) =>
  writes.filter((doc) => /\/(purchases|trips)\//.test(doc.slug));

describe("provider identity", () => {
  /** The slug an Order with this provider markup is stored under, from a fresh message. */
  async function slugOf(id: string, provider: Record<string, unknown>): Promise<string> {
    const ports = memoryPorts();
    ports.seed(id);
    const [item] = await createMailMarkupWriter(ports.ctx, account).add({
      messageIri: message(id),
      html: jsonLdFixture({ "@type": "Order", orderNumber: "TEST-ORDER-7", ...provider }),
      sender: "receipts@example.test",
    });
    return item?.slug ?? "";
  }
  it("skips a blank provider name and uses the next provider property", async () => {
    const named = await slugOf("one", { seller: "Example Retail" });
    expect(named).toMatch(/purchases\/[a-f0-9]{64}\.ttl$/);
    expect(await slugOf("two", { seller: "   ", merchant: "example  RETAIL" })).toBe(named);
  });
  it("prefers a provider's identifier over its name", async () => {
    const org = (identifier: string, name: string) => ({
      seller: { "@type": "Organization", identifier, name },
    });
    const first = await slugOf("one", org("ORG-1", "Example Retail"));
    expect(await slugOf("two", org("ORG-1", "Renamed Retail"))).toBe(first);
    expect(await slugOf("three", org("ORG-2", "Example Retail"))).not.toBe(first);
  });
  it("never shares a booking identity when the provider node names nothing", async () => {
    const anonymous = { seller: { "@type": "Organization" } };
    const first = await slugOf("one", anonymous);
    expect(first).toMatch(/purchases\/[a-f0-9]{64}\.ttl$/);
    expect(await slugOf("two", anonymous)).not.toBe(first);
  });
});

it("stores an untyped nested node with provenance and no class", async () => {
  const ports = memoryPorts();
  ports.seed("one");
  const [item] = await createMailMarkupWriter(ports.ctx, account).add({
    messageIri: message("one"),
    html: jsonLdFixture({
      "@type": "Order",
      orderNumber: "TEST-ORDER-8",
      seller: "Example Retail",
      broker: { name: "Untyped broker" },
    }),
    sender: "receipts@example.test",
  });
  const stored = ports.docs.get(item?.slug ?? "") as DatasetCore;
  const [linked] = new MailMarkupResource(item?.iri ?? "", stored, DataFactory).links("broker");
  expect(linked).toBe(`${ROOT}${item?.slug}#node-0`);
  const node = new MailMarkupResource(linked as string, stored, DataFactory);
  expect([...node.strings("name")]).toEqual(["Untyped broker"]);
  expect(node.trust).toBe("unverified");
  expect([...node.derivedFrom]).toEqual([message("one")]);
  expect(
    stored.match(DataFactory.namedNode(linked as string), DataFactory.namedNode(`${RDF}type`)).size,
  ).toBe(0);
});

it("refuses new items once the source's cleanup inventory is full", async () => {
  const ports = memoryPorts();
  ports.seed("full", { inventory: 1000 });
  const writer = createMailMarkupWriter(ports.ctx, account);
  const items = await writer.add({
    messageIri: message("full"),
    html: jsonLdFixture({
      "@type": "Order",
      orderNumber: "TEST-ORDER-9",
      seller: "Example Retail",
    }),
    sender: "receipts@example.test",
  });
  expect(items).toEqual([]);
  expect(writer.errors).toEqual(["markup-item-budget-exceeded"]);
  expect(ports.writes).toEqual([]);
});

it("skips an item the Pod refuses as too large and still writes the next one", async () => {
  const ports = memoryPorts();
  ports.seed("one");
  let refused = "";
  ports.refuseWrites((doc) => {
    if (refused || !doc.slug.includes("/purchases/")) return undefined;
    refused = doc.slug;
    return Object.assign(new Error("too large"), { name: "DocumentTooLargeError" });
  });
  const writer = createMailMarkupWriter(ports.ctx, account);
  const items = await writer.add({
    messageIri: message("one"),
    html: jsonLdFixture(
      ["TEST-A", "TEST-B"].map((orderNumber) => ({
        "@type": "Order",
        orderNumber,
        seller: "Example Retail",
      })),
    ),
    sender: "receipts@example.test",
  });
  expect(writer.errors).toEqual(["markup-item-too-large"]);
  expect(items).toHaveLength(1);
  expect(items[0]?.slug).not.toBe(refused);
  expect(itemWrites(ports.writes).map((doc) => doc.slug)).toEqual([items[0]?.slug]);
  expect(ports.released).toContain(refused);
});

it("does not spend the item allowance on an item the Pod refuses as too large", async () => {
  const ports = memoryPorts();
  ports.seed("one");
  ports.seed("two");
  let refused = false;
  ports.refuseWrites((doc) => {
    if (refused || !doc.slug.includes("/purchases/")) return undefined;
    refused = true;
    return Object.assign(new Error("too large"), { name: "DocumentTooLargeError" });
  });
  const writer = createMailMarkupWriter(ports.ctx, account, { maxUnverifiedItems: 1 });
  const order = (orderNumber: string) =>
    jsonLdFixture({ "@type": "Order", orderNumber, seller: "Example Retail" });
  expect(
    await writer.add({
      messageIri: message("one"),
      html: order("TEST-REFUSED"),
      sender: "receipts@example.test",
    }),
  ).toEqual([]);
  expect(writer.exhausted).toBe(false);
  // The single-item allowance is still available to the next message.
  const items = await writer.add({
    messageIri: message("two"),
    html: order("TEST-KEPT"),
    sender: "receipts@example.test",
  });
  expect(items).toHaveLength(1);
  expect(writer.errors).toEqual(["markup-item-too-large"]);
  expect(itemWrites(ports.writes)).toHaveLength(1);
  // The allowance is spent once an item is really written.
  ports.seed("three");
  expect(
    await writer.add({
      messageIri: message("three"),
      html: order("TEST-OVER"),
      sender: "receipts@example.test",
    }),
  ).toEqual([]);
  expect(writer.errors).toContain("markup-item-budget-exceeded");
});

describe("stored mail re-scan edges", () => {
  it("reports the writer's error codes with the counts", async () => {
    const ports = memoryPorts();
    ports.seed("one", {
      html: jsonLdFixture({ "@type": "Order", orderNumber: "TEST-ORDER-10", seller: "Example" }),
    });
    expect(await rescanMailMarkup(ports.ctx, account, { maxBytes: 16 })).toEqual({
      messages: 1,
      items: 0,
      errors: ["markup-truncated"],
    });
    expect(itemWrites(ports.writes)).toEqual([]);
  });
  it("refuses to prune or remove without a remove port, before any deletion", async () => {
    const { ctx, reads } = memoryPorts();
    const { remove: _remove, ...readOnly } = ctx;
    await expect(rescanMailMarkup(readOnly, account, { prune: true })).rejects.toThrow(
      "Markup pruning requires ctx.remove",
    );
    reads.length = 0;
    await expect(
      removeMailMarkupResources(readOnly, account, message("one"), [`${DIR}purchases/${key("a")}`]),
    ).rejects.toThrow("Markup removal requires ctx.remove");
    expect(reads).toEqual([]);
  });
  it("prunes only a resource whose single source message is gone", async () => {
    const purchases = `${DIR}purchases/`;
    const ports = memoryPorts({
      // A listing may name a resource outside the container, or one that no longer exists.
      [purchases]: [`https://elsewhere.example.test/${key("9")}`, `${ROOT}${purchases}${key("e")}`],
    });
    ports.seed("kept");
    ports.markup(`${purchases}${key("a")}`, message("gone"));
    ports.markup(`${purchases}${key("b")}`, message("gone"), message("also-gone"));
    ports.markup(`${purchases}${key("c")}`, "https://elsewhere.example.test/messages/x.ttl#it");
    ports.markup(`${purchases}${key("d")}`, message("kept"));
    ports.markup(`${purchases}${key("f")}`);
    const result = await rescanMailMarkup(ports.ctx, account, { prune: true });
    expect(result.pruned).toBe(1);
    expect(ports.removed).toEqual([`${purchases}${key("a")}`]);
    expect(ports.reads).toContain(`${purchases}${key("e")}`);
    expect(ports.reads.some((slug) => slug.includes("elsewhere") || slug.includes(key("9")))).toBe(
      false,
    );
  });
});

describe("markup cleanup for one message", () => {
  it("removes only this message's resources and never reads a foreign slug", async () => {
    const ports = memoryPorts();
    const mine = `${DIR}purchases/${key("a")}`;
    const theirs = `${DIR}trips/${key("b")}`;
    ports.markup(mine, message("one"));
    ports.markup(theirs, message("two"));
    await removeMailMarkupResources(ports.ctx, account, message("one"), [
      mine,
      theirs,
      `mail/other~40example.test/purchases/${key("a")}`,
      `${DIR}messages/one.ttl`,
      `${DIR}purchases/../messages/one.ttl`,
    ]);
    expect(ports.removed).toEqual([mine]);
    expect(ports.reads).toEqual([mine, theirs]);
    expect(ports.released).toEqual([theirs]);
  });
  it("visits at most 1,000 inventory slugs", async () => {
    const ports = memoryPorts();
    const slugs = Array.from(
      { length: 1005 },
      (_, i) => `${DIR}purchases/${i.toString(16).padStart(64, "0")}.ttl`,
    );
    ports.markup(slugs[1004] as string, message("one"));
    await removeMailMarkupResources(ports.ctx, account, message("one"), slugs);
    expect(ports.reads).toHaveLength(1000);
    expect(ports.removed).toEqual([]);
  });
});

it("charges the item allowance of two messages added at once only to the first", async () => {
  const ports = memoryPorts();
  ports.seed("one");
  ports.seed("two");
  // Both messages are admitted while one item is still allowed; the second reads its source
  // only after the first has been written.
  let firstDone: Promise<unknown> = Promise.resolve();
  const read = ports.ctx.read;
  const ctx = {
    ...ports.ctx,
    async read(slug: string) {
      if (slug === messageSlug(account, "two")) await firstDone;
      return read(slug);
    },
  };
  const writer = createMailMarkupWriter(ctx, account, { maxUnverifiedItems: 1 });
  const order = (orderNumber: string) =>
    jsonLdFixture({ "@type": "Order", orderNumber, seller: "Example Retail" });
  const add = (id: string, orderNumber: string) =>
    writer.add({
      messageIri: message(id),
      html: order(orderNumber),
      sender: "receipts@example.test",
    });
  const first = add("one", "TEST-FIRST");
  firstDone = first;
  const second = add("two", "TEST-SECOND");
  expect(await first).toHaveLength(1);
  expect(await second).toEqual([]);
  expect(writer.errors).toEqual(["markup-item-budget-exceeded"]);
  expect(itemWrites(ports.writes)).toHaveLength(1);
});

it("accepts an item up to its size estimate and refuses it whole beyond, wherever it overflows", async () => {
  // Many short values under one subject: the running estimate (which counts the subject for
  // every value) reaches the limit long before the serialized item does. Growing the item one
  // value at a time moves the overflow across a literal, the link to the nested seller and
  // the seller node itself.
  const names = ["name", "description", "url", "image", "orderDate", "orderStatus", "price"];
  const outcome = async (values: number) => {
    const ports = memoryPorts();
    ports.seed("one");
    const writer = createMailMarkupWriter(ports.ctx, account);
    const items = await writer.add({
      messageIri: message("one"),
      html: jsonLdFixture({
        "@type": "Order",
        orderNumber: "TEST-ORDER-SIZE",
        ...Object.fromEntries(
          names.map((name, at) => [
            name,
            Array.from({ length: Math.max(0, Math.min(64, values - at * 64)) }, (_, i) => `v${i}`),
          ]),
        ),
        seller: { name: "Example Retail" },
      }),
      sender: "receipts@example.test",
    });
    expect(itemWrites(ports.writes)).toHaveLength(items.length);
    expect(writer.errors).toEqual(items.length ? [] : ["markup-item-too-large"]);
    return items.length;
  };
  const written: number[] = [];
  for (let values = 200; values <= names.length * 64; values++) written.push(await outcome(values));
  // One threshold: every smaller item is stored, every larger one refused.
  const firstRefused = written.indexOf(0);
  expect(firstRefused).toBeGreaterThan(0);
  expect(written.slice(0, firstRefused).every((count) => count === 1)).toBe(true);
  expect(written.slice(firstRefused).every((count) => count === 0)).toBe(true);
});

it("refuses an item of more than 256 nodes even where short pod URLs keep its size estimate low", async () => {
  // A host whose documents resolve to short IRIs: the per-node size estimate no longer
  // reaches its limit before the node cap does.
  const outcome = async (nested: number) => {
    const ports = memoryPorts();
    const short = new Map<string, string>();
    const ctx = {
      ...ports.ctx,
      resolve(slug: string) {
        if (!/\/(purchases|trips)\/[a-f0-9]{64}\.ttl$/.test(slug)) return `a:${slug}`;
        if (!short.has(slug)) short.set(slug, `i:${short.size}`);
        return short.get(slug) as string;
      },
    };
    const source = `a:${messageSlug(account, "one")}#it`;
    const dataset = new Store();
    new MailMessage(source, dataset, DataFactory).types.add(MAIL_CLASSES.EmailMessage);
    ports.docs.set(messageSlug(account, "one"), dataset);
    const writer = createMailMarkupWriter(ctx, account);
    const children = Array.from({ length: nested }, () => ({}));
    const items = await writer.add({
      messageIri: source,
      html: jsonLdFixture({
        "@type": "Order",
        orderNumber: "TEST-ORDER-NODES",
        orderedItem: children.slice(0, 64),
        acceptedOffer: children.slice(64, 128),
        offers: children.slice(128, 192),
        itemOffered: children.slice(192, 256),
      }),
      sender: "receipts@example.test",
    });
    expect(itemWrites(ports.writes)).toHaveLength(items.length);
    return { items: items.length, errors: writer.errors };
  };
  // The root and 255 nested nodes are 256 nodes; one more is over the cap.
  expect(await outcome(255)).toEqual({ items: 1, errors: [] });
  expect(await outcome(256)).toEqual({ items: 0, errors: ["markup-item-too-large"] });
});

describe("unverified booking provenance", () => {
  const source = (id: string) => ({
    messageIri: message(id),
    html: jsonLdFixture({ "@type": "Order", orderNumber: "TEST-42", seller: "Shop", name: id }),
    sender: "receipts@example.test",
  });
  it.each([
    true,
    false,
  ])("recovers after an interrupted item PUT (other message arrived=%s)", async (intervened) => {
    const ports = memoryPorts();
    ports.seed("one");
    ports.seed("two");
    const first = createMailMarkupWriter(ports.ctx, account);
    ports.refuseWrites((doc) =>
      doc.slug.includes("/purchases/") ? new Error("interrupted") : undefined,
    );
    expect(await first.add(source("one"))).toEqual([]);
    expect(first.errors).toEqual(["markup-write-failed"]);
    expect(ports.writes.map((doc) => doc.slug)).toEqual([messageSlug(account, "one")]);
    const inventory = new MailMarkupResource(
      message("one"),
      ports.writes[0]?.dataset as DatasetCore,
      DataFactory,
    ).markupSlugs;
    expect(inventory.size).toBe(1);
    const [slug] = [...inventory];
    if (!slug) throw new Error("Missing inventory");
    ports.refuseWrites(undefined);
    if (intervened)
      expect(await createMailMarkupWriter(ports.ctx, account).add(source("two"))).toHaveLength(1);
    ports.writes.length = 0;
    const replay = createMailMarkupWriter(ports.ctx, account, { maxTotalWrites: 1 });
    expect(await replay.add(source("one"))).toHaveLength(intervened ? 0 : 1);
    expect(ports.writes.map((doc) => doc.slug)).toEqual(intervened ? [] : [slug]);
    if (intervened) {
      expect(ports.released).toContain(slug);
      await removeMailMarkupResources(ports.ctx, account, message("one"), inventory);
      expect(ports.removed).toEqual([]);
      expect(await replay.add(source("two"))).toHaveLength(1);
    }
    const stored = new MailMarkupResource(
      `${ports.ctx.resolve(slug)}#it`,
      ports.docs.get(slug) as DatasetCore,
      DataFactory,
    );
    expect([...stored.strings("name")]).toEqual([intervened ? "two" : "one"]);
    expect([...stored.derivedFrom]).toEqual([message(intervened ? "two" : "one")]);
  });
  it.each([
    "missing",
    "ambiguous",
  ])("retains a booking with %s source evidence on replay and cleanup", async (kind) => {
    const ports = memoryPorts();
    ports.seed("one");
    const writer = createMailMarkupWriter(ports.ctx, account);
    const [item] = await writer.add(source("one"));
    if (!item) throw new Error("Missing booking");
    const stored = new MailMarkupResource(
      item.iri,
      ports.docs.get(item.slug) as DatasetCore,
      DataFactory,
    );
    if (kind === "missing") stored.derivedFrom.clear();
    else stored.derivedFrom.add(message("two"));
    ports.writes.length = 0;
    expect(await writer.add(source("one"))).toEqual([]);
    await removeMailMarkupResources(ports.ctx, account, message("one"), [item.slug]);
    expect(ports.writes).toEqual([]);
    expect(ports.removed).toEqual([]);
  });
});
