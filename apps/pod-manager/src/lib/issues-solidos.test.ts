// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { Task } from "@jeswr/solid-task-model";
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import {
  createMemoryPod,
  TEST_POD_ROOT as root,
  TEST_PROFILE_DOC as profile,
  TEST_WEBID as webId,
} from "./integrations/core/testing";
import { issuesStore, parseIssue, WorkflowError } from "./issues";
import { MissingEtagError } from "./errors";
import { OutOfScopeError } from "./productivity-store";
import { writeResource } from "./pod-data";

const settings = `${root}settings/`;
const index = `${settings}privateTypeIndex.ttl`;
const config = `${root}Planning/index.ttl`;
const tracker = `${config}#this`;
const state = `${root}Planning/state.ttl`;
const id = `${state}#Iss1798672517079`;
const sub = `${state}#Iss2`;
const wf = "http://www.w3.org/2005/01/wf/flow#";
const vocab = `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
@prefix dc: <http://purl.org/dc/elements/1.1/>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.`;

// CSS 7 capture of Planning, Buy milk, its comment and the private registration
// made by mashlib 3.1.2 (issue-pane 4.1.0). Prefixes shortened.
const registration = `<#id1798672531145> solid:forClass wf:Tracker; solid:instance <../Planning/index.ttl#this>.`;
const board = `<#this> a wf:Tracker; wf:issueClass wf:Task; wf:initialState wf:Open;
  dc:author <../profile/card#me>; dc:created "2026-12-30T23:15:07Z"^^xsd:dateTime;
  wf:assigneeClass <http://xmlns.com/foaf/0.1/Person>; wf:stateStore <state.ttl>.`;
const capture = `<index.ttl#this> wf:stateStore <>.
<#Iss1798672517079> wf:tracker <index.ttl#this>; dc:title "Buy milk";
  dct:created "2026-12-30T23:15:17Z"^^xsd:dateTime; a wf:Open;
  wf:message <#Msg1798672526647>.
<#Msg1798672526647> dct:created "2026-12-30T23:15:26Z"^^xsd:dateTime;
  <http://rdfs.org/sioc/ns#content> "Two bottles";
  <http://xmlns.com/foaf/0.1/maker> <../profile/card#me>.`;
const more = `<#Iss1798672517079> wf:assignee <${webId}>; wf:dateDue "2027-01-07"^^xsd:date;
  wf:dependent <#Iss2>; wf:attachment <receipt>; wf:change <#history>.
<#history> <urn:notes> "Keep".
<#Iss2> wf:tracker <index.ttl#this>; dc:title "Check fridge"@en, "Frigo"@fr; a wf:Closed.
<#other> wf:tracker <other.ttl#this>; dc:title "A different list"; a wf:Open.
<https://other.example/data#it> wf:tracker <index.ttl#this>; dc:title "Elsewhere".`;

async function setup() {
  const pod = createMemoryPod();
  const put = async (url: string, text: string) =>
    writeResource(url, await parseRdf(`${vocab}\n${text}`, "text/turtle", { baseIRI: url }), {
      fetchImpl: pod.fetch,
    });
  await put(
    profile,
    `<${webId}> <http://www.w3.org/ns/pim/space#preferencesFile> <${settings}prefs.ttl>.`,
  );
  await put(`${settings}prefs.ttl`, `<${webId}> solid:privateTypeIndex <${index}>.`);
  await put(index, registration);
  await put(config, board);
  await put(state, `${capture}\n${more}`);
  const fetchImpl = vi.fn(pod.fetch);
  const store = () => issuesStore({ podRoot: root, webId, fetchImpl });
  return { pod, fetchImpl, put, store };
}

it("lists SolidOS issues alongside PM issues and reopens the full id in a fresh editor", async () => {
  const { pod, fetchImpl, store, put } = await setup();
  const local = `${root}issues/old.ttl`;
  await put(local, '<#it> a wf:Task, wf:Open; dct:title "Local".');
  const before = pod.putCount;
  const items = await store().list();
  expect(items.map((item) => item.url).sort()).toEqual([id, sub, local].sort());
  expect(items.find((item) => item.url === sub)?.data).toMatchObject({
    title: "Check fridge",
    state: "closed",
  });
  expect((await store().read(id))?.data).toMatchObject({
    title: "Buy milk",
    state: "open",
    assignee: webId,
    created: new Date("2026-12-30T23:15:17Z"),
  });
  expect(pod.putCount).toBe(before);
  for (const [input] of fetchImpl.mock.calls) {
    expect(String(input)).not.toContain("#");
    expect(String(input)).not.toContain("other.example");
  }
  expect(parseIssue(id, pod.dataset(state))?.title).toBe("Buy milk");
});

it("saves only the chosen fields under the original state file validator", async () => {
  const { pod, fetchImpl, store } = await setup();
  const before = pod.dataset(state);
  const issue = await store().read(sub);
  if (!issue) throw new Error("Missing child");
  fetchImpl.mockClear();
  await store().update(
    sub,
    { ...issue.data, title: "Open fridge", state: "open", priority: "high" },
    issue.etag,
  );
  const writes = fetchImpl.mock.calls.filter(([, init]) => init?.method === "PUT");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[0]).toBe(state);
  expect(writes[0]?.[1]?.redirect).toBe("error");
  expect(new Headers(writes[0]?.[1]?.headers).get("if-match")).toBe(issue.etag);
  const after = pod.dataset(state);
  expect(
    [...before]
      .filter((q) => !after.has(q))
      .map((q) => q.object.value)
      .sort(),
  ).toEqual(["Check fridge", `${wf}Closed`].sort());
  const task = new Task(sub, after, DataFactory);
  expect(task.title).toBe("Open fridge");
  expect(task.priority).toBe("high");
  expect([...task.types]).toEqual([`${wf}Open`]);
  expect(task.parent).toBe(id);
  expect(pod.get(state)).toContain('"Open fridge"@en');
  await expect(store().update(sub, issue.data, issue.etag)).rejects.toMatchObject({ status: 412 });
  await expect(store().update(sub, issue.data, null)).rejects.toBeInstanceOf(MissingEtagError);
  await expect(store().remove(sub)).rejects.toBeInstanceOf(OutOfScopeError);
  expect(pod.get(state)).toContain("Two bottles");
});

it("finds a direct public registration and rechecks the tracker workflow on every edit", async () => {
  const { put, store, pod } = await setup();
  await put(profile, `<${webId}> solid:publicTypeIndex <${index}>.`);
  await put(
    config,
    board.replace("wf:Open", "<#Start>") +
      `
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.
    <#Start> rdfs:subClassOf wf:Open; wf:allowedTransitions ([wf:final <#Done>]).
    <#Done> rdfs:subClassOf wf:Closed; wf:allowedTransitions ().`,
  );
  await put(state, capture.replace("wf:Open", "<index.ttl#Start>"));
  const issue = await store().read(id);
  if (!issue) throw new Error("Missing issue");
  await store().update(id, { ...issue.data, state: "closed" }, issue.etag);
  expect([...new Task(id, pod.dataset(state), DataFactory).types]).toEqual([`${config}#Done`]);
  const closed = await store().read(id);
  expect(closed?.data.state).toBe("closed");
  await expect(store().update(id, issue.data, closed?.etag)).rejects.toBeInstanceOf(WorkflowError);
  expect(pod.get(state)).toContain("Two bottles");
});

it("will not follow a foreign registration, an unsafe state file or a stale link", async () => {
  const { put, store, fetchImpl, pod } = await setup();
  const editor = store();
  const issue = await editor.read(id);
  if (!issue) throw new Error("Missing issue");
  await put(
    index,
    `${registration}
    <#a> solid:forClass wf:Tracker; solid:instance <https://other.example/index.ttl#this>.
    <#b> solid:forClass wf:Tracker; solid:instance <../Planning%2Fother/index.ttl#this>.
    <#c> solid:forClass wf:Tracker; solid:instance <../Planning/tracker.ttl?x#this>.`,
  );
  await put(config, board.replace("<state.ttl>", "<../settings/privateTypeIndex.ttl>"));
  fetchImpl.mockClear();
  const puts = pod.putCount;
  expect(await editor.list()).toEqual([]);
  await expect(editor.update(id, issue.data, issue.etag)).rejects.toBeInstanceOf(OutOfScopeError);
  expect(pod.putCount).toBe(puts);
  for (const [input] of fetchImpl.mock.calls) {
    expect(String(input)).not.toMatch(/other\.example|%2F|tracker.ttl\?|state\.ttl/);
  }
  fetchImpl.mockClear();
  for (const bad of [
    "https://other.example/state.ttl#Iss2",
    `${state}?p#Iss2`,
    `${root}issues/thing.ttl#anything`,
  ]) {
    await expect(editor.read(bad)).rejects.toBeInstanceOf(OutOfScopeError);
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("does not advertise private issues when the profile names only a public index", async () => {
  const { pod, store, put } = await setup();
  const publicIndex = `${settings}publicTypeIndex.ttl`;
  await put(profile, `<${webId}> solid:publicTypeIndex <${publicIndex}>.`);
  await put(publicIndex, registration);
  const before = pod.get(publicIndex);
  const created = await store().create({ title: "Private issue", state: "open" });
  expect((await store().read(created.url))?.data.title).toBe("Private issue");
  expect(pod.get(publicIndex)).toBe(before);
});

it("adds a new issue to a selected registered board without changing its sharing", async () => {
  const { pod, store, fetchImpl } = await setup();
  expect(await store().trackerChoices()).toEqual([{ id: tracker, title: "Planning", initial: "open" }]);
  const before = pod.dataset(state);
  const added = await store().create({
    title: "Stay in",
    state: "open",
    tracker,
    description: "Tomorrow",
    priority: "low",
    assignee: webId,
  });
  expect(added.url.startsWith(`${state}#Iss`)).toBe(true);
  expect(added.etag).toBeTruthy();
  const after = pod.dataset(state);
  for (const q of before) expect(after.has(q)).toBe(true);
  const task = new Task(added.url, after, DataFactory);
  expect(task).toMatchObject({
    title: "Stay in",
    description: "Tomorrow",
    project: tracker,
    creator: webId,
    assignee: webId,
    priority: "low",
    state: "open",
  });
  expect(
    fetchImpl.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => url),
  ).toEqual([state]);
  const read = await store().read(added.url);
  expect(read?.data.tracker).toBe(tracker);
  expect(read?.data.allowedStates).toEqual(["open", "closed"]);
  await expect(
    store().create({ title: "No", state: "open", tracker: "https://other.example/index.ttl#this" }),
  ).rejects.toBeInstanceOf(OutOfScopeError);
  expect(fetchImpl.mock.calls.some(([url]) => String(url).includes("other.example"))).toBe(false);
});

it("does not replace the original issue if a message already uses the proposed id", async () => {
  const { pod, store, put } = await setup();
  const uuid = "00000000-0000-4000-8000-000000000000";
  await put(state, `${capture}\n<#Iss${uuid}> <urn:other> "Keep".`);
  const before = pod.get(state);
  const random = vi.spyOn(crypto, "randomUUID").mockReturnValue(uuid);
  try {
    await expect(store().create({ title: "No", state: "open", tracker })).rejects.toMatchObject({
      status: 412,
    });
    expect(pod.get(state)).toBe(before);
  } finally {
    random.mockRestore();
  }
});

it("uses the private index in Preferences and keeps every SolidOS registration", async () => {
  const { pod, put, store, fetchImpl } = await setup();
  const publicIndex = `${settings}publicTypeIndex.ttl`;
  await put(
    profile,
    `<${webId}> solid:publicTypeIndex <${publicIndex}>;
    <http://www.w3.org/ns/pim/space#preferencesFile> <${settings}prefs.ttl>.`,
  );
  await put(publicIndex, registration);
  const before = pod.dataset(index);
  const oldPublic = pod.get(publicIndex);
  const pm = store();
  await pm.ensureRegistered();
  await pm.ensureRegistered();
  const after = pod.dataset(index);
  for (const q of before) expect(after.has(q)).toBe(true);
  expect([...after].some((q) => q.object.value === pm.container)).toBe(true);
  expect(
    fetchImpl.mock.calls.filter(([url, init]) => url === index && init?.method === "PUT"),
  ).toHaveLength(1);
  expect(pod.get(publicIndex)).toBe(oldPublic);
  await put(
    profile,
    `<${webId}> solid:privateTypeIndex <${publicIndex}>; solid:publicTypeIndex <${publicIndex}>.`,
  );
  await pm.ensureRegistered();
  expect(pod.get(publicIndex)).toBe(oldPublic);
});

it("keeps local issues available when a board or its state file is missing", async () => {
  const { pod, put, store } = await setup();
  const local = `${root}issues/a.ttl`;
  await put(local, '<#it> a wf:Task; dct:title "A".');
  for (const url of [state, config, index, profile]) {
    await pod.fetch(url, { method: "DELETE" });
    expect((await store().list()).map((item) => item.url)).toEqual([local]);
  }
});
