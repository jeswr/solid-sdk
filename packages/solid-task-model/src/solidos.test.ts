// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory } from "n3";
import { expect, it } from "vitest";
import { parseTask, storeToTurtle, Task } from "./task.js";
import { dc, dct, wf } from "./vocab.js";

const state = "https://pod.example/alice/Planning/state.ttl";
const tracker = new URL("index.ttl#this", state).href;
const milk = `${state}#Iss1798672517079`;
const prefixes = `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
@prefix dc: <http://purl.org/dc/elements/1.1/>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.`;
const read = (body: string) => parseRdf(`${prefixes}\n${body}`, "text/turtle", { baseIRI: state });

// Captured on CSS 7 with mashlib 3.1.2, issue-pane 4.1.0, after New issue and Send.
// Prefixes shortened. The pane supplies neither a wf:Task type nor a creator.
const capture = `<index.ttl#this> wf:stateStore <>.
<#Iss1798672517079> wf:tracker <index.ttl#this>;
    dc:title "Buy milk";
    dct:created "2026-12-30T23:15:17Z"^^xsd:dateTime;
    a wf:Open;
    wf:message <#Msg1798672526647>.
<#Msg1798672526647> dct:created "2026-12-30T23:15:26Z"^^xsd:dateTime;
    <http://rdfs.org/sioc/ns#content> "Two bottles";
    <http://xmlns.com/foaf/0.1/maker> <../profile/card#me>.`;

it("selects only the named issues of this tracker and reads a SolidOS issue by its full IRI", async () => {
  const dataset = await read(`${capture}
    <#Iss2> wf:tracker <index.ttl#this>; dc:title "Second"; a wf:Closed.
    <#other> wf:tracker <other.ttl#this>; dc:title "Other".
    [] wf:tracker <index.ttl#this>; dc:title "Anonymous".
    <javascript:bad> wf:tracker <index.ttl#this>; dc:title "Invalid".`);
  expect(Task.issueSubjects(dataset, tracker)).toEqual([milk, `${state}#Iss2`]);
  expect(parseTask(milk, dataset)).toEqual({
    title: "Buy milk",
    created: new Date("2026-12-30T23:15:17Z"),
    project: tracker,
    state: "open",
  });
  expect(parseTask(`${state}#Iss2`, dataset)?.state).toBe("closed");
  expect(parseTask(state, dataset)).toBeUndefined();
  expect(parseTask(`${state}#Msg1798672526647`, dataset)).toBeUndefined();
  const issue = new Task(milk, dataset, DataFactory);
  expect(issue.isTask).toBe(true);
  issue.title = "Buy cheese";
  const saved = await read(await storeToTurtle(dataset));
  expect(parseTask(milk, saved)?.title).toBe("Buy cheese");
  expect(saved.size).toBe(dataset.size);
  for (const q of await read(capture)) {
    if (q.predicate.value !== dc("title")) expect(saved.has(q)).toBe(true);
  }
  expect(saved.match(DataFactory.namedNode(milk), DataFactory.namedNode(dct("title"))).size).toBe(
    0,
  );
});

it("keeps translations, other values and the language of the edited title", async () => {
  const dataset = await read(`<#it> a wf:Task; wf:tracker <index.ttl#this>;
    dc:title "Milk"@en, "Lait"@fr; dct:title "Original"@de;
    wf:description "Notes"@en, "Détails"@fr; dct:description "Archive".`);
  const issue = new Task(`${state}#it`, dataset, DataFactory);
  expect(parseTask(state, dataset)).toMatchObject({ title: "Milk", description: "Notes" });
  issue.title = "Cheese";
  issue.description = "More notes";
  const saved = await read(await storeToTurtle(dataset));
  expect(parseTask(state, saved)).toMatchObject({ title: "Cheese", description: "More notes" });
  expect(saved.size).toBe(8);
  for (const q of await read(`<#it> dc:title "Cheese"@en, "Lait"@fr; dct:title "Original"@de;
    wf:description "More notes"@en, "Détails"@fr; dct:description "Archive".`))
    expect(saved.has(q)).toBe(true);
});

it("reads a linked issue with an unusual title datatype, a calendar day and inverse dependent", async () => {
  const dataset = await read(`<#it> a wf:Open; wf:tracker <index.ttl#this>;
    dct:title "42"^^xsd:integer, "Also"^^<urn:note>; dc:creator <../profile/card#me>;
    wf:assignee <../bob#me>; wf:dateDue "2026-12-31"^^xsd:date.
    <#parent> wf:dependent <#it>.`);
  expect(parseTask(state, dataset)).toMatchObject({
    title: "42",
    creator: new URL("../profile/card#me", state).href,
    assignee: new URL("../bob#me", state).href,
    dueDate: new Date("2026-12-31T00:00:00Z"),
    parent: `${state}#parent`,
  });
  const issue = new Task(`${state}#it`, dataset, DataFactory);
  expect(issue.dueDay).toBe("2026-12-31");
  expect(issue.parent).toBe(`${state}#parent`);
  issue.title = "Revised";
  expect(issue.title).toBe("Revised");
  expect([...dataset].some((q) => q.object.value === "Also")).toBe(true);
  issue.parent = `${state}#next`;
  const parent = (id: string) =>
    dataset.match(DataFactory.namedNode(`${state}#${id}`), DataFactory.namedNode(wf("dependent")));
  expect(parent("parent").size).toBe(0);
  expect(parent("next").size).toBe(1);
  issue.parent = undefined;
  expect(parent("next").size).toBe(0);
});

it("requires a valid tracker link for recovery and checks dates without rolling them over", async () => {
  const dataset = await read(`<#it> a wf:Open; wf:tracker <javascript:bad>; dc:title "No".
    <#a> wf:tracker <index.ttl#this>; dc:title "A"; wf:dateDue "2025-02-29"^^xsd:date.
    <#b> wf:tracker <index.ttl#this>; dc:title <#notText>.
    <#c> wf:tracker <index.ttl#this>; dc:title "C"; wf:dateDue "2024-02-29" .`);
  expect(parseTask(state, dataset)).toBeUndefined();
  expect(parseTask(`${state}#a`, dataset)?.dueDate).toBeUndefined();
  expect(parseTask(`${state}#b`, dataset)).toBeUndefined();
  expect(parseTask(`${state}#c`, dataset)?.dueDate).toEqual(new Date("2024-02-29Z"));
});

it.each([
  "",
  "@en",
])("edits a repeated title or description %s without dropping the other values", async (tag) => {
  const dataset = await read(`<#it> a wf:Open; wf:tracker <index.ttl#this>;
    dc:title "First"${tag}, "Other"${tag}; wf:description "Before"${tag}, "Notes"${tag}.`);
  const issue = new Task(`${state}#it`, dataset, DataFactory);
  expect(issue.title).toBe("First");
  expect(issue.description).toBe("Before");
  issue.title = "Revised";
  issue.description = "Updated";
  const saved = await read(await storeToTurtle(dataset));
  const next = new Task(issue.id, saved, DataFactory);
  expect(next.title).toBe("Revised");
  expect(next.description).toBe("Updated");
  next.title = "Again";
  next.description = "More";
  const reread = await read(await storeToTurtle(saved));
  expect(parseTask(state, reread)).toMatchObject({ title: "Again", description: "More" });
  for (const quad of await read(
    `<#it> dc:title "Again"${tag}, "Other"${tag}; wf:description "More"${tag}, "Notes"${tag}.`,
  ))
    expect(reread.has(quad)).toBe(true);
});
