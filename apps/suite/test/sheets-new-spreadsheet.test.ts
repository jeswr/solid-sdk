// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  service: {
    create: vi.fn(async () => ({ container: "https://alice.example/sheets/a/" })),
    createFromCsv: vi.fn(async () => ({ container: "https://alice.example/sheets/b/" })),
  },
  fetch: vi.fn(),
  replace: vi.fn(),
  session: undefined as unknown,
}));
vi.mock("@/lib/session/pod-session", () => ({ usePodSessionState: () => mocks.session }));
vi.mock("next/navigation", () => {
  const router = { replace: mocks.replace };
  return { useRouter: () => router };
});
vi.mock("../src/apps/sheets/state/service", () => ({ useWorkbookService: () => mocks.service }));

import { NewSpreadsheet } from "../src/apps/sheets/components/new-spreadsheet";
import { workbookHref } from "../src/apps/sheets/lib/routes";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = {
    status: "ready",
    session: { fetch: mocks.fetch, storageUrl: "https://alice.example/" },
  };
  mocks.fetch.mockImplementation(async () => new Response("a,b\n1,2", { headers: {} }));
});
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((item) => item.textContent === text) as Element;
const settled = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));

it("asks before it reads an address outside the account's own storage", async () => {
  const src = "https://other.example/data/Rents.csv";
  for (const given of [src, encodeRef(src)]) {
    vi.clearAllMocks();
    const ui = await mount(h(NewSpreadsheet, { src: given }));
    await settled();
    expect(document.body.textContent).toContain(src);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.service.createFromCsv).not.toHaveBeenCalled();
    await click(button("Create spreadsheet"));
    await settled();
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(src);
    expect(mocks.service.createFromCsv).toHaveBeenCalledWith({
      title: "Rents",
      csv: "a,b\n1,2",
      delimiter: undefined,
    });
    expect(mocks.replace).toHaveBeenCalledWith(workbookHref("https://alice.example/sheets/b/"));
    await ui.unmount();
  }
});

it("opens a file of the account's own, and an empty spreadsheet, straight away", async () => {
  const own = await mount(h(NewSpreadsheet, { src: "https://alice.example/files/r.csv" }));
  await settled();
  expect(mocks.service.createFromCsv).toHaveBeenCalledOnce();
  await own.unmount();
  const empty = await mount(h(NewSpreadsheet));
  await settled();
  expect(mocks.service.create).toHaveBeenCalledExactlyOnceWith({ title: "Untitled spreadsheet" });
  await empty.unmount();
});

it("waits for the account, and offers another try when it goes wrong", async () => {
  mocks.session = { status: "loading" };
  const ui = await mount(h(NewSpreadsheet, { src: "https://other.example/a.csv" }));
  expect(document.body.textContent).toContain("Creating your spreadsheet…");
  await ui.unmount();
  mocks.session = {
    status: "ready",
    session: { fetch: mocks.fetch, storageUrl: "https://alice.example/" },
  };
  mocks.fetch.mockResolvedValueOnce(new Response("", { status: 404 }));
  const failed = await mount(h(NewSpreadsheet, { src: "https://alice.example/files/r.csv" }));
  await settled();
  expect(document.body.textContent).toContain("Couldn't create this spreadsheet");
  await click(button("Retry"));
  await settled();
  expect(mocks.replace).toHaveBeenCalledOnce();
  await failed.unmount();
  for (const src of ["ftp://x.example/a", "%%%"]) {
    const bad = await mount(h(NewSpreadsheet, { src }));
    await settled();
    expect(document.body.textContent).toContain("Couldn't create this spreadsheet");
    await bad.unmount();
  }
});
