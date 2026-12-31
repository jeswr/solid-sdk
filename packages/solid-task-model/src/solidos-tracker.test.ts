// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { parseTask, storeToTurtle, Task } from "./task.js";
import { buildTracker, canTransition, parseTracker, Tracker, trackerSubject } from "./tracker.js";
import { dc, dct, rdfs, WF_CLOSED, WF_OPEN, wf } from "./vocab.js";

const url = "https://pod.example/alice/Planning/index.ttl";
const state = new URL("state.ttl", url).href;
const root = trackerSubject(url);
const foaf = "http://xmlns.com/foaf/0.1/";
const read = async (ttl: string) => {
  const dataset = await parseRdf(
    `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
    @prefix dc: <http://purl.org/dc/elements/1.1/>.
    @prefix dct: <http://purl.org/dc/terms/>.
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
    @prefix ui: <http://www.w3.org/ns/ui#>.
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.
    @prefix owl: <http://www.w3.org/2002/07/owl#>.
    ${ttl}`,
    "text/turtle",
    { baseIRI: url },
  );
  return new Tracker(root, dataset, DataFactory);
};

// mashlib 3.1.2 and issue-pane 4.1.0, folder → New Tracker, on CSS 7.
const config = `<#this> dc:author <../profile/card#me>;
    a wf:Tracker; dc:created "2026-12-30T23:15:07Z"^^xsd:dateTime;
    wf:issueClass wf:Task; wf:initialState wf:Open;
    wf:stateStore <state.ttl>; wf:assigneeClass <http://xmlns.com/foaf/0.1/Person>.`;

it("reads the untitled tracker and adds a name without rebuilding its configuration", async () => {
  const tracker = await read(config);
  const original = [...tracker.dataset];
  expect(parseTracker(url, tracker.dataset)).toMatchObject({
    title: "",
    issueClass: wf("Task"),
    stateStore: state,
    initialState: WF_OPEN,
    assigneeClass: `${foaf}Person`,
  });
  expect(tracker.workflow.statuses.map((s) => s.iri)).toEqual([WF_OPEN, WF_CLOSED]);
  tracker.title = "Planning";
  expect(tracker.dataset.size).toBe(original.length + 1);
  for (const quad of original) expect(tracker.dataset.has(quad)).toBe(true);
});

const custom = `<#this> a wf:Tracker; dct:title "To do"@en, "À faire"@fr;
  wf:stateStore <state.ttl>; wf:issueClass <#Progress>; wf:issueCategory <#Priority>;
  wf:assigneeClass <http://xmlns.com/foaf/0.1/Person>; wf:initialState <#Queued>;
  wf:allowSubContent true; wf:allowSubIssues true; wf:defaultView <#Progress>.
<#Progress> owl:disjointUnionOf (<#Active> <#Queued> <#Done>).
<#Queued> rdfs:label "Waiting"@en; rdfs:subClassOf wf:Open, <#Progress>;
  wf:allowedTransitions ([ wf:final <#Active> ]); ui:backgroundColor "#fedcba".
<#Active> rdfs:subClassOf wf:Open, <#Progress>; wf:allowedTransitions <#Done>.
<#Done> rdfs:subClassOf wf:Closed, <#Progress>; wf:allowedTransitions ().
<#Priority> owl:disjointUnionOf (<#High> <#Low>).
<#High> rdfs:label "High"; rdfs:subClassOf <#Priority>.
<#Low> rdfs:label "Low"; rdfs:subClassOf <#Priority>.`;

it("follows the state list, colour and direct or action transitions, keeping other classes", async () => {
  const tracker = await read(custom);
  expect(tracker.defaultView).toBe(`${url}#Progress`);
  expect(tracker.allowSubContent).toBe(true);
  expect(tracker.allowSubIssues).toBe(true);
  expect([...tracker.categories]).toEqual([`${url}#Priority`]);
  const workflow = tracker.workflow;
  expect(workflow.statuses).toEqual([
    { iri: `${url}#Queued`, slug: "Queued", label: "Waiting", terminal: false, color: "#fedcba" },
    { iri: `${url}#Active`, slug: "Active", label: "Active", terminal: false },
    { iri: `${url}#Done`, slug: "Done", label: "Done", terminal: true },
  ]);
  expect(canTransition(workflow, "Queued", "Active")).toBe(true);
  expect(canTransition(workflow, "Queued", "Done")).toBe(false);
  expect(canTransition(workflow, "Active", "Done")).toBe(true);
  expect(canTransition(workflow, "Done", "Active")).toBe(false);
  tracker.title = "Plan";
  expect(tracker.title).toBe("Plan");
  expect([...tracker.dataset].some(({ object }) => object.value === "À faire")).toBe(true);
  const task = new Task(`${state}#Iss1`, new Store(), DataFactory);
  task.project = root;
  task.types.add(`${url}#Queued`);
  task.types.add(`${url}#High`);
  task.withTracker(tracker);
  expect(task.state).toBe("open");
  expect(() => {
    task.state = "closed";
  }).toThrow("transition");
  expect(task.types.has(`${url}#Queued`)).toBe(true);
  task.status = "Active";
  task.state = "closed";
  expect(task.status).toBe("Done");
  expect(task.state).toBe("closed");
  expect([...task.types]).toEqual([`${url}#High`, `${url}#Done`]);
  expect(task.endedAt).toBeInstanceOf(Date);
  expect(() => {
    task.state = "open";
  }).toThrow("transition");
});

it("recognises arbitrary subclasses without list syntax and stops on list cycles", async () => {
  const tracker = await read(`<#this> a wf:Tracker; wf:issueClass <#Kind>;
    wf:initialState <#In>; wf:stateStore <state.ttl>; ui:allowSubIssues true.
    <#In> rdfs:subClassOf wf:Open; wf:allowedTransitions _:loop.
    _:loop <http://www.w3.org/1999/02/22-rdf-syntax-ns#first> <#Out>;
      <http://www.w3.org/1999/02/22-rdf-syntax-ns#rest> _:loop.
    <#Out> rdfs:subClassOf wf:Closed.
    <#Kind> owl:disjointUnionOf _:loop.`);
  expect(tracker.allowSubIssues).toBe(true);
  expect(tracker.workflow.statuses.map((s) => s.slug)).toEqual(["In", "Out"]);
  expect(tracker.workflow.transitions.In).toEqual([]);
  expect(tracker.workflow.transitions.Out).toEqual(["In"]);
});

it("writes a SolidOS state list, subclasses, group and settings for a document tracker", async () => {
  const store = buildTracker(url, {
    title: "Plans",
    stateStore: state,
    allowSubContent: true,
    allowSubIssues: true,
    defaultView: wf("TableView"),
    groupMembers: [new URL("../profile/card#me", url).href],
  });
  const tracker = await read(await storeToTurtle(store));
  expect(tracker.initialState).toBe(WF_OPEN);
  expect(tracker.assigneeClass).toBe(`${foaf}Person`);
  expect(tracker.defaultView).toBe(wf("TableView"));
  expect(tracker.allowSubContent).toBe(true);
  expect(tracker.allowSubIssues).toBe(true);
  expect(tracker.workflow.statuses.map((s) => s.iri)).toEqual([WF_OPEN, WF_CLOSED]);
  expect([...store].some((q) => q.predicate.value.endsWith("disjointUnionOf"))).toBe(true);
  for (const iri of [WF_OPEN, WF_CLOSED])
    expect(
      store.match(
        DataFactory.namedNode(iri),
        DataFactory.namedNode(rdfs("subClassOf")),
        DataFactory.namedNode(wf("Task")),
      ).size,
    ).toBe(1);
  expect([...store].some((q) => q.predicate.value === dct("title"))).toBe(true);
  expect([...store].some((q) => q.predicate.value === dc("title"))).toBe(false);
});

it("does not wipe annotations when replacing an existing suite workflow", async () => {
  const tracker =
    await read(`<#this> a wf:Tracker; wf:issueClass wf:Task; wf:initialState <#status-now>.
  <#status-now> a wf:State, rdfs:Class, <#Foreign>; rdfs:subClassOf wf:Open;
    rdfs:label "Now"; ui:backgroundColor "#445566"; <urn:notes> "Keep this".`);
  tracker.defineWorkflow({
    statuses: [{ slug: "now", label: "Next", terminal: false }],
    transitions: {},
  });
  expect([...tracker.dataset].map((q) => q.object.value)).toEqual(
    expect.arrayContaining([`${url}#Foreign`, "#445566", "Keep this", "Next"]),
  );
});

it("keeps terminal states terminal on a custom board with a state document", async () => {
  const dataset = buildTracker(url, {
    title: "Shipping",
    stateStore: state,
    issueClass: `${url}#Progress`,
    workflow: {
      statuses: [
        { slug: "ready", label: "Ready", terminal: false, color: "#ff9922" },
        { slug: "sent", label: "Sent", terminal: true },
      ],
      transitions: { ready: ["sent"], sent: [] },
    },
  });
  const tracker = await read(await storeToTurtle(dataset));
  expect(tracker.workflow.statuses[0]?.color).toBe("#ff9922");
  expect(tracker.workflow.transitions).toEqual({ ready: ["sent"], sent: [] });
  expect(tracker.choices(tracker.issueClass)).toEqual([
    `${url}#status-ready`,
    `${url}#status-sent`,
  ]);
});

it("only treats the tracker’s own SolidOS state documents as editable stores", async () => {
  const tracker = await read(config);
  for (const location of [state, new URL("store.ttl", url).href, `${url}_state.ttl`]) {
    tracker.stateStore = location;
    expect(tracker.stateDocument).toBe(location);
  }
  for (const location of [
    undefined,
    `${state}?x`,
    `${state}#a`,
    url,
    new URL("../state.ttl", url).href,
    new URL("tasks/", url).href,
    new URL("other.ttl", url).href,
    "https://other.example/state.ttl",
  ]) {
    tracker.stateStore = location;
    expect(tracker.stateDocument).toBeUndefined();
  }
});

it("reads both group membership terms without altering the tracker", async () => {
  const tracker = await read(`${config}
    @prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
    <#this> wf:assigneeGroup <#people>.
    <#people> vcard:member <../profile/card#me>; vcard:hasMember <../profile/card#me>, <../bob#me>.`);
  expect(tracker.groupMembers.sort()).toEqual(
    ["../bob#me", "../profile/card#me"].map((x) => new URL(x, url).href),
  );
});

it("builds a new issue with exactly the pane's core fields and one custom state", async () => {
  const tracker = await read(custom);
  const id = `${state}#Iss42`;
  const creator = new URL("../profile/card#me", url).href;
  const created = new Date("2026-12-30T23:38:46Z");
  const parent = `${state}#Iss41`;
  const issue = Task.buildIssue(id, tracker, {
    title: "Find parcel code",
    state: "open",
    created,
    creator,
    parent,
    priority: "high",
    description: "Bring a bag",
    assignee: creator,
    relatesTo: [parent],
  });
  const expected =
    await read(`<state.ttl#Iss42> dc:title "Find parcel code"; dct:creator <../profile/card#me>;
    dct:created "2026-12-30T23:38:46.000Z"^^xsd:dateTime; wf:tracker <#this>; a <#Queued>, <#High>;
    wf:description "Bring a bag"; wf:assignee <../profile/card#me>; dct:relation <state.ttl#Iss41>.
    <state.ttl#Iss41> wf:dependent <state.ttl#Iss42>.`);
  for (const q of expected.dataset) expect(issue.has(q), q.predicate.value).toBe(true);
  expect(issue.match(null, DataFactory.namedNode(dct("title"))).size).toBe(0);
  const task = new Task(id, issue, DataFactory).withTracker(tracker);
  expect([...task.types].sort()).toEqual([`${url}#High`, `${url}#Queued`]);
  task.priority = "low";
  expect(task.types.has(`${url}#High`)).toBe(false);
  expect(task.types.has(`${url}#Low`)).toBe(true);
  task.dueDay = "2027-01-05";
  expect(task.dueDay).toBe("2027-01-05");
  expect(task.dueDate).toEqual(new Date("2027-01-05T00:00:00Z"));
  expect(() => {
    task.dueDay = "2026-02-31";
  }).toThrow();
  expect(task.dueDay).toBe("2027-01-05");
  task.status = "Active";
  task.state = "closed";
  expect(parseTask(id, issue, tracker)).toMatchObject({
    title: "Find parcel code",
    state: "closed",
    created,
    creator,
    parent,
    priority: "low",
  });
  expect(() =>
    Task.buildIssue(`${url}#Iss99`, tracker, { title: "Wrong", state: "open" }),
  ).toThrow();
  expect(() => Task.buildIssue(id, tracker, { title: "", state: "open" })).toThrow();
});

it("reads category priority and the original date even if an explicit time has no datatype", async () => {
  const tracker = await read(custom);
  const dataset = (
    await read(`<state.ttl#Iss42> a <#High>, <#Done>; dc:title "Test"; wf:tracker <#this>;
    wf:dateDue "2026-12-30T18:30:00+01:00".`)
  ).dataset;
  const parsed = parseTask(`${state}#Iss42`, dataset, tracker);
  expect(parsed).toMatchObject({
    priority: "high",
    state: "closed",
    dueDate: new Date("2026-12-30T17:30:00Z"),
  });
  const other = new Tracker(`${url}#other`, tracker.dataset, DataFactory);
  expect(parseTask(`${state}#Iss42`, dataset, other)).toBeUndefined();
});

it("reads local state classes and action lists in a shared tracker without a disjoint union", async () => {
  const tracker = await read(`
    <#this> a wf:Tracker; wf:issueClass wf:Task;
      wf:initialState <#status-waiting>; wf:stateStore <state.ttl>.
    <#status-waiting> a wf:State; rdfs:subClassOf wf:Open;
      wf:allowedTransitions ([ wf:final <#status-sent> ]).
    <#status-sent> a wf:State; rdfs:subClassOf wf:Closed; wf:allowedTransitions ().`);
  const id = `${state}#one`;
  const graph = Task.buildIssue(id, tracker, { title: "Letter", state: "open" });
  const entry = new Task(id, graph, DataFactory).withTracker(tracker);
  expect(entry.status).toBe("waiting");
  entry.state = "closed";
  expect([...entry.types]).toEqual([`${url}#status-sent`]);
  expect(parseTask(id, graph, tracker)?.state).toBe("closed");
  expect(() => {
    entry.state = "open";
  }).toThrow(/not allowed/);
});

it("keeps a translated board description and other titles when changing the displayed values", async () => {
  const board = await read(`${config}
    <#this> dct:title "Shopping", "Groceries"; wf:description "Now"@en, "Maintenant"@fr.`);
  expect(board.description).toBe("Now");
  board.title = "Market";
  board.description = "Tomorrow";
  const again = await read(await storeToTurtle(new Store([...board.dataset])));
  expect(again.title).toBe("Market");
  expect(again.description).toBe("Tomorrow");
  expect(parseTracker(url, again.dataset)?.description).toBe("Tomorrow");
  for (const quad of (
    await read(`<#this> dct:title "Groceries"; wf:description "Tomorrow"@en, "Maintenant"@fr.`)
  ).dataset)
    expect(again.dataset.has(quad)).toBe(true);
});

it("uses the issue pane description field for a new shared board", async () => {
  const data = { title: "Errands", description: "On the way home", stateStore: state };
  const custom = buildTracker(url, data);
  expect(parseTracker(url, custom)).toMatchObject(data);
  expect([...custom].some((q) => q.predicate.value === wf("description"))).toBe(true);
  const local = buildTracker(url, { ...data, stateStore: new URL("issues/", state).href });
  expect([...local].some((q) => q.predicate.value === dct("description"))).toBe(true);
});
