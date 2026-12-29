// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2
import { Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { EMAIL_MARKUP_FIXTURES, jsonLdFixture } from "../../test-support/markup-fixtures.js";
import { RunBudgetExceededError } from "../core/budget.js";
import { IntegrationAuthError, PrivateDestinationError } from "../core/errors.js";
import { runImport } from "../core/import-runner.js";
import { createFetchPodWriter, type FetchPodWriterOptions } from "../core/pod-writer.js";
import { Provenance } from "../core/provenance.js";
import {
  createMemoryPod,
  ownerOnlyFixtureChecks,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import type { ImportContext } from "../core/types.js";
import { MARKUP_CLASSES, MARKUP_PREDICATES, MailMarkupResource } from "./markup-vocab.js";
import {
  createMailMarkupWriter,
  type MailMarkupSource,
  rescanMailMarkup,
  type StoredEmailMarkup,
} from "./markup-writer.js";
import { messageSlug } from "./paths.js";
import { MAIL_CLASSES, MailMessage } from "./vocab.js";

const account = "example@example.test";
const ROOT = `${TEST_POD_ROOT}integrations/markup/`;
const message = (id: string) => `${ROOT}${messageSlug(account, id)}#it`;
const date = new Date("2026-01-01T09:00:00Z");
function setup(
  verifyPrivateDestination: FetchPodWriterOptions["verifyPrivateDestination"] = ownerOnlyFixtureChecks.verifyPrivateDestination,
) {
  const pod = createMemoryPod();
  const podWriter = createFetchPodWriter({
    adapterId: "markup",
    webId: TEST_WEBID,
    profileDocumentUrl: TEST_PROFILE_DOC,
    podRoot: TEST_POD_ROOT,
    fetch: pod.fetch,
    ...ownerOnlyFixtureChecks,
    verifyPrivateDestination,
  });
  async function run(callback: (ctx: ImportContext) => Promise<void>, signal?: AbortSignal) {
    return runImport({
      adapter: {
        metadata: {
          id: "markup",
          name: "Markup",
          tier: "C",
          authKind: "export-file",
          scopes: [],
          categories: ["mail"],
          whatYouGet: "",
          requirements: [],
        },
        fixtures: () => [],
        async import(ctx) {
          await callback(ctx);
          return {};
        },
      },
      podWriter,
      mode: "demo",
      signal,
    });
  }
  return { pod, podWriter, run };
}
function source(index = 2, extra: Partial<MailMarkupSource> = {}): MailMarkupSource {
  return {
    messageIri: message("one"),
    html: jsonLdFixture(EMAIL_MARKUP_FIXTURES[index]),
    dateModified: date,
    sender: "receipts@example.test",
    ...extra,
  };
}
/** Store minimal source EmailMessages; markup is written only for a stored source. */
async function seed(ctx: Pick<ImportContext, "write">, ...iris: string[]) {
  for (const iri of iris) {
    const dataset = new Store();
    new MailMessage(iri, dataset, DataFactory).types.add(MAIL_CLASSES.EmailMessage);
    await ctx.write({
      slug: iri.slice(ROOT.length, -"#it".length),
      category: "mail",
      forClass: MAIL_CLASSES.EmailMessage,
      dataset,
    });
  }
}
const resource = (pod: ReturnType<typeof createMemoryPod>, item: StoredEmailMarkup) =>
  new MailMarkupResource(item.iri, pod.dataset(`${ROOT}${item.slug}`), DataFactory);
const markupUrls = (pod: ReturnType<typeof createMemoryPod>) =>
  pod.urls().filter((url) => /\/(purchases|trips)\/.+\.ttl$/.test(url));

describe("MailMarkupWriter persistence", () => {
  it("writes every supported type, nested resources, trust, message provenance and registrations", async () => {
    const { pod, run } = setup();
    await run(async (ctx) => {
      await seed(ctx, ...EMAIL_MARKUP_FIXTURES.map((_, index) => message(String(index))));
      const writer = createMailMarkupWriter(ctx, account);
      for (const [index, fixture] of EMAIL_MARKUP_FIXTURES.entries()) {
        const [result] = await writer.add(source(index, { messageIri: message(String(index)) }));
        expect(result?.type).toBe(fixture["@type"]);
        expect(result?.trust).toBe("unverified");
        expect(result?.slug).toContain(index < 2 ? "/purchases/" : "/trips/");
        const stored = resource(pod, result as StoredEmailMarkup);
        expect(stored.types.has(MARKUP_CLASSES[result?.type ?? "Order"])).toBe(true);
        expect(stored.derivedFrom.has(message(String(index)))).toBe(true);
        expect(stored.dateModified).toEqual(date);
        const childIris = [...stored.links(index === 0 ? "acceptedOffer" : "provider")];
        if (index !== 1) expect(childIris).toHaveLength(1);
      }
    });
    expect(markupUrls(pod)).toHaveLength(9);
    const index = pod.urls().find((url) => url.includes("privateTypeIndex"));
    expect(index).toBeDefined();
    expect(pod.get(index as string)).toContain("purchases/");
    expect(pod.get(index as string)).toContain("trips/");
  });
  it("replays idempotently and applies a newer verified change email to the same reservation", async () => {
    const { pod, run } = setup();
    let first: StoredEmailMarkup;
    await run(async (ctx) => {
      await seed(ctx, message("one"), message("change"));
      [first] = (await createMailMarkupWriter(ctx, account).add(source())) as StoredEmailMarkup[];
    });
    await run(async (ctx) => {
      const [again] = await createMailMarkupWriter(ctx, account).add(source());
      expect(again?.iri).toBe(first.iri);
    });
    const newer = new Date("2026-01-02T09:00:00Z");
    await run(async (ctx) => {
      const [changed] = await createMailMarkupWriter(ctx, account).add(
        source(2, {
          messageIri: message("change"),
          authentication: { dmarc: "pass" },
          dateModified: newer,
          html: jsonLdFixture({
            ...EMAIL_MARKUP_FIXTURES[2],
            reservationStatus: "https://schema.org/ReservationCancelled",
          }),
        }),
      );
      expect(changed?.iri).toBe(first.iri);
      const stored = resource(pod, changed as StoredEmailMarkup);
      expect(stored.dateModified).toEqual(newer);
      expect([...stored.strings("reservationStatus")]).toEqual([
        "https://schema.org/ReservationCancelled",
      ]);
      expect(stored.derivedFrom.has(message("change"))).toBe(true);
      expect(
        new Provenance(changed?.iri as string, stored.dataset, DataFactory).generatedBy.size,
      ).toBe(1);
    });
    await run(async (ctx) => {
      const [older] = await createMailMarkupWriter(ctx, account).add(
        source(2, { authentication: { dmarc: "pass" } }),
      );
      expect(older?.updated).toBe(false);
      expect(resource(pod, older as StoredEmailMarkup).dateModified).toEqual(newer);
    });
    expect(markupUrls(pod)).toHaveLength(1);
  });
  it("separates providers, root types, accounts, and numberless message/index identities", async () => {
    const { pod, run } = setup();
    await run(async (ctx) => {
      await seed(
        ctx,
        message("one"),
        message("two"),
        `${ROOT}${messageSlug("two@example.test", "one")}#it`,
      );
      const writer = createMailMarkupWriter(ctx, account);
      const [one] = await writer.add(source());
      const [other] = await writer.add(
        source(2, {
          html: jsonLdFixture({
            ...EMAIL_MARKUP_FIXTURES[2],
            provider: { "@type": "Organization", name: "Other Air" },
          }),
        }),
      );
      expect(other?.iri).not.toBe(one?.iri);
      const [accountTwo] = await createMailMarkupWriter(ctx, "two@example.test").add(
        source(2, { messageIri: `${ROOT}${messageSlug("two@example.test", "one")}#it` }),
      );
      expect(accountTwo?.iri).not.toBe(one?.iri);
      const html = jsonLdFixture([
        { "@type": "Order", name: "No number" },
        { "@type": "Order", name: "Second" },
      ]);
      const a = await writer.add(source(0, { html }));
      const b = await writer.add(source(0, { html }));
      const c = await writer.add(source(0, { html, messageIri: message("two") }));
      expect(a.map((item) => item.iri)).toEqual(b.map((item) => item.iri));
      expect(a[0]?.iri).not.toBe(a[1]?.iri);
      expect(a[0]?.iri).not.toBe(c[0]?.iri);
    });
    expect(markupUrls(pod)).toHaveLength(7);
  });
  it("marks stored receiver evidence verified and prevents an unverified change from replacing it", async () => {
    const { pod, run } = setup();
    await run(async (ctx) => {
      await seed(ctx, message("one"), message("spoof"));
      const writer = createMailMarkupWriter(ctx, account);
      const [verified] = await writer.add(source(2, { authentication: { dmarc: "pass" } }));
      expect(resource(pod, verified as StoredEmailMarkup).trust).toBe("verified");
      const [unverified] = await writer.add(
        source(2, { messageIri: message("spoof"), dateModified: new Date("2026-01-03T00:00:00Z") }),
      );
      expect(unverified).toBeUndefined();
      expect(resource(pod, verified as StoredEmailMarkup).trust).toBe("verified");
      const [repeat] = await writer.add(source(2, { messageIri: message("spoof") }));
      expect(repeat).toBeUndefined();
    });
  });
  it("stores strings as literals and finite numeric/boolean values through typed accessors", async () => {
    const { pod, run } = setup();
    await run(async (ctx) => {
      await seed(ctx, message("one"));
      const [item] = await createMailMarkupWriter(ctx, account).add(
        source(0, {
          html: jsonLdFixture({
            "@type": "Order",
            name: 'a"; <https://evil.test/> <https://evil.test/> "x',
            url: "javascript:alert(1)",
            price: 12.5,
            orderQuantity: 2,
            description: false,
          }),
        }),
      );
      const stored = resource(pod, item as StoredEmailMarkup);
      expect([...stored.strings("name")][0]).toContain('a";');
      const terms = new Store(stored.dataset).getObjects(
        DataFactory.namedNode(item?.iri as string),
        DataFactory.namedNode(MARKUP_PREDICATES.price),
        null,
      );
      expect(terms[0]).toMatchObject({ termType: "Literal", value: "12.5" });
      expect(
        new Store(stored.dataset).getObjects(
          DataFactory.namedNode(item?.iri as string),
          DataFactory.namedNode(MARKUP_PREDICATES.url),
          null,
        )[0]?.termType,
      ).toBe("Literal");
    });
  });
  it("leaves missing receiver dates unknown and ignores sender markup modification times", async () => {
    const { pod, run } = setup();
    await run(async (ctx) => {
      await seed(ctx, message("one"));
      const writer = createMailMarkupWriter(ctx, account);
      const [a] = await writer.add(source(0, { dateModified: new Date(NaN) }));
      expect(resource(pod, a as StoredEmailMarkup).dateModified).toBeUndefined();
      const [b] = await writer.add(
        source(0, {
          dateModified: undefined,
          html: jsonLdFixture({
            ...EMAIL_MARKUP_FIXTURES[0],
            dateModified: "2026-01-01T10:00:00Z",
          }),
        }),
      );
      expect(resource(pod, b as StoredEmailMarkup).dateModified).toBeUndefined();
    });
  });
  it("rejects sources outside this account before any Pod I/O", async () => {
    const ctx = { resolve: (s: string) => `${ROOT}${s}`, read: vi.fn(), write: vi.fn() };
    await expect(
      createMailMarkupWriter(ctx, account).add(
        source(0, { messageIri: "https://evil.test/message#it" }),
      ),
    ).rejects.toThrow(TypeError);
    expect(ctx.read).not.toHaveBeenCalled();
    expect(ctx.write).not.toHaveBeenCalled();
  });
  it("checks abort after a pending read, immediately before starting a write", async () => {
    const controller = new AbortController();
    const ctx = {
      signal: controller.signal,
      resolve: (s: string) => `${ROOT}${s}`,
      read: vi.fn(async () => {
        controller.abort();
        return undefined;
      }),
      write: vi.fn(),
    };
    await expect(createMailMarkupWriter(ctx, account).add(source())).rejects.toThrow();
    expect(ctx.write).not.toHaveBeenCalled();
  });
  it("fails the run immediately when verification refuses the markup inventory write", async () => {
    const verify = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const { pod, run } = setup(verify);
    const continued = vi.fn();
    await expect(
      run(async (ctx) => {
        await seed(ctx, message("one"));
        await createMailMarkupWriter(ctx, account).add(source());
        continued();
      }),
    ).rejects.toBeInstanceOf(PrivateDestinationError);
    const messageUrl = message("one").slice(0, -"#it".length);
    expect(verify.mock.calls).toEqual([[messageUrl], [messageUrl]]);
    expect(continued).not.toHaveBeenCalled();
    expect(
      new MailMarkupResource(message("one"), pod.dataset(messageUrl), DataFactory).markupSlugs.size,
    ).toBe(0);
    expect(markupUrls(pod)).toHaveLength(0);
  });
  it.each([
    ["a run budget error", new RunBudgetExceededError("markup", "items", 1)],
    ["an authentication error", new IntegrationAuthError("markup", "reauthorise")],
    ["an AbortError", Object.assign(new Error(), { name: "AbortError" })],
    ["a cancellation DOMException", new DOMException("", "TimeoutError")],
  ])("propagates %s from an item write", async (_label, error) => {
    const { run } = setup();
    await expect(
      run(async (ctx) => {
        await seed(ctx, message("one"));
        const writer = createMailMarkupWriter(
          {
            ...ctx,
            async write(doc) {
              if (doc.slug.includes("/trips/")) throw error;
              return ctx.write(doc);
            },
          },
          account,
        );
        await writer.add(source());
      }),
    ).rejects.toBe(error);
  });
  it("preserves conditional-write conflicts", async () => {
    const { pod, podWriter, run } = setup();
    await run(async (ctx) => {
      await seed(ctx, message("one"));
      const ports = {
        ...ctx,
        async read(slug: string) {
          const old = await ctx.read(slug);
          if (!slug.includes("/trips/")) return old;
          await podWriter.write(
            {
              slug,
              category: "mail",
              forClass: MARKUP_CLASSES.FlightReservation,
              dataset: new Store(),
            },
            { ifNoneMatch: "*" },
          );
          return old;
        },
      };
      const writer = createMailMarkupWriter(ports, account);
      expect(await writer.add(source())).toEqual([]);
      expect(writer.errors).toContain("markup-write-failed");
    });
    expect(markupUrls(pod)).toHaveLength(1);
  });
});
describe("stored mail re-scan", () => {
  it("uses only stored HTML, the stored message timestamp, a bounded listing and optional stored auth", async () => {
    const { pod, run } = setup();
    const auth = vi.fn(async () => ({ dmarc: "pass" as const }));
    const save = async (ctx: ImportContext, id: string) => {
      const slug = messageSlug(account, id);
      const dataset = new Store();
      const mail = new MailMessage(message(id), dataset, DataFactory);
      mail.types.add(MAIL_CLASSES.EmailMessage);
      mail.bodyHtml = source().html;
      mail.dateReceived = date;
      mail.sender = "mailto:receipts%40example.test";
      new MailMarkupResource(message(id), dataset, DataFactory).dateModified = date;
      await ctx.write({ slug, category: "mail", forClass: MAIL_CLASSES.EmailMessage, dataset });
    };
    await run(async (ctx) => {
      await save(ctx, "one");
      await save(ctx, "two");
    });
    await run(async (ctx) => {
      const result = await rescanMailMarkup(ctx, account, { maxMessages: 1, authentication: auth });
      expect(result).toEqual({ messages: 1, items: 1 });
    });
    expect(auth).toHaveBeenCalledTimes(1);
    const url = markupUrls(pod)[0] as string;
    const stored = new MailMarkupResource(`${url}#it`, pod.dataset(url), DataFactory);
    expect(stored.trust).toBe("verified");
    expect(stored.dateModified).toEqual(date);
  });
  it("returns an empty result for missing mail and maxMessages=0, and honors cancellation", async () => {
    const { run } = setup();
    await run(async (ctx) => {
      expect(await rescanMailMarkup(ctx, account)).toEqual({ messages: 0, items: 0 });
      expect(await rescanMailMarkup(ctx, account, { maxMessages: 0 })).toEqual({
        messages: 0,
        items: 0,
      });
    });
    const abort = new AbortController();
    abort.abort();
    await expect(
      rescanMailMarkup(
        { resolve: (s) => `${ROOT}${s}`, read: vi.fn(), write: vi.fn(), signal: abort.signal },
        account,
      ),
    ).rejects.toThrow();
  });
});

describe("markup update and re-scan boundaries", () => {
  it("updates by orderNumber, removes old nested fields and preserves case-sensitive provider identities", async () => {
    const { pod, run } = setup();
    await run(async (ctx) => {
      await seed(ctx, message("one"), message("order-change"));
      const writer = createMailMarkupWriter(ctx, account);
      const [first] = await writer.add(source(0));
      const [changed] = await writer.add(
        source(0, {
          messageIri: message("order-change"),
          authentication: { dmarc: "pass" },
          dateModified: new Date("2026-01-03T00:00:00Z"),
          html: jsonLdFixture({
            "@type": "Order",
            orderNumber: "TEST-ORDER-42",
            seller: { "@type": "Organization", name: "  EXAMPLE   RETAIL " },
            orderStatus: "https://schema.org/OrderCancelled",
          }),
        }),
      );
      expect(changed?.iri).toBe(first?.iri);
      const stored = resource(pod, changed as StoredEmailMarkup);
      expect(stored.strings("orderStatus").has("https://schema.org/OrderCancelled")).toBe(true);
      expect(
        new Store(stored.dataset)
          .getQuads(null, null, null, null)
          .some((quad) => quad.predicate.value === MARKUP_PREDICATES.acceptedOffer),
      ).toBe(false);
      const [upper] = await writer.add(
        source(0, {
          html: jsonLdFixture({
            "@type": "Order",
            orderNumber: "42",
            seller: { "@type": "Organization", url: "https://shop.example.test/A" },
          }),
        }),
      );
      const [lower] = await writer.add(
        source(0, {
          html: jsonLdFixture({
            "@type": "Order",
            orderNumber: "42",
            seller: { "@type": "Organization", url: "https://shop.example.test/a" },
          }),
        }),
      );
      expect(upper?.iri).not.toBe(lower?.iri);
    });
  });
  it("uses a nested airline provider when the reservation has no top-level provider", async () => {
    const { run } = setup();
    await run(async (ctx) => {
      await seed(ctx, message("one"), message("changed"));
      const writer = createMailMarkupWriter(ctx, account);
      const html = jsonLdFixture({
        "@type": "FlightReservation",
        reservationNumber: "42",
        reservationFor: { "@type": "Flight", airline: { "@type": "Airline", name: "Example Air" } },
      });
      const [one] = await writer.add(source(2, { html }));
      const [two] = await writer.add(
        source(2, { html, messageIri: message("changed"), authentication: { dmarc: "pass" } }),
      );
      expect(one?.iri).toBeDefined();
      expect(one?.iri).toBe(two?.iri);
    });
  });
  it("skips foreign/nested listings, missing documents, other types and messages without HTML", async () => {
    const listing = new Store();
    const root = `mail/example~40example.test/messages/`;
    const base = `${ROOT}${root}`;
    const container = new Container(base, listing, DataFactory);
    for (const url of [
      "https://evil.test/evil.ttl",
      `${base}nested/doc.ttl`,
      `${base}missing.ttl`,
      `${base}other.ttl`,
      `${base}plain.ttl`,
    ])
      container.contains.add(new Resource(url, listing, DataFactory));
    const plain = new Store();
    new MailMessage(`${base}plain.ttl#it`, plain, DataFactory).types.add(MAIL_CLASSES.EmailMessage);
    const read = vi.fn(async (slug: string) =>
      slug === root
        ? listing
        : slug.endsWith("plain.ttl")
          ? plain
          : slug.endsWith("other.ttl")
            ? new Store()
            : undefined,
    );
    const ctx = { resolve: (s: string) => `${ROOT}${s}`, read, write: vi.fn() };
    expect(await rescanMailMarkup(ctx, account)).toEqual({ messages: 1, items: 0 });
    expect(read).toHaveBeenCalledTimes(4);
    expect(ctx.write).not.toHaveBeenCalled();
    await expect(rescanMailMarkup(ctx, account, { maxMessages: -1 })).rejects.toThrow(TypeError);
  });
  it("does not start the authentication lookup if cancellation arrives during a stored-mail read", async () => {
    const controller = new AbortController();
    const listing = new Store();
    const root = `mail/example~40example.test/messages/`;
    const base = `${ROOT}${root}`;
    new Container(base, listing, DataFactory).contains.add(
      new Resource(`${base}one.ttl`, listing, DataFactory),
    );
    const mail = new Store();
    const stored = new MailMessage(`${base}one.ttl#it`, mail, DataFactory);
    stored.types.add(MAIL_CLASSES.EmailMessage);
    stored.bodyHtml = source().html;
    const auth = vi.fn();
    const read = vi.fn(async (slug: string) => {
      if (slug === root) return listing;
      controller.abort();
      return mail;
    });
    const ctx = {
      resolve: (s: string) => `${ROOT}${s}`,
      read,
      write: vi.fn(),
      signal: controller.signal,
    };
    await expect(rescanMailMarkup(ctx, account, { authentication: auth })).rejects.toThrow();
    expect(auth).not.toHaveBeenCalled();
    expect(ctx.write).not.toHaveBeenCalled();
  });
});

it("identifies a hotel or restaurant as the provider when no booking agent is given", async () => {
  const { run } = setup();
  await run(async (ctx) => {
    await seed(ctx, message("one"), message("changed"));
    const writer = createMailMarkupWriter(ctx, account);
    for (const [type, service] of [
      ["LodgingReservation", "Hotel"],
      ["FoodEstablishmentReservation", "Restaurant"],
    ]) {
      const html = jsonLdFixture({
        "@type": type,
        reservationNumber: "TEST-42",
        reservationFor: { "@type": service, name: "Example venue" },
      });
      const [one] = await writer.add(source(5, { html }));
      const [two] = await writer.add(
        source(5, { html, messageIri: message("changed"), authentication: { dmarc: "pass" } }),
      );
      expect(one?.iri).toBeDefined();
      expect(one?.iri).toBe(two?.iri);
    }
  });
});

it("promotes verified evidence despite an unverified future timestamp", async () => {
  const { pod, run } = setup();
  await run(async (ctx) => {
    await seed(ctx, message("one"), message("future"));
    const writer = createMailMarkupWriter(ctx, account);
    const [unverified] = await writer.add(
      source(2, { messageIri: message("future"), dateModified: new Date("2099-01-01T00:00:00Z") }),
    );
    const [verified] = await writer.add(source(2, { authentication: { dmarc: "pass" } }));
    expect(verified?.iri).toBe(unverified?.iri);
    expect(verified?.updated).toBe(true);
    expect(resource(pod, verified as StoredEmailMarkup).trust).toBe("verified");
    expect(resource(pod, verified as StoredEmailMarkup).dateModified).toEqual(date);
  });
});

it("releases source reads and skipped markup reads without dropping write preconditions", async () => {
  const { run } = setup();
  await run(async (ctx) => {
    const releaseRead = vi.fn(ctx.releaseRead);
    const ports = { ...ctx, releaseRead };
    await seed(ctx, message("one"), message("old"));
    const writer = createMailMarkupWriter(ports, account);
    const [first] = await writer.add(source(2, { authentication: { dmarc: "pass" } }));
    expect(releaseRead).not.toHaveBeenCalledWith(first?.slug);
    await writer.add(
      source(2, {
        messageIri: message("old"),
        dateModified: new Date("2020-01-01T00:00:00Z"),
        authentication: { dmarc: "pass" },
      }),
    );
    expect(releaseRead).toHaveBeenCalledWith(first?.slug);
    const messageDataset = new Store();
    const mail = new MailMessage(message("one"), messageDataset, DataFactory);
    mail.types.add(MAIL_CLASSES.EmailMessage);
    mail.bodyHtml = source().html;
    mail.dateReceived = date;
    await ctx.write({
      slug: messageSlug(account, "one"),
      category: "mail",
      forClass: MAIL_CLASSES.EmailMessage,
      dataset: messageDataset,
    });
    await rescanMailMarkup(ports, account);
    expect(releaseRead).toHaveBeenCalledWith("mail/example~40example.test/messages/");
    expect(releaseRead).toHaveBeenCalledWith(messageSlug(account, "one"));
  });
});

it("bounds root items across the entire re-scan, including within its final message", async () => {
  const { run } = setup();
  await run(async (ctx) => {
    for (const id of ["one", "two"]) {
      const dataset = new Store();
      const mail = new MailMessage(message(id), dataset, DataFactory);
      mail.types.add(MAIL_CLASSES.EmailMessage);
      mail.bodyHtml = jsonLdFixture([
        { "@type": "Order", name: "one" },
        { "@type": "Order", name: "two" },
      ]);
      await ctx.write({
        slug: messageSlug(account, id),
        category: "mail",
        forClass: MAIL_CLASSES.EmailMessage,
        dataset,
      });
    }
    expect(await rescanMailMarkup(ctx, account, { maxTotalItems: 3 })).toEqual({
      messages: 2,
      items: 3,
    });
    expect(await rescanMailMarkup(ctx, account, { maxTotalItems: 0 })).toEqual({
      messages: 0,
      items: 0,
    });
  });
});

it.each([
  ["unverified", "unverified", false],
  ["unverified", "verified", true],
  ["verified", "verified", true],
  ["verified", "unverified", false],
] as const)("enforces the update matrix %s -> %s", async (before, after, allowed) => {
  const { pod, run } = setup();
  await run(async (ctx) => {
    await seed(ctx, message("one"), message("next"));
    const writer = createMailMarkupWriter(ctx, account);
    const [first] = await writer.add(
      source(2, {
        authentication:
          before === "verified" ? { dmarc: "pass", alignedDomain: "example.test" } : undefined,
      }),
    );
    const original = pod.get(`${ROOT}${first?.slug}`);
    const next = await writer.add(
      source(2, {
        html: jsonLdFixture({ ...EMAIL_MARKUP_FIXTURES[2], name: "Changed" }),
        messageIri: message("next"),
        dateModified: new Date("2026-02-01"),
        authentication:
          after === "verified" ? { dmarc: "pass", alignedDomain: "example.test" } : undefined,
      }),
    );
    expect(next.length).toBe(allowed ? 1 : 0);
    if (allowed) expect(next[0]?.iri).toBe(first?.iri);
    else {
      expect(pod.get(`${ROOT}${first?.slug}`)).toBe(original);
      expect(
        new MailMarkupResource(
          message("next"),
          pod.dataset(`${ROOT}${messageSlug(account, "next")}`),
          DataFactory,
        ).markupSlugs.size,
      ).toBe(0);
    }
    expect(resource(pod, first as StoredEmailMarkup).trust).toBe(allowed ? after : before);
    expect([...resource(pod, first as StoredEmailMarkup).derivedFrom]).toEqual([
      message(allowed ? "next" : "one"),
    ]);
  });
});

it("isolates two senders reusing provider and booking number", async () => {
  const { pod, run } = setup();
  await run(async (ctx) => {
    await seed(ctx, message("one"), message("attacker"));
    const writer = createMailMarkupWriter(ctx, account);
    const [one] = await writer.add(source());
    const [two] = await writer.add(
      source(2, { sender: "attacker@EVIL.test", messageIri: message("attacker") }),
    );
    expect(two?.iri).not.toBe(one?.iri);
    expect(resource(pod, one as StoredEmailMarkup).senderKey).toBe("example.test");
    expect(resource(pod, two as StoredEmailMarkup).senderKey).toBe("evil.test");
  });
  expect(markupUrls(pod)).toHaveLength(2);
});

it("shares item and write budgets across messages and counts failed attempts", async () => {
  const { run } = setup();
  await run(async (ctx) => {
    await seed(ctx, message("one"), message("two"), message("three"));
    const writer = createMailMarkupWriter(ctx, account, { maxTotalItems: 2 });
    expect(await writer.add(source())).toHaveLength(1);
    expect(await writer.add(source(3, { messageIri: message("two") }))).toHaveLength(1);
    expect(await writer.add(source(2, { messageIri: message("three") }))).toEqual([]);
    expect(writer.errors).toContain("markup-item-budget-exceeded");
    let attempts = 0;
    const failing = createMailMarkupWriter(
      {
        ...ctx,
        write: async () => {
          attempts++;
          throw new Error("private detail");
        },
      },
      account,
      { maxTotalWrites: 1 },
    );
    expect(await failing.add(source())).toEqual([]);
    expect(await failing.add(source())).toEqual([]);
    expect(attempts).toBe(1);
    expect(failing.errors).toEqual(["markup-write-failed", "markup-write-budget-exceeded"]);
    const broken = createMailMarkupWriter(ctx, account, { maxBytes: -1 });
    expect(await broken.add(source())).toEqual([]);
    expect(broken.errors).toEqual(["markup-extraction-failed"]);
  });
});

it("skips oversized serialized items and keeps later small items", async () => {
  const { pod, run } = setup();
  const { serialize } = await import("@jeswr/rdf-serialize");
  await run(async (ctx) => {
    await seed(ctx, message("one"));
    const writer = createMailMarkupWriter(ctx, account);
    const items = await writer.add(
      source(0, {
        html: jsonLdFixture([
          {
            "@type": "Order",
            description: Array.from({ length: 24 }, (_, i) => `${i}${"x".repeat(8190)}`),
          },
          { "@type": "Order", name: "Small" },
        ]),
      }),
    );
    expect(items).toHaveLength(1);
    expect(writer.errors).toContain("markup-item-too-large");
  });
  expect(markupUrls(pod)).toHaveLength(1);
  for (const url of markupUrls(pod))
    expect(
      new TextEncoder().encode(await serialize([...pod.dataset(url)])).length,
    ).toBeLessThanOrEqual(64 * 1024);
});

it("indexes markup before writes and removes only the current source's resources", async () => {
  const { pod, run } = setup();
  const { createMailWriter } = await import("./writer.js");
  const raw = new TextEncoder().encode(
    ["From: receipts@example.test", "Content-Type: text/html", "", source().html].join("\r\n"),
  );
  await run(async (ctx) => {
    const writer = createMailWriter(ctx, account);
    await writer.add({ raw, folders: [], read: false, fallbackId: "one", receivedAt: date });
    await writer.add({
      raw,
      folders: [],
      read: false,
      fallbackId: "two",
      authentication: { dmarc: "pass" },
      receivedAt: new Date("2026-02-01"),
    });
    await writer.flush();
  });
  const url = markupUrls(pod)[0] as string;
  for (const id of ["one", "two"])
    expect(
      new MailMarkupResource(
        message(id),
        pod.dataset(`${ROOT}${messageSlug(account, id)}`),
        DataFactory,
      ).markupSlugs.size,
    ).toBe(1);
  await run(async (ctx) => {
    const writer = createMailWriter(ctx, account, { extractMarkup: false });
    await writer.removeMessage(messageSlug(account, "one"));
    await writer.flush();
  });
  expect(markupUrls(pod)).toEqual([url]);
  await run(async (ctx) => {
    const writer = createMailWriter(ctx, account, { extractMarkup: false });
    await writer.removeMessage(messageSlug(account, "two"));
    await writer.flush();
  });
  expect(markupUrls(pod)).toEqual([]);
});

it("prunes orphan assertions while retaining assertions with an existing source", async () => {
  const { pod, run } = setup();
  await run(async (ctx) => {
    await seed(ctx, message("one"), message("missing"));
    const writer = createMailMarkupWriter(ctx, account);
    await writer.add(source(0));
    await writer.add(source(2, { messageIri: message("missing") }));
    await ctx.remove(messageSlug(account, "missing"));
  });
  expect(markupUrls(pod)).toHaveLength(2);
  await run(async (ctx) => {
    expect(await rescanMailMarkup(ctx, account, { prune: true })).toEqual({
      messages: 1,
      items: 0,
      pruned: 1,
    });
  });
  expect(markupUrls(pod)).toHaveLength(1);
});

it("never uses stored dateSent or legacy dateReceived when re-scanning without trusted time", async () => {
  const { pod, run } = setup();
  await run(async (ctx) => {
    const dataset = new Store();
    const mail = new MailMessage(message("one"), dataset, DataFactory);
    mail.types.add(MAIL_CLASSES.EmailMessage);
    mail.bodyHtml = source().html;
    mail.sender = "mailto:receipts%40example.test";
    mail.dateSent = new Date("2099-01-01");
    mail.dateReceived = new Date("2099-01-01");
    await ctx.write({
      slug: messageSlug(account, "one"),
      category: "mail",
      forClass: MAIL_CLASSES.EmailMessage,
      dataset,
    });
    await rescanMailMarkup(ctx, account);
    const url = markupUrls(pod)[0] as string;
    expect(
      new MailMarkupResource(`${url}#it`, pod.dataset(url), DataFactory).dateModified,
    ).toBeUndefined();
    const [next] = await createMailMarkupWriter(ctx, account).add(
      source(2, { dateModified: date }),
    );
    expect(next?.updated).toBe(true);
    expect(markupUrls(pod)).toHaveLength(1);
  });
});

it("retains the cleanup inventory on deletion failure and safely retries", async () => {
  const { pod, run } = setup();
  const { createMailWriter } = await import("./writer.js");
  const raw = new TextEncoder().encode(
    ["From: receipts@example.test", "Content-Type: text/html", "", source().html].join("\r\n"),
  );
  await run(async (ctx) => {
    const writer = createMailWriter(ctx, account);
    await writer.add({ raw, folders: [], read: false, fallbackId: "one" });
    await writer.flush();
  });
  await expect(
    run(async (ctx) => {
      const writer = createMailWriter(
        {
          ...ctx,
          remove: async (slug) => {
            if (slug.includes("/trips/")) throw new Error("synthetic deletion failure");
            await ctx.remove(slug);
          },
        },
        account,
      );
      await writer.removeMessage(messageSlug(account, "one"));
      await writer.flush();
    }),
  ).rejects.toThrow("synthetic deletion failure");
  expect(
    new MailMarkupResource(
      message("one"),
      pod.dataset(`${ROOT}${messageSlug(account, "one")}`),
      DataFactory,
    ).markupSlugs.size,
  ).toBe(1);
  await run(async (ctx) => {
    const writer = createMailWriter(ctx, account);
    await writer.removeMessage(messageSlug(account, "one"));
    await writer.flush();
  });
  expect(markupUrls(pod)).toHaveLength(0);
  expect(pod.urls()).not.toContain(`${ROOT}${messageSlug(account, "one")}`);
});

it("does not recreate markup for messages kept in Trash during a re-scan", async () => {
  const { pod, run } = setup();
  const { createMailWriter } = await import("./writer.js");
  const raw = new TextEncoder().encode(
    ["From: receipts@example.test", "Content-Type: text/html", "", source().html].join("\r\n"),
  );
  await run(async (ctx) => {
    const writer = createMailWriter(ctx, account);
    await writer.add({
      raw,
      folders: [{ key: "Trash", title: "Trash" }],
      trashed: true,
      read: false,
      fallbackId: "one",
    });
    await writer.flush();
    expect(await rescanMailMarkup(ctx, account)).toEqual({ messages: 1, items: 0 });
  });
  expect(markupUrls(pod)).toHaveLength(0);
});

it("bounds repeated provenance before allocating RDF for an oversized source IRI", async () => {
  const ctx = { resolve: (s: string) => `${ROOT}${s}`, read: vi.fn(), write: vi.fn() };
  const writer = createMailMarkupWriter(ctx, account);
  expect(await writer.add(source(0, { messageIri: message("x".repeat(8192)) }))).toEqual([]);
  expect(writer.errors).toEqual(["markup-extraction-failed"]);
  expect(ctx.read).not.toHaveBeenCalled();
  expect(ctx.write).not.toHaveBeenCalled();
});

it("preserves imported email counts when the markup cleanup inventory is rewritten", async () => {
  const { run } = setup();
  const { createMailWriter } = await import("./writer.js");
  const raw = new TextEncoder().encode(
    [
      "From: receipts@example.test",
      "Content-Type: text/html",
      "",
      jsonLdFixture({ "@type": "Order", name: "Counted order" }),
    ].join("\r\n"),
  );
  const starved = await run(async (ctx) => {
    // The inventory PUT alone is never made: it needs a PUT left for at least one item.
    const writer = createMailWriter(ctx, account, { markup: { maxTotalWrites: 1 } });
    await writer.add({ raw, folders: [], read: false, fallbackId: "one" });
    expect(writer.errors).toEqual(["markup-write-budget-exceeded"]);
  });
  expect(starved.state?.counts.items).toBe(1);
  const report = await run(async (ctx) => {
    // The source message, rewritten with its inventory, still counts once; the item counts once.
    const writer = createMailWriter(ctx, account, { markup: { maxTotalWrites: 2 } });
    await writer.add({ raw, folders: [], read: false, fallbackId: "one" });
    expect(writer.errors).toEqual([]);
  });
  expect(report.state?.counts.items).toBe(2);
  const rescan = await run(async (ctx) => {
    // The inventory already lists the slug, so a single PUT suffices for the item.
    await rescanMailMarkup(ctx, account, { maxTotalWrites: 1 });
  });
  // Re-scanning an existing source counts only the newly written assertion and its nodes.
  expect(rescan.state?.counts.items).toBe(1);
});
