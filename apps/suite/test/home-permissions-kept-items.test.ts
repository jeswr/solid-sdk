// AUTHORED-BY Claude Opus 5.6
// A form, a website, an album and a photo are each one line, under the app's name and the item's.
import { addGrant } from "@jeswr/pod-access/roles";
import { NS } from "@jeswr/suite-vocab";
import { expect, it } from "vitest";
import {
  type AgentRow,
  applyRevoke,
  loadPermissions,
  planRevoke,
} from "../src/apps/home/lib/permissions";
import { keptItem, namedBy } from "../src/apps/home/lib/permissions/kept-items";
import {
  consequenceText,
  dataTypeLabel,
  lineRole,
  placesText,
} from "../src/apps/home/lib/permissions/view";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const BOB = "https://bob.test/profile#me";
const PREFIX = `@prefix s: <https://schema.org/>. @prefix rdfs: <${NS.RDFS}>. @prefix as: <${NS.AS}>.`;

/** A pod where Bob was given each of these places by itself. */
async function shared(files: Record<string, string>, places: Record<string, "viewer" | "editor">) {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  for (const [path, body] of Object.entries(files)) {
    const turtle = path.endsWith(".ttl");
    const { ok } = await pod.fetch(DEMO_ROOT + path, {
      method: "PUT",
      headers: { "content-type": turtle ? "text/turtle" : "application/octet-stream" },
      body: turtle ? `${PREFIX} ${body}` : body,
    });
    expect(ok).toBe(true);
  }
  for (const [path, role] of Object.entries(places)) {
    const done = await addGrant(
      [DEMO_ROOT + path],
      { agent: { type: "webid", id: BOB }, role, inherited: false, source: "" },
      {
        fetch: pod.fetch,
        webId: DEMO_WEBID,
        root: DEMO_ROOT,
        kind: path.endsWith("/") ? "folder" : "resource",
      },
    );
    expect(done.failed).toEqual([]);
  }
  const options = { fetch: pod.fetch, storage: DEMO_ROOT, webId: DEMO_WEBID, maxDepth: 8 };
  const row = async () => (await loadPermissions(options)).rows.find(({ id }) => id === BOB);
  return { options, row };
}
const lines = (row: AgentRow | undefined) =>
  row?.lines.map((line) => `${dataTypeLabel(line, DEMO_ROOT)}: ${placesText([line], DEMO_ROOT)}`);
const photo = (id: string, name: string) => ({
  [`photos/items/${id}.ttl`]: `<#it> a s:Photograph; s:name "${name}".`,
  [`photos/originals/${id}.jpg`]: "jpeg",
  [`photos/thumbs/${id}.webp`]: "webp",
});
const files = (id: string) =>
  Object.fromEntries(Object.keys(photo(id, "")).map((path) => [path, "viewer" as const]));
const album = (name: string, ...photos: string[]) =>
  `<#it> a s:ImageGallery; s:name "${name}". ${photos
    .map((id, at) => `<#m${at}> s:item <${DEMO_ROOT}photos/items/${id}.ttl#it>.`)
    .join(" ")}`;

it("names a form after itself, not its last question, with its answers on the same line", async () => {
  const { row } = await shared(
    {
      "forms/helpers.ttl": `<#form> rdfs:label "Can you help?". <#q> rdfs:label "Anything we should know?"; rdfs:comment "a", "b", "c".`,
      "forms/helpers-answers/one.ttl": '<#it> rdfs:label "Me".',
    },
    { "forms/helpers.ttl": "viewer", "forms/helpers-answers/": "viewer" },
  );
  const found = await row();
  expect(lines(found)).toEqual(["Forms: Can you help?"]);
  const [line] = found?.lines ?? [];
  if (!line) throw new Error("Missing form");
  expect(lineRole(line)).toBe("Can see");
  expect(lineRole({ ...line, role: "commenter" })).toBe("Can answer");
});

it("names a website after its title, and a chat after its room's", async () => {
  const { row } = await shared(
    {
      "publish/journal/site.ttl": '<#it> s:name "The little field journal".',
      "public/sites/journal/index.html": "<p>",
      "chat/rooms/harbour-map/index.ttl": '<#it> as:name "Harbour Map".',
    },
    { "public/sites/journal/": "viewer", "chat/rooms/harbour-map/": "viewer" },
  );
  expect(lines(await row())?.sort()).toEqual([
    "Chat: Harbour Map",
    "Publish: The little field journal",
  ]);
});

it("shows an album as one line with its photos, and takes all of it away with one switch", async () => {
  const { options, row } = await shared(
    {
      ...photo("a", "Belfry"),
      ...photo("b", "Waffle"),
      "photos/albums/trip.ttl": album("Trip", "a"),
    },
    { "photos/albums/trip.ttl": "editor", ...files("a"), ...files("b") },
  );
  const before = await row();
  // A photo that is in no shared album is its own line, with its original and small copy.
  expect(lines(before)?.sort()).toEqual(["Photos: Trip", "Photos: Waffle"]);
  const trip = before?.lines.find(({ item }) => item?.kind === "album");
  if (!trip) throw new Error("Missing album");
  expect(trip.resources).toHaveLength(4);
  // A photo shared on its own as well has the very same rule, so the text can't leave it out.
  expect(consequenceText(trip, "Bob", DEMO_ROOT)).toBe(
    "Bob will lose access to your Photos (Trip). Photos in this album that you also shared on their own are included",
  );
  await applyRevoke(planRevoke(trip, "line"), options);
  expect(lines(await row())).toEqual(["Photos: Waffle"]);
});

it("keeps a photo in two shared albums apart, so that ending one leaves the other whole", async () => {
  const { row } = await shared(
    {
      ...photo("a", "Belfry"),
      "photos/albums/trip.ttl": album("Trip", "a"),
      "photos/albums/best.ttl": album("Best", "a"),
    },
    { "photos/albums/trip.ttl": "viewer", "photos/albums/best.ttl": "viewer", ...files("a") },
  );
  expect(lines(await row())?.sort()).toEqual(["Photos: Belfry", "Photos: Best", "Photos: Trip"]);
});

it("knows only what the apps keep, and only when the item itself was seen", () => {
  const S = "https://pod.test/";
  const all = (path: string, known = true) => keptItem(S + path, S, () => known);
  expect(all("forms/a-answers/")).toEqual({ kind: "form", url: `${S}forms/a.ttl` });
  expect(all("forms/a-answers/", false)).toBeUndefined();
  expect(all("photos/thumbs/a.webp")).toEqual({ kind: "photo", url: `${S}photos/items/a.ttl` });
  expect(all("photos/thumbs/a.webp", false)).toBeUndefined();
  expect(all("drive/a.pdf")).toBeUndefined();
  expect(keptItem("https://other.test/forms/a.ttl", S, () => true)).toBeUndefined();
  expect(namedBy(`${S}public/sites/a/b/`, S)).toBeUndefined();
  expect(namedBy(`${S}drive/a-answers/`, S)).toBeUndefined();
});
