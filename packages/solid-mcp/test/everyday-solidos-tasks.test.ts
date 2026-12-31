// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { parseTask, Task } from "@jeswr/solid-task-model";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { connect, everydayPod, OWNER, register, seed, url } from "./everyday-pod.js";

const index = "Planning/index.ttl";
const tracker = url(`${index}#this`);
const state = "Planning/state.ttl";
const milk = `${state}#Iss1798672517079`;
const bread = `${state}#Iss2`;
const dc = "http://purl.org/dc/elements/1.1/";
const vocab = `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
@prefix dc: <http://purl.org/dc/elements/1.1/>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.`;

// Captured after creating Planning, Buy milk and its message in mashlib 3.1.2
// (issue-pane 4.1.0, CSS 7). The registration is untyped. Prefixes shortened.
const config = `${vocab}
<#this> a wf:Tracker; wf:issueClass wf:Task; wf:initialState wf:Open;
    dc:author <../profile/card#me>; dc:created "2026-12-30T23:15:07Z"^^xsd:dateTime;
    wf:assigneeClass <http://xmlns.com/foaf/0.1/Person>; wf:stateStore <state.ttl>.`;
const capture = `${vocab}
<index.ttl#this> wf:stateStore <>.
<#Iss1798672517079> wf:tracker <index.ttl#this>; dc:title "Buy milk";
    dct:created "2026-12-30T23:15:17Z"^^xsd:dateTime;
    a wf:Open; wf:message <#Msg1798672526647>.
<#Msg1798672526647> dct:created "2026-12-30T23:15:26Z"^^xsd:dateTime;
    <http://rdfs.org/sioc/ns#content> "Two bottles";
    <http://xmlns.com/foaf/0.1/maker> <../profile/card#me>.`;
const extras = `<#Iss1798672517079> wf:dateDue "2027-01-09"^^xsd:date; wf:dependent <#Iss2>;
    wf:attachment <Files/note>; wf:assignee <../profile/card#me>; wf:change <#change>.
<#change> <urn:label> "Retain this".
<#Iss2> a wf:Open; wf:tracker <index.ttl#this>; dc:title "Bread"@en, "Pain"@fr.
<#notOurs> a wf:Open; wf:tracker <other.ttl#this>; dc:title "Other list".
<https://elsewhere.example/a#it> a wf:Open; wf:tracker <index.ttl#this>; dc:title "Elsewhere".`;
async function setup(body = `${capture}\n${extras}`, settings = config) {
  const pod = await everydayPod();
  await pod.put(
    "settings/privateTypeIndex.ttl",
    `${vocab}
@prefix solid: <http://www.w3.org/ns/solid/terms#>.
  <#id1798672531145> solid:forClass wf:Tracker; solid:instance <../Planning/index.ttl#this>.`,
  );
  await pod.put(index, settings);
  await pod.put(state, body);
  const graph = async () => parseRdf(await pod.text(state), "text/turtle", { baseIRI: url(state) });
  return { pod, graph };
}

it("lists the issue subjects with usable ids and dates, then edits just the chosen title", async () => {
  const { pod, graph } = await setup();
  const write = vi.fn(pod.port.write);
  const { call } = await connect({ ...pod.port, write });
  const result = await call("tasks_list", { timeZone: "Pacific/Honolulu" });
  expect(result.lists).toContain("Planning");
  expect(result.tasks).toMatchObject([
    { id: milk, title: "Buy milk", due: "2027-01-09", list: "Planning", done: false },
    { id: bread, title: "Bread", subtaskOf: milk, done: false },
  ]);
  const before = await graph();
  const { updated } = await call("tasks_update", { id: bread, title: "Rye bread" });
  expect(updated).toMatchObject({ id: bread, title: "Rye bread", subtaskOf: milk });
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0]?.[0]).toBe(url(state));
  expect(write.mock.calls[0]?.[3]?.ifMatch).toBeTruthy();
  const after = await graph();
  expect([...before].filter((q) => !after.has(q)).map((q) => q.object.value)).toEqual(["Bread"]);
  expect(
    [...after].some(
      (q) =>
        q.object.termType === "Literal" &&
        q.object.value === "Rye bread" &&
        q.object.language === "en",
    ),
  ).toBe(true);
  expect((await call("tasks_list", { query: "rye" })).tasks).toMatchObject([{ id: bread }]);
});

it("adds under the state file validator and preserves the other issues, history and comments", async () => {
  const { pod, graph } = await setup();
  const { call } = await connect(pod.port);
  const paths = pod.paths();
  const before = await graph();
  const { added } = await call("tasks_add", {
    list: "Planning",
    title: "Post letters",
    due: "2027-01-11",
    notes: "Two stamps",
    priority: "high",
  });
  expect(added.id).toMatch(/^Planning\/state\.ttl#Iss/);
  expect(added.due).toBe("2027-01-11");
  const id = url(added.id);
  const saved = await graph();
  for (const q of before) expect(saved.has(q)).toBe(true);
  expect(parseTask(id, saved)).toMatchObject({
    title: "Post letters",
    project: tracker,
    creator: OWNER,
    created: expect.any(Date),
    priority: "high",
  });
  expect(new Task(id, saved, DataFactory).dueDay).toBe("2027-01-11");
  expect([...saved].some((q) => q.subject.value === id && q.predicate.value === `${dc}title`)).toBe(
    true,
  );
  expect(
    (await call("tasks_update", { id, done: true, due: "2027-01-12", notes: "Both posted" }))
      .updated,
  ).toMatchObject({ id: added.id, done: true, due: "2027-01-12", notes: "Both posted" });
  expect((await call("tasks_list", { status: "done" })).tasks).toMatchObject([{ id: added.id }]);
  expect(
    (await call("tasks_update", { id, done: false, due: "none" })).updated.due,
  ).toBeUndefined();
  const after = await graph();
  for (const q of before) expect(after.has(q)).toBe(true);
  expect(pod.paths()).toEqual(paths);
});

it("keeps typed transitions attached to a shared issue and refuses a forbidden change", async () => {
  const settings =
    config.replace("wf:Open", "<#Start>") +
    `
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.
    <#Start> rdfs:subClassOf wf:Open; wf:allowedTransitions ([wf:final <#End>]).
    <#End> rdfs:subClassOf wf:Closed; wf:allowedTransitions ().`;
  const { pod, graph } = await setup(capture.replace("wf:Open", "<index.ttl#Start>"), settings);
  const { call, refuse } = await connect(pod.port);
  expect((await call("tasks_update", { id: milk, done: true })).updated.done).toBe(true);
  const issue = new Task(url(milk), await graph(), DataFactory);
  expect([...issue.types]).toEqual([url(`${index}#End`)]);
  const closed = await pod.text(state);
  expect(await refuse("tasks_update", { id: milk, done: false })).toMatch(
    /transition|tracker|state/i,
  );
  expect(await pod.text(state)).toBe(closed);
});

it("merges a reply made at the same time and refuses a conflicting edit", async () => {
  const { pod, graph } = await setup();
  let first = true;
  let edit = false;
  const { call, refuse } = await connect({
    ...pod.port,
    async write(target, body, type, cond) {
      if (first) {
        first = false;
        const current = await pod.text(state);
        await pod.put(
          state,
          edit
            ? current.replace('"Fresh milk"', '"Whole milk"')
            : `${current}\n<#Msg1798672526647> <urn:reply> "Keep me".`,
        );
        throw Object.assign(new Error("changed"), { status: 412 });
      }
      return pod.port.write(target, body, type, cond);
    },
  });
  await call("tasks_update", { id: milk, title: "Fresh milk" });
  expect([...(await graph())].some((q) => q.object.value === "Keep me")).toBe(true);
  first = edit = true;
  expect(await refuse("tasks_update", { id: milk, title: "Oat milk" })).toMatch(/someone else/i);
  expect(parseTask(url(milk), await graph())?.title).toBe("Whole milk");
});

it("never writes an unknown subject or deletes a shared file and checks its audience for new words", async () => {
  const { pod } = await setup();
  const write = vi.fn(pod.port.write);
  const remove = vi.fn(pod.port.delete);
  const { refuse, call } = await connect({ ...pod.port, write, delete: remove });
  for (const id of [
    state,
    `${state}#Msg1798672526647`,
    `${state}#notOurs`,
    `${state}#other`,
    "Planning/other.ttl#Iss2",
  ]) {
    expect(await refuse("tasks_update", { id, done: true })).toBeTruthy();
  }
  expect(await refuse("item_remove", { type: "task", id: milk, title: "Buy milk" })).toMatch(
    /complete|shared|file/i,
  );
  await pod.share(state, "public");
  expect(await refuse("tasks_update", { id: milk, title: "Private" })).toMatch(
    /shared|allowShared/i,
  );
  expect(await refuse("tasks_add", { list: "Planning", title: "Post letters" })).toMatch(
    /shared|allowShared/i,
  );
  expect(remove).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(
    (await call("tasks_update", { id: milk, title: "Oat milk", allowShared: true })).updated.title,
  ).toBe("Oat milk");
});

it("ignores an unsafe state file and keeps the private index out of the task list", async () => {
  const { pod } = await setup(
    capture,
    config.replace("<state.ttl>", "<../settings/privateTypeIndex.ttl>"),
  );
  await register(pod, [{ forClass: `${NS.WF}Tracker`, instance: tracker }]);
  const { call, refuse } = await connect(pod.port);
  expect((await call("tasks_list")).tasks).toEqual([]);
  expect(await refuse("tasks_update", { id: milk, done: true })).toBeTruthy();
});

it("preserves a different dc:title on a linked task in its own file", async () => {
  const pod = await everydayPod();
  await seed.list(pod, "inbox", "Inbox");
  await seed.task(pod, "inbox", "tea", { title: "Tea" });
  const path = "tasks/projects/inbox/tea.ttl";
  await pod.put(path, `${await pod.text(path)}\n<#it> <${dc}title> "Tea", "Thé"@fr.`);
  const { call } = await connect(pod.port);
  await call("tasks_update", { id: path, title: "Herbal tea" });
  expect(await pod.text(path)).toContain('"Thé"@fr');
});

it("does not let an unknown fragment on a separate file select its #it for edit or removal", async () => {
  const pod = await everydayPod();
  await seed.list(pod, "inbox", "Inbox");
  await seed.task(pod, "inbox", "tea", { title: "Tea" });
  const path = "tasks/projects/inbox/tea.ttl";
  const before = await pod.text(path);
  const { call, refuse } = await connect(pod.port);
  const id = `${path}#Iss2`;
  expect(await refuse("tasks_update", { id, title: "Milk" })).toBeTruthy();
  expect(await refuse("item_remove", { type: "task", id, title: "Tea" })).toBeTruthy();
  expect(await pod.text(path)).toBe(before);
  expect((await call("tasks_update", { id: `${path}#it`, done: true })).updated.done).toBe(true);
});

it("does not edit a redirected state file or a tracker that moved during a conflicting add", async () => {
  const { pod } = await setup();
  const before = await pod.text(state);
  let redirect = true;
  let writes = 0;
  const { refuse } = await connect({
    ...pod.port,
    async read(target, options) {
      const resource = await pod.port.read(target, options);
      return redirect && target === url(state)
        ? { ...resource, url: url("Planning/store.ttl") }
        : resource;
    },
    async write() {
      writes++;
      await pod.put(index, config.replace("<state.ttl>", "<store.ttl>"));
      throw Object.assign(new Error("Changed"), { status: 412 });
    },
  });
  expect(await refuse("tasks_update", { id: milk, done: true })).toBeTruthy();
  expect(await refuse("tasks_add", { list: "Planning", title: "Quiet" })).toBeTruthy();
  expect(writes).toBe(0);
  redirect = false;
  expect(await refuse("tasks_add", { list: "Planning", title: "Quiet" })).toBeTruthy();
  expect(writes).toBe(1);
  expect(await pod.text(state)).toBe(before);
});
