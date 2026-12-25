// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { appItemPage } from "../src/lib/app-item";
import { encodeRef } from "../src/lib/refs";
import { nameSuiteLink, suiteLink } from "../src/lib/suite-link";

const ORIGIN = "https://suite.example";
const POD = "https://pod.test/alice/";
const read = (pasted: string) => suiteLink(pasted, POD, ORIGIN);

it("knows the item behind a document's page, and keeps the rest of the address", () => {
  const iri = `${POD}docs/plan.ttl`;
  const href = `/docs/d/${encodeRef(iri)}?comment=1#top`;
  expect(read(` ${ORIGIN}${href}\n`)).toEqual({ app: "docs", href, title: "Docs", iri });
});

it.each([
  "sheets/budget/",
  "slides/launch.ttl",
  "forms/helpers.ttl",
  "places/places/harbour.ttl",
  "publish/journal/site.ttl",
  "recipes/soup.ttl",
])("finds %s again from the page the suite opens it at", (path) => {
  const page = appItemPage(POD + path, POD);
  expect(read(ORIGIN + page?.href)).toMatchObject({ app: page?.app, iri: POD + path });
});

it("is a plain page where the address names no item, and nothing outside the suite", () => {
  expect(read(`${ORIGIN}/calendar/week`)).toEqual({
    app: "calendar",
    href: "/calendar/week",
    title: "Calendar",
  });
  expect(read(`${ORIGIN}/wallet?card=`)?.iri).toBeUndefined();
  // Kept somewhere this address doesn't tell.
  expect(read(`${ORIGIN}/events?event=nowhere`)?.iri).toBeUndefined();
  for (const other of ["https://elsewhere.example/docs", `${ORIGIN}/nothing`, "docs", ""])
    expect(read(other)).toBeUndefined();
});

it("reads the title from the person's own pod only, and falls back to the app's name", async () => {
  const fetch = vi.fn(
    async (_url: RequestInfo | URL, _init?: RequestInit) =>
      new Response('<#it> <https://schema.org/name> "Launch plan".', {
        headers: { "content-type": "text/turtle" },
      }),
  );
  const session = { fetch, storageUrl: POD };
  const named = async (path: string) =>
    (await nameSuiteLink(read(`${ORIGIN}${path}`) as never, session)).title;
  expect(await named(`/docs/d/${encodeRef(`${POD}docs/plan.ttl#it`)}`)).toBe("Launch plan");
  expect(await named(`/sheets/s/${encodeRef(`${POD}sheets/budget/`)}`)).toBe("Launch plan");
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
    `${POD}docs/plan.ttl`,
    `${POD}sheets/budget/index.ttl`,
  ]);
  expect(fetch.mock.calls[0]?.[1]?.redirect).toBe("error");
  fetch.mockClear();
  expect(await named(`/docs/d/${encodeRef("https://bob.test/docs/plan.ttl")}`)).toBe("Docs");
  expect(await named("/docs")).toBe("Docs");
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await named(`/docs/d/${encodeRef(`${POD}docs/plan.ttl`)}`)).toBe("Docs");
  fetch.mockResolvedValueOnce(new Response("", { headers: { "content-type": "text/turtle" } }));
  expect(await named(`/docs/d/${encodeRef(`${POD}docs/plan.ttl`)}`)).toBe("Docs");
});
