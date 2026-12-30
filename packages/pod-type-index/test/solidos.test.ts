// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { NS } from "@jeswr/suite-vocab";
import { describe, expect, it, vi } from "vitest";
import { createTypeIndex } from "../src/index.js";
import { createMemoryStorage } from "../src/testing.js";

const root = "https://pod.example/alice/";
const card = `${root}profile/card`;
const webId = `${card}#me`;
const indexUrl = `${root}settings/privateTypeIndex.ttl`;
const subject = "#id1798673286181";
const klass = `${NS.VCARD}AddressBook`;
const instance = `${root}settings/friends/index.ttl#this`;
const prefix = `@prefix solid: <${NS.SOLID}>. `;
const types = "<> a solid:TypeIndex, solid:UnlistedDocument.";
// From contacts-pane 4.1.0, Sharing > private link, in mashlib 3.1.2 on CSS 7.
const saved = `<#id1798673286181> solid:forClass <http://www.w3.org/2006/vcard/ns#AddressBook>;
    solid:instance <friends/index.ttl#this>.`;

async function fixture(body: string, contentType = "text/turtle") {
  const storage = createMemoryStorage({ root });
  await storage.write(card, `${prefix} <#me> solid:privateTypeIndex <${indexUrl}>.`, {
    contentType: "text/turtle",
    ifMatch: "*",
  });
  await storage.write(indexUrl, prefix + body, { contentType, ifMatch: "*" });
  const index = createTypeIndex({ storage, features: storage.features, profile: webId });
  return { index, storage };
}

describe("SolidOS Sharing checkbox", () => {
  it.each([
    klass,
    `${NS.MEETING}LongChat`,
    `${NS.MEETING}Meeting`,
    `${NS.WF}Tracker`,
  ])("finds and reuses the untyped instance of %s", async (forClass) => {
    const { index, storage } = await fixture(`${types} ${saved.replace(klass, forClass)}`);
    expect(await index.findRegistrations(forClass)).toEqual([
      { location: instance, source: "private" },
    ]);
    const write = vi.spyOn(storage, "writeRdf");
    await index.register(forClass, { instance });
    expect(write).not.toHaveBeenCalled();
    expect(await index.find(forClass, { sources: ["public"] })).toEqual([]);
    expect(await index.find(forClass, { sources: ["private"] })).toEqual([instance]);
  });

  it("removes only the pair and leaves annotations and the other entry alone", async () => {
    const other = `${types} <${subject}> <urn:label> "Ffrindiau"@cy.
      <#another> a solid:TypeRegistration; solid:forClass <${klass}>; solid:instance <other>.`;
    const { index, storage } = await fixture(`${other} ${saved}`);
    await index.unregister(klass, { instance });
    const expected = (await fixture(other)).storage;
    const before = (await expected.readRdf(indexUrl)).dataset;
    const after = (await storage.readRdf(indexUrl)).dataset;
    for (const quad of before) expect(after.has(quad)).toBe(true);
    expect(after.size).toBe(before.size);
  });

  it.each([
    ["untyped document", saved],
    ["different ID", `${types} ${saved.replace(subject, "#example")}`],
    ["other document", `${types} ${saved.replace(subject, "other.ttl#id123")}`],
    ["another class", `${types} ${saved.replace(klass, "urn:Other")}`],
    ["other rdf:type", `${types} ${saved} <${subject}> a <urn:Other>.`],
    ["another forClass", `${types} ${saved} <${subject}> solid:forClass "bad".`],
    ["another target", `${types} ${saved} <${subject}> solid:instance <other>.`],
    ["container", `${types} ${saved} <${subject}> solid:instanceContainer <folder/>.`],
    ["literal instance", `${types} ${saved.replace("<friends/index.ttl#this>", '"bad"')}`],
    ["foreign instance", `${types} ${saved.replace("friends/", "https://outside.example/")}`],
    ["blank subject", `${types} ${saved.replace(`<${subject}>`, "_:a")}`],
  ])("does not trust an untyped entry with %s", async (_, body) => {
    const { index, storage } = await fixture(body);
    const read = vi.spyOn(storage, "readRdf");
    expect(await index.find(klass)).toEqual([]);
    expect(await index.find("urn:Other")).toEqual([]);
    expect(read.mock.calls.every(([url]) => url === card || url === indexUrl)).toBe(true);
  });

  it("never treats named graph assertions as checkbox entries", async () => {
    const { index } = await fixture(`${types} <urn:g> { ${saved} }`, "application/trig");
    expect(await index.find(klass)).toEqual([]);
    await expect(index.register(klass, { instance })).rejects.toMatchObject({ code: "not-rdf" });
  });
});
