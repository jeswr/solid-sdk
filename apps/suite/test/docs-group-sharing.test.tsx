// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import { readGrants, readScopedGrants } from "@jeswr/pod-access/roles";
import { serializeTurtle } from "@jeswr/solid-docs";
import { buildDocument } from "@jeswr/solid-docs/document";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { useDocumentSharing } from "../src/apps/docs/hooks/use-document-sharing";
import { docContainerUrls } from "../src/apps/docs/lib/model/layout";
import {
  applyDocumentSharing,
  loadDocumentSharing,
} from "../src/apps/docs/lib/sharing/document-sharing";
import type { SharingSession } from "../src/apps/drive/lib/sharing/adapter";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { groupDirectory } from "../src/shell/groups/client";

const layout = docContainerUrls(`${DEMO_ROOT}docs/launch.ttl`);
function DocsSharing({ session }: { session: SharingSession }) {
  const { button, dialog } = useDocumentSharing(
    session,
    layout.resource,
    "Launch plan",
    true,
    false,
  );
  return (
    <>
      {button}
      {dialog}
    </>
  );
}

// Each step reads and writes a whole pod, which takes longer than a second on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
beforeEach(() => {
  // The shared dialog picks a sheet or a dialog by viewport.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps a selected group with the document shown when Share opened", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session = { fetch: pod.fetch, storageUrl: DEMO_ROOT, webId: DEMO_WEBID };
  const group = await (await groupDirectory(session)).create("Readers", []);
  render(<DocsSharing session={session} />);
  const share = screen.getByRole("button", { name: "Share" });
  await waitFor(() => expect(share.getAttribute("aria-disabled")).toBe("false"));
  fireEvent.click(share);
  const picker = await screen.findByRole("combobox", { name: "Add people" });
  await waitFor(() => expect(picker.matches(":disabled")).toBe(false));
  fireEvent.focus(picker);
  fireEvent.change(picker, { target: { value: "Readers" } });
  fireEvent.click(await screen.findByRole("option", { name: /Readers/ }));
  const replacement = buildDocument(layout.resource, {
    ...layout,
    title: "Replacement",
    instanceId: "other",
    creator: DEMO_WEBID,
  });
  expect(
    (
      await pod.fetch(layout.resource, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await serializeTurtle(replacement),
      })
    ).ok,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Remove group access" }) ||
        screen.queryByText(/couldn't be fully saved|same document/i),
    ).toBeTruthy(),
  );
  for (const url of [layout.resource, layout.container]) {
    const { grants } = await readGrants(url, {
      fetch: session.fetch,
      root: DEMO_ROOT,
      kind: url.endsWith("/") ? "folder" : "resource",
    });
    expect(grants.some(({ agent }) => agent.type === "group" && agent.id === group.id)).toBe(false);
  }
});

it.each([
  "inherited",
  "explicit",
  "commenter",
])("shares and removes a group in Docs with %s child policies", async (policies) => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session = { fetch: pod.fetch, storageUrl: DEMO_ROOT, webId: DEMO_WEBID };
  const group = await (await groupDirectory(session)).create("Reviewers", []);
  const version = `${layout.versions}first.ttl`;
  await pod.fetch(version, { method: "PUT", body: "" });
  const children = [layout.updateLog, layout.assets, layout.comments, layout.versions];
  if (policies === "explicit") {
    for (const url of children) {
      const acl = `${url}.acl`;
      await pod.fetch(acl, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await writeWac(ownerPolicy(DEMO_WEBID, true), url, acl),
      });
    }
  }
  const person = "https://example.org/reader#me";
  if (policies === "commenter") {
    const start = await loadDocumentSharing(session, layout.resource);
    await applyDocumentSharing(session, start, {
      ...start.state,
      people: [...start.state.people, { webId: person, role: "commenter" }],
    });
  }
  async function checkGrants(shared: boolean) {
    if (policies === "commenter") {
      const current = await loadDocumentSharing(session, layout.resource);
      expect(current.state.people.find(({ webId }) => webId === person)?.role).toBe("commenter");
      expect(current.notice).toBeUndefined();
    }
    for (const url of [layout.resource, layout.container, ...children, version]) {
      if (policies === "commenter" && url === layout.comments) {
        const pair = await readScopedGrants(url, {
          fetch: pod.fetch,
          root: DEMO_ROOT,
          kind: "folder",
        });
        for (const scope of [pair.folder, pair.contents]) {
          expect(
            scope.filter((grant) => grant.agent.type === "group" && grant.agent.id === group.id),
          ).toMatchObject(shared ? [{ role: "viewer", inherited: false }] : []);
        }
        continue;
      }
      const { grants } = await readGrants(url, {
        fetch: pod.fetch,
        root: DEMO_ROOT,
        kind: url.endsWith("/") ? "folder" : "resource",
      });
      const held = grants.filter(
        (grant) => grant.agent.type === "group" && grant.agent.id === group.id,
      );
      const inherited = url === version || (policies !== "explicit" && children.includes(url));
      expect(held, url).toMatchObject(shared ? [{ role: "viewer", inherited }] : []);
    }
  }
  render(<DocsSharing session={session} />);
  const share = screen.getByRole("button", { name: "Share" });
  await waitFor(() => expect(share.getAttribute("aria-disabled")).toBe("false"));
  fireEvent.click(share);
  const picker = await screen.findByRole("combobox", { name: "Add people" });
  await waitFor(() => expect(picker.matches(":disabled")).toBe(false));
  fireEvent.focus(picker);
  fireEvent.change(picker, { target: { value: "Reviewers" } });
  fireEvent.click(await screen.findByRole("option", { name: /Reviewers/ }));
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  const remove = await screen.findByRole("button", { name: "Remove group access" });
  await checkGrants(true);
  expect(remove.matches(":disabled")).toBe(false);
  expect(remove.isConnected).toBe(true);
  fireEvent.click(remove);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Remove group access" })).toBeNull(),
  );
  await checkGrants(false);
});
