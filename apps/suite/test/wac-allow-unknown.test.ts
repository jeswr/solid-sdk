// AUTHORED-BY Claude Sonnet 5.5

import { wacUserAllow } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { canWrite } from "../src/apps/home/components/item/data";
import { CellCommentStore } from "../src/apps/sheets/lib/comments/store";
import { createSheetStorage } from "../src/apps/sheets/lib/model";
import { BOOK, POD } from "./sheets/fixtures";

/** CSS answers a public resource to the anonymous request: `user` is the anonymous view. */
const ANONYMOUS = 'user="read",public="read"';
const ANONYMOUS_APPEND = 'user="read append",public="read append"';
const DENIED = 'user="read",public=""';
const DENIED_PUBLIC_WRITE = 'user="read append",public="read"';

it("classifies a header as known, unknown (anonymous-looking) or absent", () => {
  expect(wacUserAllow(null)).toEqual({ state: "absent" });
  expect(wacUserAllow("malformed")).toEqual({ state: "absent" });
  expect(wacUserAllow('public="read append"')).toEqual({ state: "absent" });
  expect(wacUserAllow(ANONYMOUS)).toEqual({ state: "unknown" });
  expect(wacUserAllow(ANONYMOUS_APPEND)).toEqual({ state: "unknown" });
  expect(wacUserAllow(DENIED)).toMatchObject({ state: "known", read: true, write: false });
  expect(wacUserAllow(DENIED_PUBLIC_WRITE)).toMatchObject({
    state: "known",
    append: true,
    write: false,
  });
});

it.each([
  [ANONYMOUS, undefined],
  [ANONYMOUS_APPEND, undefined],
  [DENIED, true],
  [DENIED_PUBLIC_WRITE, true],
  ['user="read write",public="read"', undefined],
  [null, undefined],
])("sheets storage reads readOnly from WAC-Allow %s", async (header, readOnly) => {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response("a,b\n1,2\n", {
        headers: { etag: '"1"', ...(header === null ? {} : { "wac-allow": header }) },
      }),
  );
  const result = await createSheetStorage(fetch, POD).loadCsv(BOOK, 1);
  expect(result.readOnly).toBe(readOnly);
});

it.each([
  [ANONYMOUS, { append: true, write: true }],
  [DENIED, { append: false, write: false }],
  [DENIED_PUBLIC_WRITE, { append: true, write: false }],
  [null, { append: false, write: false }],
  // Malformed (even mentioning `user="`) or an empty user group grants nothing.
  ['user="read write" public="read"', { append: false, write: false }],
  ['user="",public="read"', { append: false, write: false }],
  ['public="read write"', { append: false, write: false }],
])("comment permissions treat WAC-Allow %s as %j", async (header, expected) => {
  const http = vi.fn<typeof fetch>(
    async () => new Response(null, { headers: header === null ? {} : { "wac-allow": header } }),
  );
  expect(
    await new CellCommentStore("https://pod.example/sheets/book/", http).permissions(),
  ).toEqual(expected);
});

it.each([
  [ANONYMOUS, true],
  [DENIED, false],
  [DENIED_PUBLIC_WRITE, false],
  ['user="read write",public="read"', true],
  [null, true],
  ['public="read write"', false],
  ['user="read write" public="read"', false],
])("home canWrite treats WAC-Allow %s as %s inside the storage", (header, expected) => {
  const root = "https://pod.example/";
  expect(canWrite(`${root}note.ttl`, root, header)).toBe(expected);
});

it("home canWrite never claims write for an anonymous-looking header outside the storage", () => {
  expect(canWrite("https://foreign.example/x", "https://pod.example/", ANONYMOUS)).toBe(false);
});
