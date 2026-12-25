// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { appItemPage } from "@/lib/app-item";
import { itemAt, itemLink } from "@/lib/item-address";
import { encodeRef } from "@/lib/refs";
import { PUBLIC_SUITE_URL } from "@/lib/urls";

const POD = "https://alice.example/";
const account = { storageUrl: POD, webId: `${POD}profile/card#me` };
const HERE = "https://suite.example";
const at = (text: string) => itemAt(text, account, HERE);

it.each([
  ["docs/plan.ttl", (iri: string) => `/docs/d/${encodeRef(iri)}`],
  ["notes/a.ttl", (iri: string) => `/notes/n/${encodeRef(iri)}`],
  ["sheets/offsite/", (iri: string) => `/sheets/s/${encodeRef(iri)}`],
  ["calendar/a.ttl", (iri: string) => `/calendar/e/${encodeRef(iri)}`],
  ["tasks/a.ttl#it", (iri: string) => `/tasks/inbox?task=${encodeRef(iri)}`],
  ["drive/a.pdf", (iri: string) => `/drive/p/${encodeRef(iri)}`],
])("knows the item from the page that shows it, wherever the suite runs: %s", (path, page) => {
  const iri = POD + path;
  expect(at(` ${HERE}${page(iri)}\n`)).toEqual({ iri });
  expect(at(PUBLIC_SUITE_URL + page(iri))).toEqual({ iri });
  expect(at(iri)).toEqual({ iri });
});

it.each([
  "slides/deck.ttl",
  "recipes/soup.ttl",
  "trips/rome.ttl",
  "trips/reservations/hotel.ttl",
  "places/places/cafe.ttl",
  "journal/2026-12-25",
  "whiteboards/plan",
  "events/party/index.ttl",
  "photos/albums/a.ttl",
  "media/film.ttl",
  "media/lists/winter.ttl",
  "forms/survey.ttl",
  "publish/garden/site.ttl",
  "wallet/library.ttl",
])("reads back the page that an app gives its own item: %s", (path) => {
  const page = appItemPage(POD + path, POD)?.href as string;
  expect(at(HERE + page)).toEqual({ iri: POD + path });
});

it.each([
  "Offsite",
  "https://example.org/docs/d/abc",
  `${HERE}/docs`,
  `${HERE}/docs/new`,
  `${HERE}/docs?view=grid`,
  // One comment or message, which a link to the whole item would lose.
  `${HERE}/docs/d/${encodeRef(`${POD}docs/plan.ttl`)}#comment-1`,
  `${HERE}/chat/r/${encodeRef(`${POD}chat/rooms/team/`)}?message=1`,
  `${HERE}/contacts/c/${encodeRef(`${POD}contacts/bob.ttl`)}`,
  `${HERE}/slides?deck=${encodeURIComponent("https://bob.example/slides/a.ttl")}`,
  `see ${POD}docs/plan.ttl`,
  POD,
])("leaves other addresses and words alone: %s", (text) => {
  expect(at(text)).toBeUndefined();
});

it("says where an item outside the account's storage is, and asks nobody about it", async () => {
  const iri = "https://bob.example/docs/plan.ttl";
  const item = at(`${HERE}/docs/d/${encodeRef(iri)}`);
  const fetch = vi.fn();
  expect(item && (await itemLink(item, { ...account, fetch }))).toEqual({
    iri,
    kind: "doc",
    label: "Document on bob.example",
  });
  expect(fetch).not.toHaveBeenCalled();
});

const turtle = (body: string) =>
  vi.fn<typeof fetch>(
    async () => new Response(body, { headers: { "content-type": "text/turtle" } }),
  );
it("names an item by its title, with the address that search gives it", async () => {
  const doc = turtle(
    '<#it> a <https://schema.org/TextDigitalDocument>; <http://purl.org/dc/terms/title> "Launch plan" .',
  );
  expect(await itemLink({ iri: `${POD}docs/plan.ttl` }, { ...account, fetch: doc })).toMatchObject({
    iri: `${POD}docs/plan.ttl#it`,
    label: "Launch plan",
  });
  const sheet = turtle('<#it> <http://purl.org/dc/terms/title> "Offsite budget" .');
  expect(await itemLink({ iri: `${POD}sheets/offsite/` }, { ...account, fetch: sheet })).toEqual({
    iri: `${POD}sheets/offsite/`,
    kind: "sheet",
    label: "Offsite budget",
  });
  expect(String(sheet.mock.calls[0]?.[0])).toBe(`${POD}sheets/offsite/index.ttl`);
  const deck = turtle(
    '<> a <https://schema.org/PresentationDigitalDocument>; <http://purl.org/dc/terms/title> "Kick-off" .',
  );
  expect(await itemLink({ iri: `${POD}slides/a.ttl` }, { ...account, fetch: deck })).toEqual({
    iri: `${POD}slides/a.ttl`,
    kind: "presentation",
    label: "Kick-off",
  });
});

it("names a file by its file name, and leaves what can't be found as an address", async () => {
  const pdf = vi.fn(
    async () => new Response("%PDF", { headers: { "content-type": "application/pdf" } }),
  );
  expect(await itemLink({ iri: `${POD}drive/My%20plan.pdf` }, { ...account, fetch: pdf })).toEqual({
    iri: `${POD}drive/My%20plan.pdf`,
    kind: "file",
    label: "My plan.pdf",
  });
  const missing = vi.fn(async () => new Response(null, { status: 404 }));
  expect(
    await itemLink({ iri: `${POD}docs/x.ttl` }, { ...account, fetch: missing }),
  ).toBeUndefined();
});
