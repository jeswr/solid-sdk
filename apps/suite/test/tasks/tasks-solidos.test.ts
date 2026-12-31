// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { discoverIssues } from "../../src/apps/tasks/lib/issues/discovery";
import { IssuesTaskStore } from "../../src/apps/tasks/lib/issues/store";
import { NS, node, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TypeIndex } from "../../src/apps/tasks/lib/model/type-index";
import { storage, webId } from "./pod";
import { issuesFixture } from "./tasks-issues-fixtures";

const privateIndex = `${storage}settings/privateTypeIndex.ttl`;
const publicIndex = `${storage}settings/publicTypeIndex.ttl`;
const directory = `${storage}Planning/`;
const index = `${directory}index.ttl`;
const tracker = `${index}#this`;
const klass = `${NS.WF}Tracker`;

// mashlib 3.1.2 with issue-pane 4.1.0, Settings → private link to this tracker.
// The two statements written by solid-ui 5.1.0 omit solid:TypeRegistration.
const registration = `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
<> a solid:TypeIndex, solid:UnlistedDocument.
<#id1798672531145> solid:instance <../Planning/index.ttl#this>;
    solid:forClass <http://www.w3.org/2005/01/wf/flow#Tracker>.`;

it("recognises the private and public SolidOS links and keeps container discovery scoped", async () => {
  const { pod, store } = await issuesFixture();
  const profile = `${storage}profile/card`;
  const prefs = `${storage}settings/prefs.ttl`;
  pod.seed(
    profile,
    `<${webId}> <${NS.PIM}preferencesFile> <${prefs}>; <${NS.SOLID}publicTypeIndex> <${publicIndex}>.`,
  );
  pod.seed(prefs, `<${webId}> <${NS.SOLID}privateTypeIndex> <${privateIndex}>.`);
  pod.seed(
    privateIndex,
    `${registration}
    <#bad> solid:forClass <${klass}>; solid:instanceContainer <../wrong/>;
      solid:instance <../wrong.ttl>.
    <#literal> solid:forClass "${klass}"; solid:instance <../wrong.ttl#this>.
    <#literal-instance> solid:forClass <${klass}>; solid:instance "../wrong.ttl#this".
    <#other> solid:forClass <${NS.WF}Task>; solid:instance <../wrong.ttl#this>.`,
  );
  pod.seed(
    publicIndex,
    `${registration.replace("Planning", "Public")}
    <#folder> a solid:TypeRegistration; solid:forClass <${klass}>; solid:instanceContainer <../trackers/>.`,
  );
  const typeIndex = new TypeIndex(store.issuesIO, storage, webId, pod.ensurePrivateIndexAccess);
  const desired = { forClass: klass, kind: "instance" as const, location: tracker };
  expect(await typeIndex.locations(klass)).toEqual([
    desired,
    { ...desired, location: `${storage}Public/index.ttl#this` },
    { forClass: klass, kind: "instanceContainer", location: `${storage}trackers/` },
  ]);
  expect(await typeIndex.locations(`${NS.WF}Task`)).toEqual([]);
  expect(await discoverIssues(webId, store.issuesIO, storage)).toContain(
    `${storage}Public/index.ttl`,
  );
  expect(await typeIndex.registered([desired])).toBe(true);
  await typeIndex.register([desired]);
  pod.seed(profile, `<${webId}> <${NS.SOLID}privateTypeIndex> <${privateIndex}>.`);
  expect(await typeIndex.registered([desired])).toBe(true);
  expect(pod.mutations()).toEqual([]);
});

it("registers the actual tracker as well as the folder in the verified private index", async () => {
  const { pod, store } = await issuesFixture();
  const inbox = await store.bootstrapInbox();
  const project = await store.createProject("Groceries");
  const data = await pod.dataset(privateIndex);
  for (const { tracker } of [inbox, project]) {
    expect(
      [...data].some(({ subject }) => {
        const reg = node(subject.value, data);
        return (
          reg.iri(`${NS.SOLID}instance`) === tracker.id && reg.iri(`${NS.SOLID}forClass`) === klass
        );
      }),
    ).toBe(true);
  }
  expect(pod.privatePolicies.has(privateIndex)).toBe(true);
  expect(pod.files.has(publicIndex)).toBe(false);
  expect(await serialize(await pod.dataset(`${storage}profile/card`))).not.toContain(project.url);
});

it("lets the SolidOS outline load a task from the owner's index without copying its text", async () => {
  const { pod, store } = await issuesFixture();
  const inbox = await store.bootstrapInbox();
  const original = await pod.dataset(privateIndex);
  const trackerBefore = await pod.dataset(inbox.url);
  const link = `${NS.RDFS}seeAlso`;
  const added = await store.createTask(
    inbox,
    { state: "open", title: "Order stamps", description: "For the parcel" },
    "stamps",
  );
  const data = await pod.dataset(privateIndex);
  for (const q of original) expect(data.has(q)).toBe(true);
  expect([...node(inbox.tracker.id, data).iris(link)]).toEqual([added.url]);
  expect(data.size).toBe(original.size + 1);
  const visible = await pod.dataset(inbox.url);
  expect(visible.size).toBe(trackerBefore.size);
  for (const q of trackerBefore) expect(visible.has(q)).toBe(true);
  expect(node(added.task.id, await pod.dataset(added.url)).iri(`${NS.WF}tracker`)).toBe(
    inbox.tracker.id,
  );
  const body = await serialize(data);
  expect(body).not.toContain("Order stamps");
  expect(body).not.toContain("For the parcel");
  expect(pod.files.has(publicIndex)).toBe(false);
  const puts = () =>
    pod.requests.filter((r) => r.url === privateIndex && r.method === "PUT").length;
  const before = puts();
  const edited = await store.updateTask(added, (t) => {
    t.title = "Buy stamps";
  });
  expect(puts()).toBe(before);
  await store.deleteTask(edited);
  expect(node(inbox.tracker.id, await pod.dataset(privateIndex)).iris(link).size).toBe(0);
  expect(puts()).toBe(before + 1);
});

it("repairs a missing link after an older client saved the file, merging concurrent index edits", async () => {
  const { pod, store } = await issuesFixture();
  const inbox = await store.bootstrapInbox();
  const legacy = new TaskStore({ storage, webId, fetch: pod.fetch, typeIndex: false });
  const old = await legacy.createTask(inbox, { state: "open", title: "Older task" }, "old");
  let raced = false;
  pod.intercept = ({ method, url }) => {
    if (!raced && method === "PUT" && url === privateIndex) {
      raced = true;
      pod.seed(url, `${pod.files.get(url)?.body}\n<#other> <urn:foreign> "Keep".`);
      return new Response(null, { status: 412 });
    }
    return undefined;
  };
  await store.updateTask(old, (t) => {
    t.title = "Revised";
  });
  const data = await pod.dataset(privateIndex);
  expect(raced).toBe(true);
  expect(node(`${privateIndex}#other`, data).text("urn:foreign")).toBe("Keep");
  expect([...node(inbox.tracker.id, data).iris(`${NS.RDFS}seeAlso`)]).toEqual([old.url]);
});

it("saves tasks even when their private index cannot be verified and never indexes a shared tracker", async () => {
  const { pod, store, project } = await issuesFixture();
  const inbox = await store.bootstrapInbox();
  const before = pod.files.get(privateIndex);
  const denied = new IssuesTaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    ensurePrivateIndexAccess: async () => false,
  });
  const absent = new IssuesTaskStore({ storage, webId, fetch: pod.fetch });
  const disabled = new IssuesTaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    typeIndex: false,
    ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
  });
  for (const client of [denied, absent, disabled]) {
    const task = await client.createTask(inbox, { state: "open", title: "New task" });
    expect(pod.files.has(task.url)).toBe(true);
  }
  await store.createTask(project, { state: "open", title: "External issue" });
  expect(pod.files.get(privateIndex)).toBe(before);
  expect(pod.files.has(publicIndex)).toBe(false);
});

it("links older projects once when an Inbox with folder registrations is reopened", async () => {
  const { pod, store } = await issuesFixture();
  const legacy = new TaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
  });
  const inbox = await legacy.bootstrapInbox();
  const project = await legacy.createProject("Run errands");
  const stamp = await legacy.createTask(inbox, { title: "Stamps", state: "open" }, "stamps");
  const bread = await legacy.createTask(project, { title: "Bread", state: "open" }, "bread");
  pod.seed(`${inbox.tracker.stateStore}notes.ttl`, '<#it> <urn:memo> "Keep".');
  pod.seed(
    `${inbox.tracker.stateStore}alias.ttl`,
    (await serialize(stamp.dataset))
      .replaceAll(stamp.url, `${inbox.tracker.stateStore}alias.ttl`)
      .replace(inbox.tracker.id, project.tracker.id),
  );
  pod.seed(`${store.projects}foreign.ttl`, '<#this> <urn:thing> "Keep".');
  const previous = await pod.dataset(privateIndex);
  await store.bootstrapInbox();
  const data = await pod.dataset(privateIndex);
  for (const q of previous) expect(data.has(q)).toBe(true);
  const links = (id: string) => [...node(id, data).iris(`${NS.RDFS}seeAlso`)];
  expect(links(inbox.tracker.id)).toEqual([stamp.url]);
  expect(links(project.tracker.id)).toEqual([bread.url]);
  const places = await new TypeIndex(store.issuesIO, storage, webId).locations(klass);
  expect(
    places
      .filter((p) => p.kind === "instance")
      .map((p) => p.location)
      .sort(),
  ).toEqual([inbox.tracker.id, project.tracker.id].sort());
  pod.requests.length = 0;
  await store.bootstrapInbox();
  expect(pod.mutations()).toEqual([]);
  expect(pod.requests.map((r) => r.url)).not.toContain(bread.url);
});

it("does not add a task to the wrong tracker or rewrite the index on a missing link", async () => {
  const { pod,store } = await issuesFixture();
  const inbox = await store.bootstrapInbox();
  const legacy = new TaskStore({ storage,webId,fetch:pod.fetch,typeIndex:false });
  const a=await legacy.createTask(inbox,{title:"Legacy",state:"open"},"a");
  const b=await legacy.createTask(inbox,{title:"Linked elsewhere",state:"open"},"b");
  const before=pod.files.get(privateIndex);
  await store.updateTask(b,t=>{t.project=tracker});
  await store.deleteTask(a);
  expect(pod.files.get(privateIndex)).toBe(before);
});

it("opens and edits a linked issue in its own file even without a wf:Task type",async()=>{
  const {store,pod,project}=await issuesFixture();
  const container=project.tracker.stateStore as string;
  const url=`${container}existing.ttl`;
  const id=`${url}#issue`;
  pod.seed(url,`@prefix wf:<http://www.w3.org/2005/01/wf/flow#>.
    @prefix dc:<http://purl.org/dc/elements/1.1/>.
    <#issue> wf:tracker <${project.tracker.id}>; dc:title "One"@en, "Un"@fr; a wf:Open;
      wf:attachment <${container}ticket.txt>.
    <#it> wf:tracker <https://other.example/t#this>; dc:title "Other"; a wf:Open.
    <#log> wf:tracker <${project.tracker.id}>.
    <https://other.example/i#it> wf:tracker <${project.tracker.id}>; dc:title "External".`);
  const item=await store.readTask(url);
  expect(item.task.id).toBe(id);
  expect(item.task.title).toBe("One");
  expect((await store.listTasks(container)).map(t=>t.task.id)).toContain(id);
  const updated=await store.updateTask(item,t=>{
    t.title="Two";
    t.attachments=[`${container}picture.png`];
  });
  expect(updated.task.title).toBe("Two");
  expect(updated.task.attachments).toEqual([`${container}picture.png`]);
  expect(await serialize(updated.dataset)).toContain('"Un"@fr');
  const unrelated=node(`${url}#it`,updated.dataset);
  expect(unrelated.iri(`${NS.WF}tracker`)).toBe("https://other.example/t#this");
});
