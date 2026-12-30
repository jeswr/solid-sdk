// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { discoverIssues } from "../../src/apps/tasks/lib/issues/discovery";
import { NS, node, serialize } from "../../src/apps/tasks/lib/model/rdf";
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
