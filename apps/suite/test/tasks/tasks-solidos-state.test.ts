// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { isomorphic } from "rdf-isomorphic";
import { expect, it, vi } from "vitest";
import {
  addIssueComment,
  isIssuesProject,
  issueComments,
} from "../../src/apps/tasks/lib/issues/model";
import { IssuesTaskStore } from "../../src/apps/tasks/lib/issues/store";
import { DataFactory, NS, node, Store, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { taskDetails } from "../../src/apps/tasks/lib/model/task";
import { TaskTracker } from "../../src/apps/tasks/lib/model/tracker";
import { toTaskView } from "../../src/apps/tasks/lib/views/types";
import { changeTask } from "../../src/apps/tasks/state/mutations";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { now, Pod, storage, webId } from "./pod";

const directory = `${storage}Errands/`;
const index = `${directory}index.ttl`;
const tracker = `${index}#this`;
const state = `${directory}state.ttl`;
const parcel = `${state}#Iss1798673919041`;
const code = `${state}#Iss1798673926575`;
const attachment = `${directory}Files/Iss1798673919041/ticket.txt`;
const dc = "http://purl.org/dc/elements/1.1/";
const vocab = `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
@prefix dc: <http://purl.org/dc/elements/1.1/>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.`;

// CSS 7 captures from mashlib 3.1.2 with issue-pane 4.1.0. Configuration from New Tracker.
// The two issues and attachment come from New task, New sub task and Upload files.
const config = `${vocab}
<#this> dc:author <../profile/card#me>; a wf:Tracker;
 dc:created "2026-12-30T23:15:07Z"^^xsd:dateTime; wf:issueClass wf:Task;
 wf:initialState wf:Open; wf:stateStore <state.ttl>;
 wf:assigneeClass <http://xmlns.com/foaf/0.1/Person>.`;
const captured = `${vocab}
<index.ttl#this> wf:stateStore <>.
<#Iss1798673919041> wf:tracker <index.ttl#this>; dc:title "Collect parcel";
    dct:created "2026-12-30T23:38:39Z"^^xsd:dateTime;
    a wf:Open; wf:dependent <#Iss1798673926575>;
    wf:attachment <Files/Iss1798673919041/ticket.txt>.
<#Iss1798673926575> wf:tracker <index.ttl#this>; dc:title "Find parcel code";
    dct:created "2026-12-30T23:38:46Z"^^xsd:dateTime; a wf:Open.`;
// A comment in the same format as the captured one on Buy milk, a change log and other data.
const extra = `<#Iss1798673919041> wf:message <#Msg1>; wf:dateDue "2027-01-01"^^xsd:date;
    wf:change <#revision>; wf:attachment [ rdfs:label "Other attachment" ].
<#Msg1> dct:created "2026-12-30T23:39:06Z"^^xsd:dateTime;
    <http://rdfs.org/sioc/ns#content> "Bring a bag";
    <http://xmlns.com/foaf/0.1/maker> <../profile/card#me>.
<#revision> wf:final wf:Open; <urn:extra> [ rdfs:label "Keep me" ].
<#other> wf:tracker <other.ttl#this>; dc:title "A different board"; a wf:Open.
<https://other.example/doc#it> wf:tracker <index.ttl#this>; dc:title "Foreign subject".
<#noname> wf:tracker <index.ttl#this>; a wf:Open.`;

async function setup(body = captured, settings = config) {
  const pod = new Pod();
  await pod.emptyContainer(directory);
  await pod.emptyContainer(`${storage}settings/`);
  const privateIndex = `${storage}settings/privateTypeIndex.ttl`;
  pod.seed(
    `${storage}profile/card`,
    `<${webId}> <${NS.PIM}preferencesFile> <../settings/prefs.ttl>.`,
  );
  pod.seed(
    `${storage}settings/prefs.ttl`,
    `<${webId}> <${NS.SOLID}privateTypeIndex> <privateTypeIndex.ttl>.`,
  );
  pod.seed(
    privateIndex,
    `<#id1> <${NS.SOLID}forClass> <${NS.WF}Tracker>; <${NS.SOLID}instance> <../Errands/index.ttl#this>.`,
  );
  pod.seed(index, settings);
  pod.seed(state, body);
  const store = new IssuesTaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    now: () => now,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
  });
  const project = await store.readProject(index);
  return { pod, store, project };
}

it("finds a private tracker without a title and lists the linked subjects in its state file", async () => {
  const { pod, store, project } = await setup(`${captured}\n${extra}`);
  expect(isIssuesProject(project)).toBe(true);
  expect(project.tracker.title).toBe("Errands");
  expect(project.tracker.created).toEqual(new Date("2026-12-30T23:15:07Z"));
  expect((await store.listProjects()).map((p) => p.url)).toEqual([index]);
  expect(store.isIssueResource(state)).toBe(true);
  expect(store.isIssueResource(code)).toBe(true);
  const tasks = await store.listTasks(state);
  expect(tasks.map((item) => item.url)).toEqual([parcel, code]);
  expect(tasks.map((item) => item.task.id)).toEqual([parcel, code]);
  expect(tasks[1]?.task.parent).toBe(parcel);
  const item = await store.readTask(parcel);
  expect(toTaskView(item, project)).toMatchObject({
    id: parcel,
    title: "Collect parcel",
    state: "open",
    allDay: "2027-01-01",
    projectTitle: "Errands",
  });
  expect(item.task.attachments).toEqual([attachment]);
  expect(issueComments(item.task)[0]).toMatchObject({ author: webId, content: "Bring a bag" });
  await expect(store.readTask(`${state}#other`)).rejects.toMatchObject({ status: 404 });
  expect(
    pod.requests.some((r) => r.url.includes("#") || r.url.startsWith("https://other.example")),
  ).toBe(false);
  expect(pod.mutations()).toEqual([]);
});

it("only changes the requested issue and preserves the other issue, history and linked blank nodes", async () => {
  const { pod, store, project } = await setup(`${captured}\n${extra}`);
  const item = await store.readTask(parcel);
  const before = new Store([...item.dataset]);
  const saved = await store.updateTask(item, (task) => {
    task.title = "Get parcel";
    task.state = "closed";
    task.assignee = webId;
    task.attachments = [attachment, `${directory}notes`];
    addIssueComment(task, "Done", webId, "new", now);
  });
  expect(saved.url).toBe(parcel);
  expect(saved.task.state).toBe("closed");
  expect(saved.task.assignee).toBe(webId);
  expect(saved.task.attachments).toEqual([attachment, `${directory}notes`]);
  expect(saved.task.types.has(`${index}#status-done`)).toBe(false);
  expect(node(parcel, saved.dataset).iri(`${NS.WF}tracker`)).toBe(tracker);
  expect(node(parcel, saved.dataset).text(`${dc}title`)).toBe("Get parcel");
  expect(node(parcel, saved.dataset).text(`${NS.DCT}title`)).toBeUndefined();
  expect(
    issueComments(saved.task)
      .map((c) => c.content)
      .sort(),
  ).toEqual(["Bring a bag", "Done"]);
  expect(pod.mutations().map((r) => [r.method, r.url, r.headers.get("If-Match")])).toEqual([
    ["PUT", state, item.etag],
  ]);
  const after = await pod.dataset(state);
  const old = node(parcel, before);
  old.clear(`${dc}title`);
  old.types.delete(`${NS.WF}Open`);
  const added = node(parcel, after);
  for (const p of [`${dc}title`, `${NS.PROV}endedAtTime`, `${NS.DCT}modified`, `${NS.WF}assignee`])
    added.clear(p);
  added.types.delete(`${NS.WF}Closed`);
  added.iris(`${NS.WF}attachment`).delete(`${directory}notes`);
  added.iris(`${NS.WF}message`).delete(`${state}#msg-new`);
  const rest = [...after].filter((q) => q.subject.value !== `${state}#msg-new`);
  expect(isomorphic([...before], rest)).toBe(true);
  expect((await store.readTask(parcel)).task.state).toBe("closed");
  expect(await store.updateTask(saved, () => {})).toBe(saved);
  expect(store.canEdit(project, saved)).toBe(true);
});

it("adds a child under the file validator and rejects collisions and whole-file deletion", async () => {
  const { pod, store, project } = await setup();
  const original = await pod.dataset(state);
  const child = await store.createTask(
    project,
    {
      title: "Go out",
      state: "open",
      parent: parcel,
      priority: "high",
      assignee: webId,
      attachments: [attachment],
    },
    "42",
  );
  expect(child.url).toBe(`${state}#Iss42`);
  expect(child.task.id).toBe(child.url);
  expect(child.task.creator).toBe(webId);
  expect(child.task.created).toEqual(now);
  expect(child.task.priority).toBe("high");
  const graph = await pod.dataset(state);
  for (const quad of original) expect(graph.has(quad)).toBe(true);
  expect(node(parcel, graph).iris(`${NS.WF}dependent`).has(child.url)).toBe(true);
  expect(node(child.url, graph).text(`${dc}title`)).toBe("Go out");
  expect(node(child.url, graph).iris(`${NS.WF}attachment`).has(attachment)).toBe(true);
  expect((await store.listTasks(state)).length).toBe(3);
  await expect(
    store.createTask(project, { title: "Replacement", state: "open" }, "42"),
  ).rejects.toMatchObject({ status: 412 });
  await expect(store.deleteTask(child)).rejects.toMatchObject({ status: 409 });
  expect(pod.mutations().map((r) => r.url)).toEqual([state]);
  expect(pod.mutations()[0]?.headers.get("If-Match")).toBe('"1"');
});

it("rebases a sibling edit without applying stale changes to the same issue", async () => {
  const { store } = await setup();
  const [first, second] = await store.listTasks(state);
  if (!first || !second) throw new Error("Missing issues");
  await store.updateTask(first, (t) => {
    t.title = "Edited";
  });
  const saved = await store.updateTask(second, (t) => {
    t.state = "closed";
  });
  expect(node(parcel, saved.dataset).text(`${dc}title`)).toBe("Edited");
  expect(saved.task.state).toBe("closed");
  await expect(
    store.updateTask(first, (t) => {
      t.title = "Stale";
    }),
  ).rejects.toMatchObject({ status: 412 });
  await expect(
    store.updateTask({ ...saved, etag: null }, (t) => {
      t.title = "Missing";
    }),
  ).rejects.toThrow("ETag");
});

it("requires write permission even for an addition and never sends the fragment", async () => {
  const { store, project, pod } = await setup();
  pod.intercept = ({ url }) =>
    url === state
      ? new Response(captured, {
          headers: {
            ETag: '"1"',
            "Content-Type": "text/turtle",
            "WAC-Allow": 'user="read append",public=""',
          },
        })
      : undefined;
  const item = await store.readTask(code);
  expect(store.canEdit(project, item)).toBe(false);
  expect(store.canCreate(project)).toBe(false);
  await expect(
    store.updateTask(item, (t) => {
      t.title = "No";
    }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(store.createTask(project, { title: "No", state: "open" })).rejects.toMatchObject({
    status: 403,
  });
  expect(pod.mutations()).toEqual([]);
});

it("reads and edits a custom state and tagged title through the same task view and optimistic copy", async () => {
  const settings =
    config.replace("wf:initialState wf:Open", "wf:initialState <#Start>") +
    ` <#Start> rdfs:subClassOf wf:Open; wf:allowedTransitions ([wf:final <#End>]).
    <#End> rdfs:subClassOf wf:Closed.`;
  const { store, project } = await setup(
    captured
      .replace("a wf:Open;", "a <index.ttl#End>;")
      .replace('"Collect parcel"', '"Collect parcel"@en, "Colis"@fr'),
    settings,
  );
  const item = await store.readTask(parcel);
  expect(toTaskView(item, project).state).toBe("closed");
  expect(
    changeTask(item, (t) => {
      t.state = "open";
    }).task.status,
  ).toBe("Start");
  const saved = await store.updateTask(item, (t) => {
    t.title = "Pick up parcel";
    t.state = "open";
  });
  expect([...saved.task.types]).toEqual([`${index}#Start`]);
  const text = await serialize(saved.dataset);
  expect(text).toContain('"Pick up parcel"@en');
  expect(text).toContain('"Colis"@fr');
  expect(saved.task.status).toBe("Start");
});

it("uses one stable fragment in the Tasks cache while a create is pending and after save", async () => {
  const { store, project } = await setup();
  const notice = vi.fn();
  const cache = new TasksCache(store, notice, webId);
  await cache.start();
  await cache.loadTasks(project);
  const create = cache.prepareTaskCreate(
    project,
    { title: "Post letters", allDay: "2027-01-08" },
    undefined,
    { id: "letters", onConflict: vi.fn() },
  );
  const saving = create();
  const url = `${state}#Issletters`;
  const find = () => cache.getSnapshot().views.filter((v) => v.title === "Post letters");
  expect(find()).toMatchObject([{ url, id: url, allDay: "2027-01-08" }]);
  const saved = await saving;
  if (!saved) throw new Error("Missing issue");
  expect(find()).toMatchObject([{ url, id: url, allDay: "2027-01-08" }]);
  const plan = await cache.completeTask(saved);
  expect(plan?.kind).toBe("close");
  expect((await store.readTask(url)).task.status).toBe("Closed");
  if (!plan) throw new Error("Missing completion");
  expect(await cache.undoCompletion(saved, plan)).toBe(true);
  expect((await store.readTask(url)).task.status).toBe("Open");
  expect(notice).not.toHaveBeenCalled();
});

it("keeps the original tracker fields and updates the description read by the SolidOS settings form", async () => {
  const { store, project } = await setup();
  const changed = await store.updateProject(project, (t) => {
    t.title = "Parcels";
    t.description = "Out and about";
    t.defaultView = `${NS.WF}Task`;
  });
  expect(changed.tracker.description).toBe("Out and about");
  const settings = node(tracker, changed.dataset);
  expect(settings.text(`${NS.WF}description`)).toBe("Out and about");
  expect(settings.text(`${NS.DCT}title`)).toBe("Parcels");
  expect(settings.text(`${dc}title`)).toBeUndefined();
  for (const quad of project.dataset) expect(changed.dataset.has(quad)).toBe(true);
});

it("rejects a mismatched link, an unrecognised fragment and a changed permission before writing", async () => {
  const { store, project, pod } = await setup();
  const item = await store.readTask(parcel);
  await expect(
    store.updateTask(item, (t) => {
      t.project = `${index}#other`;
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    store.updateTask({ ...item, url: `${storage}unrelated.ttl#it` }, () => {}),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    store.updateTask({ ...item, url: `${state}#other` }, () => {}),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    store.updateProject(project, (t) => {
      t.stateStore = `${storage}other/`;
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(store.readTask(state)).rejects.toMatchObject({ status: 404 });
  pod.intercept = ({ url }) =>
    url === state
      ? new Response(captured, {
          headers: {
            "Content-Type": "text/turtle",
            "WAC-Allow": 'user="read", public=""',
          },
        })
      : undefined;
  await expect(
    store.updateTask(item, (t) => {
      t.title = "No";
    }),
  ).rejects.toMatchObject({ status: 403 });
  const cold = new IssuesTaskStore({ storage, webId, fetch: pod.fetch });
  const same = await cold.readProject(project.url);
  await expect(cold.createTask(same, { title: "No", state: "open" })).rejects.toMatchObject({
    status: 403,
  });
  expect(pod.mutations()).toEqual([]);
});

it("reads details by the full issue IRI and only unlinks the chosen attachment", async () => {
  const {store, project} = await setup(`${captured}\n${extra}`);
  const item = await store.readTask(parcel);
  expect(taskDetails(item.url,item.dataset)).toMatchObject({
    title:"Collect parcel", allDay:"2027-01-01", attachments:[attachment],
  });
  const result = await store.updateTask(item,t => {t.attachments = []});
  expect(result.task.attachments).toEqual([]);
  const links = [...node(parcel,result.dataset).nodes(`${NS.WF}attachment`)];
  expect(links).toHaveLength(1);
  expect(links[0]?.termType).toBe("BlankNode");
  expect(links[0]?.text(`${NS.RDFS}label`)).toBe("Other attachment");
  expect(store.canEdit(project,result)).toBe(true);
});

it("rejects a colliding comment id, keeping both the old message and unrelated data", async () => {
  const {store,pod}=await setup(`${captured}
    <#Iss1798673926575> wf:message <#msg-shared>.
    <#msg-shared> <http://rdfs.org/sioc/ns#content> "A sibling comment".
    <#msg-label> rdfs:label "Unrelated".`);
  const item=await store.readTask(parcel);
  const before=pod.files.get(state);
  for(const id of ["shared","label"]){
    await expect(store.updateTask(item,t=>addIssueComment(t,"Keep milk cold",webId,id,now))).rejects.toThrow(/in use/);
  }
  expect(pod.files.get(state)).toBe(before);
  const saved=await store.updateTask(item,t=>addIssueComment(t,"Keep milk cold",webId,"new",now));
  const after=pod.files.get(state);
  expect(await store.updateTask(saved,t=>addIssueComment(t," Keep milk cold ",webId,"new",new Date()))).toBe(saved);
  expect(pod.files.get(state)).toBe(after);
  await expect(store.updateTask(saved,t=>addIssueComment(t,"Other text",webId,"new",now))).rejects.toThrow(/in use/);
});

it("edits the selected description on a SolidOS tracker without discarding translations",async()=>{
  const {store, project}=await setup(captured,`${config}
    <#this> wf:description "Shopping"@en, "Courses"@fr.`);
  expect(project.tracker.description).toBe("Shopping");
  const updated=await store.updateProject(project,b=>{b.description="Market"});
  expect(updated.tracker.description).toBe("Market");
  const values=[...node(tracker,updated.dataset).nodes(`${NS.WF}description`)];
  expect(values.map(v=>v.value).sort()).toEqual(["Courses","Market"]);
  expect(await serialize(updated.dataset)).toContain('"Market"@en');
});

it("uses a fallback name at the pod origin", async () => {
  const doc = "https://example.com/index.ttl";
  const data = new Store();
  node(`${doc}#this`, data).setIri(`${NS.WF}stateStore`,"https://example.com/state.ttl");
  const board = new TaskTracker(`${doc}#this`, data, DataFactory);
  expect(board.title).toBe("Issues");
});
