// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OpenedWorkbook, WorkbookService } from "../src/apps/sheets/lib/contract";
import { createPendingSaves } from "../src/apps/sheets/lib/pending-saves";
import { useWorkbookService, WorkbookServiceProvider } from "../src/apps/sheets/state/service";
import type { PodSession } from "../src/lib/session/pod-session";
import { ownUnsaved } from "../src/shell/lib/unsaved";
import { harness, snapshot, WEBID } from "./sheets-workbook-helpers";
import { clearMessages, messages, tryAgain } from "./unsaved-toasts";

afterEach(() => {
  cleanup();
  clearMessages();
});

it("shows a closed spreadsheet's failed save anywhere, until it is saved or the account ends", async () => {
  const { pod, options, service: seed } = await harness();
  const book: OpenedWorkbook = await seed.create({ title: "Budget", snapshot: snapshot() });
  let offline = true;
  const session = {
    mode: "demo",
    webId: WEBID,
    storageUrl: options.podRoot,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      if (offline && init?.method === "PUT") throw new TypeError("offline");
      return pod.fetch(input, init);
    },
    subscribe: () => () => {},
  } as unknown as PodSession;
  let service!: WorkbookService;
  function Probe() {
    service = useWorkbookService();
    return null;
  }
  const page = render(
    <WorkbookServiceProvider session={session}>
      <Probe />
    </WorkbookServiceProvider>,
  );
  const signOut = ownUnsaved(() => session);
  const entry = createPendingSaves().acquire(service, book);
  const leave = async (cells: string) => {
    const detach = entry.subscribe(() => {});
    entry.schedule(() => snapshot(cells));
    detach();
    await vi.waitFor(() =>
      expect(messages()).toEqual(["We couldn't save your spreadsheet Budget."]),
    );
  };
  page.unmount();
  await leave("First\nedit");
  offline = false;
  tryAgain("Budget");
  await vi.waitFor(() => expect(messages()).toEqual(["Saved your spreadsheet Budget"]));
  clearMessages();
  ownUnsaved(() => session);
  offline = true;
  await leave("Second\nedit");
  signOut();
  expect(messages()).toEqual([]);
});
