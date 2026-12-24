// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import { currentFolderNames } from "./folder-names.js";
import { currentFolderIri } from "./paths.js";

const folders = "https://pod.example/mail/me/folders/";

describe("system folder names", () => {
  it("rewrites only the reserved prefix of a folder document", () => {
    expect(currentFolderIri(`${folders}system:inbox.ttl#it`)).toBe(
      `${folders}system%3Ainbox.ttl#it`,
    );
    for (const iri of [
      `${folders}system%3Ainbox.ttl#it`,
      `${folders}system~3Ainbox.ttl#it`,
      `${folders}Work.ttl#it`,
      "https://pod.example/system:inbox.ttl",
    ])
      expect(currentFolderIri(iri)).toBe(iri);
  });
  it("reads the label older imports kept spam under as the Spam folder", () => {
    const spam = `${folders}system%3Aspam.ttl`;
    expect(currentFolderIri(`${folders}Spam.ttl`)).toBe(spam);
    expect(currentFolderIri(`${folders}Spam.ttl#it`)).toBe(`${spam}#it`);
    for (const iri of [
      `${folders}spam.ttl#it`,
      `${folders}Spam~20traps.ttl#it`,
      "https://pod.example/mail/me/messages/Spam.ttl#it",
    ])
      expect(currentFolderIri(iri)).toBe(iri);
  });
  it("renames subjects and objects, and keeps literals and blank nodes", () => {
    const source = new Store(
      new Parser().parse(`<${folders}system:inbox.ttl#it> <https://e.example/title> "system:inbox".
        <https://pod.example/mail/me/messages/1.ttl#it> <https://e.example/in> <${folders}system:inbox.ttl#it>.
        _:b <https://e.example/in> <${folders}Work.ttl#it>.`),
    );
    const renamed = currentFolderNames(source);
    const inbox = DataFactory.namedNode(`${folders}system%3Ainbox.ttl#it`);
    expect(renamed.size).toBe(3);
    expect([...renamed.match(inbox)].map((quad) => quad.object.value)).toEqual(["system:inbox"]);
    expect(renamed.match(null, null, inbox).size).toBe(1);
    expect([...renamed].some((quad) => quad.subject.termType === "BlankNode")).toBe(true);
    expect(source.match(inbox).size).toBe(0);
  });
});
