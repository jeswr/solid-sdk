// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL, SPECS } from "../src/names.ts";
import part from "../src/parts/profiles.ts";

async function changed(path: string, before: string, after: string) {
  const text = openContext().read(path);
  expect(text).toContain(before);
  return part.run(openContext(undefined, { [path]: text.replace(before, after) }));
}

it("finds every profile in the tables of the layer documents", async () => {
  expect((await part.run(openContext())).findings).toEqual([]);
});

it.each([
  [
    "a changed status in a document",
    `${SPECS}/12-identity.md`,
    "| WebID | Defined |",
    "| WebID | Baseline |",
  ],
  ["a changed cell in RDF", `${FORMAL}/profiles/tables.ttl`, "JWK thumbprints", "Thumbprints"],
])("reports the row and the profile for %s", async (_, path, before, after) => {
  expect((await changed(path, before, after)).findings).toHaveLength(2);
});

it("reports a profile whose row was removed", async () => {
  const row = /\| `anonymous` .*\n/.exec(openContext().read(`${SPECS}/12-identity.md`))?.[0] ?? "";
  const { findings } = await changed(`${SPECS}/12-identity.md`, row, "");
  expect(findings?.map(({ where }) => where)).toEqual([
    "https://answerableagents.org/ns/profile/identity/anonymous",
  ]);
});
