// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import { writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import { buildNote } from "../src/apps/notes/lib/model/note";
import { SuiteChip, useChipSearch } from "../src/components/chips";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import { ABSENT } from "../src/lib/session/extension-session";
import { SessionContext } from "../src/lib/session/shell-pod-session";
import type { PodSession } from "../src/lib/session/types";
import { act, deferred, mount } from "./drive-ui-dom";

const root = "https://notes.example/alice/";
const original = `${root}notes/travel.ttl`;
const archived = `${root}notes/archive/travel.ttl`;
const search = vi.hoisted(() => vi.fn());
vi.mock("../src/shell/search/search-context", () => ({
  useOptionalShellSearchSource: () => ({ search }),
}));

function fixture() {
  const pod = createDemoPod({ root });
  const http = vi.fn(pod.fetch);
  let active = true;
  const session: PodSession = {
    mode: "demo",
    storageUrl: root,
    displayName: "Alice",
    webId: `${root}profile/card#me`,
    fetch: http,
    subscribe: () => () => {},
    reset: async () => {},
    active: () => active,
  };
  const put = (url: string, title: string) =>
    writeRdf(url, buildNote(url, { title }), { fetchImpl: pod.fetch, createOnly: true });
  const show = (url = original) =>
    mount(
      <SessionContext
        value={{ status: "ready", session, extension: ABSENT, connectExtension: async () => {} }}
      >
        <SuiteChip reference={{ iri: `${url}#it`, label: "Travel", kind: "note" }} />
      </SessionContext>,
    );
  return {
    http,
    put,
    show,
    pod,
    session,
    leave: () => {
      active = false;
    },
  };
}

it("keeps the saved chip label for an ambiguous old address and lets Notes offer the choices", async () => {
  const f = fixture();
  await f.put(archived, "Last summer");
  await f.put(archived.replace("travel.ttl", "travel-2.ttl"), "Family holiday");
  const ui = await f.show();
  await act(async () => ui.host.querySelector("a")?.focus());
  expect(ui.host.querySelector("a")?.textContent).toBe("Travel");
  expect(ui.host.querySelector("a")?.getAttribute("href")).toBe(`/notes/n/${encodeRef(original)}`);
  expect(document.body.textContent).not.toContain("Last summer");
  expect(document.body.textContent).not.toContain("Deleted");
  expect(f.http.mock.calls.some(([input]) => String(input).includes(".trash"))).toBe(false);
});

it("previews an unambiguous archived note even after a title change", async () => {
  const f = fixture();
  await f.put(archived, "Last summer");
  await f.put(archived.replace("travel.ttl", "travel-plans.ttl"), "Plans");
  const ui = await f.show();
  await vi.waitFor(() => expect(ui.host.querySelector("a")?.textContent).toBe("Last summer"));
  expect(ui.host.querySelector("a")?.getAttribute("href")).toBe(`/notes/n/${encodeRef(original)}`);
});

it.each([
  "initial",
  "archive",
])("does not show a late %s chip preview to a different account", async (stage) => {
  const f = fixture();
  const url = stage === "initial" ? original : archived;
  await f.put(url, "Private itinerary");
  const reply = deferred<Response>();
  f.http.mockImplementation((input, init) =>
    String(input).split("#")[0] === url ? reply.promise : f.pod.fetch(input, init),
  );
  const ui = await f.show();
  await vi.waitFor(() =>
    expect(f.http.mock.calls.some(([input]) => String(input).startsWith(url))).toBe(true),
  );
  f.leave();
  await act(async () => reply.resolve(await f.pod.fetch(url)));
  expect(ui.host.textContent).not.toContain("Private itinerary");
});

it("does not offer a note found after the account changed", async () => {
  const f = fixture();
  const reply = deferred<unknown>();
  search.mockReturnValueOnce(reply.promise);
  let find!: ReturnType<typeof useChipSearch>;
  function Picker() {
    find = useChipSearch(f.session);
    return null;
  }
  await mount(<Picker />);
  const found = find("Travel", new AbortController().signal);
  await vi.waitFor(() => expect(search).toHaveBeenCalled());
  f.leave();
  reply.resolve({
    source: "local",
    results: [{ id: original, title: "Travel", type: "note", app: "notes" }],
  });
  expect(await found).toEqual([]);
});
