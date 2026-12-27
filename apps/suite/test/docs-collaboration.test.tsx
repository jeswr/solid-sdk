// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { Blob } from "node:buffer";
import type { Subscription } from "@jeswr/pod-notifications";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Doc, encodeStateAsUpdate } from "yjs";
import {
  act,
  cleanup,
  render,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { FakeRelay } from "../../../packages/y-solid/src/testRelay";
import { makeStorage, members, withRealtime } from "../../../packages/y-solid/src/testStorage";
import { DocumentPresence } from "../src/apps/docs/components/document-presence";
import { CollaborativeProvider, type Services } from "../src/apps/docs/editor/collaboration";
import { editorExtensions } from "../src/apps/docs/editor/extensions";
import { DocumentUpdateStore } from "../src/apps/docs/lib/model/update-store";

const clients: CollaborativeProvider[] = [];
const editors: Editor[] = [];
let relay: FakeRelay;
beforeEach(() => {
  relay = new FakeRelay();
  vi.stubGlobal("Blob", Blob);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
  for (const editor of editors.splice(0)) editor.destroy();
  for (const client of clients.splice(0)) {
    client.destroy();
    client.doc.destroy();
  }
  relay.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function client(services: Services, container: string, allowEmpty = true, check = async () => {}) {
  const session = new CollaborativeProvider(
    new Doc(),
    new DocumentUpdateStore(container, fetch, check, allowEmpty, "incarnation"),
    services,
    check,
    allowEmpty,
    "incarnation",
    () => {},
  );
  clients.push(session);
  return session;
}

it("6: two clients merge v1 and v2 by visible-only polling, compact and reopen", async () => {
  const { storage, container } = await makeStorage();
  const seed = new Doc();
  seed.getMap("document").set("instanceId", "incarnation");
  seed.getText().insert(0, "legacy");
  await storage.create(container, encodeStateAsUpdate(seed), {
    name: "000000000000001-00000000-0000-4000-8000-000000000001",
    contentType: "application/octet-stream",
  });
  seed.destroy();
  const a = client({ storage }, container, false);
  const b = client({ storage }, container, false);
  await Promise.all([a.whenSynced, b.whenSynced]);
  expect(a.mode).toBe("poll");
  expect(a.doc.getText().toString()).toBe("legacy");
  b.doc.getText().insert(6, " from Bob");
  await b.flush();
  const { startPollMerge } = await import("../src/apps/docs/lib/editor/poll-merge");
  vi.useFakeTimers();
  let visible = false;
  const stop = startPollMerge(() => a.sync(), {
    online: () => a.shouldPoll,
    visible: () => visible,
    onVisible: () => () => {},
  });
  try {
    await vi.advanceTimersByTimeAsync(30000);
    expect(a.doc.getText().toString()).toBe("legacy");
    visible = true;
    await vi.advanceTimersByTimeAsync(30000);
    expect(a.doc.getText().toString()).toBe("legacy from Bob");
  } finally {
    stop();
    vi.useRealTimers();
  }
  expect((await a.compact())?.url).toMatch(/ysnap$/);
  expect(await members(storage, container)).toHaveLength(1);
  const c = client({ storage }, container, false);
  await c.whenSynced;
  expect(c.doc.getText().toString()).toBe("legacy from Bob");
});

it("7: membership notifications merge a second writer without polling and close on account replacement", async () => {
  const { storage, container } = await makeStorage();
  const events = new Map<string, () => void>();
  const close = vi.fn(async () => {});
  const subscribe = vi.fn(
    async () =>
      ({
        state: "live",
        on: (event: string, callback: () => void) => {
          events.set(event, callback);
          return () => events.delete(event);
        },
        close,
      }) as unknown as Subscription,
  );
  const a = client({ storage, notifications: { subscribe } }, container);
  const b = client({ storage }, container);
  await Promise.all([a.whenSynced, b.whenSynced]);
  await vi.waitFor(() => expect(a.mode).toBe("updates"));
  expect(a.shouldPoll).toBe(false);
  b.doc.getText().insert(0, "Hello");
  await b.flush();
  events.get("change")?.();
  await vi.waitFor(() => expect(a.doc.getText().toString()).toBe("Hello"));
  a.destroy();
  expect(close).toHaveBeenCalledOnce();
  expect(events.size).toBe(0);
  b.doc.getText().insert(0, "Other account ");
  await b.flush();
  await a.sync();
  expect(a.doc.getText().toString()).toBe("Hello");
});

it("compacts during live editing and relays previously unseen log edits", async () => {
  const { storage: plain, container } = await makeStorage();
  const storage = withRealtime(plain, relay.endpoint);
  const services = {
    storage,
    fetch: relay.fetch,
    live: { WebSocket: relay.socketClass, roomTemplate: relay.roomTemplate },
  };
  const a = client(services, container);
  const b = client(services, container);
  await vi.waitFor(() => expect([a.mode, b.mode]).toEqual(["live", "live"]));
  a.doc.getText().insert(0, "Live");
  await a.flush();
  await vi.waitFor(() => expect(b.doc.getText().toString()).toBe("Live"));
  const writer = client({ storage: plain }, container, false);
  await writer.whenSynced;
  writer.doc.getText().insert(4, " and logged");
  await writer.flush();
  expect(a.doc.getText().toString()).toBe("Live");
  expect(await members(storage, container)).toHaveLength(2);
  const [snapshot, again] = await Promise.all([a.compact(), a.compact()]);
  expect(snapshot?.url).toMatch(/ysnap$/);
  expect(again).toEqual(snapshot);
  expect(await members(storage, container)).toEqual([snapshot?.url]);
  expect(a.mode).toBe("live");
  await vi.waitFor(() => expect(b.doc.getText().toString()).toBe("Live and logged"));
  const reopened = client({ storage: plain }, container, false);
  await reopened.whenSynced;
  expect(reopened.doc.getText().toString()).toBe("Live and logged");
});

it("keeps the selection and formatting when cursors connect and disconnect", async () => {
  const { storage, container } = await makeStorage();
  const local = client({ storage }, container);
  await local.whenSynced;
  const editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: editorExtensions(local.doc, fetch),
  });
  editors.push(editor);
  const session = { webId: "https://pod.example/profile#me", displayName: "Writer" };
  const presence = () =>
    render(
      <DocumentPresence awareness={local.provider.awareness} session={session} editor={editor} />,
    );
  editor.commands.insertContent("Selected text");
  editor.commands.selectAll();
  const all = editor.state.selection.toJSON();
  const view = presence();
  expect(editor.state.selection.toJSON()).toEqual(all);
  editor.commands.setFontFamily("Georgia, serif");
  expect(editor.state.selection.toJSON()).toEqual(all);
  view.unmount();
  expect(editor.state.selection.toJSON()).toEqual(all);
  editor.commands.setFontSize("14pt");
  const again = presence();
  editor.commands.setColor("red");
  again.unmount();
  expect(editor.state.selection.toJSON()).toEqual(all);
  expect(editor.state.doc.firstChild?.firstChild?.marks[0]?.attrs).toMatchObject({
    fontFamily: "Georgia, serif",
    fontSize: "14pt",
    color: "red",
  });
  editor.commands.setTextSelection({ from: 2, to: 5 });
  const range = presence();
  expect(editor.state.selection).toMatchObject({ from: 2, to: 5 });
  range.unmount();
  editor.commands.setTextSelection(3);
  editor.commands.toggleBold();
  const caret = presence();
  expect(editor.isActive("bold")).toBe(true);
  caret.unmount();
  expect(editor.isActive("bold")).toBe(true);
  editor.commands.setContent("<p>Map</p><hr><p>More</p>");
  editor.commands.setNodeSelection(5);
  const selected = editor.view.nodeDOM(5);
  const item = presence();
  expect(editor.view.nodeDOM(5)).toBe(selected);
  item.unmount();
  expect(editor.state.selection.toJSON()).toEqual({ type: "node", anchor: 5 });
  expect(editor.view.nodeDOM(5)).toBe(selected);
});

it("8: live editors converge, undo stays local, cursors and avatars clear, socket loss persists and reconnects", async () => {
  const { storage: plain, container } = await makeStorage();
  const storage = withRealtime(plain, relay.endpoint);
  const services = {
    storage,
    fetch: relay.fetch,
    live: {
      WebSocket: relay.socketClass,
      roomTemplate: relay.roomTemplate,
      reconnect: { initialMs: 10, maxMs: 100 },
    },
  };
  const a = client(services, container);
  const b = client(services, container);
  await vi.waitFor(() => expect([a.mode, b.mode]).toEqual(["live", "live"]));
  const alice = { webId: "https://alice.example/#me", displayName: "Alice" };
  const bob = { webId: "https://bob.example/#me", displayName: "Bob" };
  const editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: editorExtensions(a.doc, fetch),
  });
  editors.push(editor);
  editor.commands.insertContent("Start");
  await vi.waitFor(() => expect(b.doc.getXmlFragment("prosemirror").toString()).toContain("Start"));
  const other = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: editorExtensions(b.doc, fetch),
  });
  editors.push(other);
  const view = render(
    <DocumentPresence awareness={a.provider.awareness} session={alice} editor={editor} />,
  );
  const peers = render(
    <DocumentPresence awareness={b.provider.awareness} session={bob} editor={other} />,
  );
  await act(async () => {
    await vi.waitFor(() => {
      expect(
        a.provider.awareness.getStates().get(b.provider.awareness.clientID)?.user,
      ).toMatchObject({ name: bob.displayName });
      expect(
        b.provider.awareness.getStates().get(a.provider.awareness.clientID)?.user,
      ).toMatchObject({ name: alice.displayName });
    });
  });
  await vi.waitFor(() =>
    expect(view.container.querySelector('[aria-label="1 person here"]')?.textContent).toContain(
      "B",
    ),
  );
  // Being in a room says nothing about edit rights or whether someone is typing.
  expect(view.container.querySelector(".suite-presence-item")?.getAttribute("title")).toBe(
    bob.displayName,
  );
  await act(async () => {
    editor.commands.insertContentAt(1, "Alice ");
    other.commands.insertContentAt(6, " Bob");
  });
  await vi.waitFor(() => expect(editor.getText()).toBe("Alice Start Bob"));
  expect(other.getText()).toBe(editor.getText());
  await act(async () => {
    expect(editor.commands.undo()).toBe(true);
  });
  await vi.waitFor(() => expect(other.getText()).toBe(editor.getText()));
  expect(editor.getText()).not.toContain("Alice");
  expect(editor.getText()).toContain("Bob");
  await act(async () => {
    other.view.focus();
    other.commands.setTextSelection(2);
    await vi.waitFor(() =>
      expect(
        a.provider.awareness.getStates().get(b.provider.awareness.clientID)?.cursor,
      ).toBeTruthy(),
    );
  });
  await vi.waitFor(() =>
    expect(editor.view.dom.querySelector(".docs-remote-cursor")?.textContent).toBe("Bob"),
  );
  // The cursor is still there when its label fades. Searching or selecting
  // the page should then see only what the two writers put in the document.
  await vi.waitFor(
    () => {
      expect(editor.view.dom.querySelector(".docs-remote-cursor")?.textContent).toBe("");
      expect(editor.view.dom.textContent).toBe(editor.getText());
    },
    { timeout: 5000 },
  );
  await act(async () => {
    other.commands.setTextSelection(3);
  });
  await vi.waitFor(() =>
    expect(editor.view.dom.querySelector(".docs-remote-cursor")?.textContent).toBe("Bob"),
  );
  await act(async () => {
    peers.unmount();
    await vi.waitFor(() =>
      expect(a.provider.awareness.getStates().has(b.provider.awareness.clientID)).toBe(false),
    );
  });
  await vi.waitFor(() =>
    expect(view.container.querySelector('[aria-label="1 person here"]')).toBeNull(),
  );
  view.unmount();
  relay.refuseOpen = 1013;
  relay.dropAll();
  expect(a.shouldPoll).toBe(true);
  a.doc.getText().insert(0, "recovered");
  await a.flush();
  expect((await members(storage, container)).length).toBeGreaterThan(0);
  relay.refuseOpen = undefined;
  await vi.waitFor(() => {
    expect(a.mode).toBe("live");
    expect(b.mode).toBe("live");
    expect(b.doc.getText().toString()).toBe("recovered");
  });
  a.destroy();
  b.destroy();
  expect(relay.sockets.every((s) => s.listenerCount() === 0)).toBe(true);
});

it("rejects empty and incomplete logs and a foreign incarnation before any batch touches the editor", async () => {
  const { storage, container } = await makeStorage();
  await expect(client({ storage }, container, false).whenSynced).rejects.toThrow(/incomplete/);
  const seed = new Doc();
  seed.getText().insert(0, "must not be visible");
  await storage.create(container, encodeStateAsUpdate(seed), {
    contentType: "application/octet-stream",
  });
  seed.getMap("document").set("instanceId", "other");
  await storage.create(container, encodeStateAsUpdate(seed), {
    contentType: "application/octet-stream",
  });
  const reader = client({ storage }, container, false);
  await expect(reader.whenSynced).rejects.toThrow(/different document/);
  expect(reader.doc.getText().toString()).toBe("");
  seed.destroy();
});

it("closes a late subscription after leaving while the writer finishes", async () => {
  const { storage, container } = await makeStorage();
  const { promise, resolve } = Promise.withResolvers<Subscription>();
  const subscribe = vi.fn(() => promise);
  const a = client({ storage, notifications: { subscribe } }, container);
  await vi.waitFor(() => expect(subscribe).toHaveBeenCalledOnce());
  a.leave();
  const close = vi.fn(async () => {});
  resolve({ close } as unknown as Subscription);
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(a.mode).toBe("poll");
});
