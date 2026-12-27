// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { FillView } from "../src/apps/forms/components/fill-view";
import { FillError, openForm, sendAnswer } from "../src/apps/forms/lib/data/fill";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { literal } from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";

const SHAPE = "https://alice.example/forms/tea.ttl#form";
const BOB = "https://bob.example/profile/card#me";
const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams({ form: "https://alice.example/forms/tea.ttl#form" }),
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () =>
    state.session ? { status: "ready", session: state.session } : { status: "signed-out" },
}));
vi.mock("../src/apps/forms/lib/data/fill", async (original) => ({
  ...(await original<typeof import("../src/apps/forms/lib/data/fill")>()),
  openForm: vi.fn(),
  sendAnswer: vi.fn(),
}));
vi.mock("../src/apps/forms/lib/data/open-store", () => ({ openForms: vi.fn() }));
const opening = vi.mocked(openForm);
const sending = vi.mocked(sendAnswer);
const form = buildForm(SHAPE, { label: "Tea" }, [["text", "Your name", { minCount: 1 }]]);
const signedIn = () => ({ webId: BOB, storageUrl: "https://bob.example/" });

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  state.session = undefined;
  opening.mockReset().mockResolvedValue({ model: form, route: "visitor" });
  sending.mockReset().mockResolvedValue(undefined);
  vi.mocked(openForms).mockReset();
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(cleanup);

const send = () => screen.getByRole("button", { name: "Send answers" });
async function answer(name = "Robin") {
  render(<FillView />);
  fireEvent.change(await screen.findByRole("textbox"), { target: { value: name } });
}
const sent = () => screen.findByRole("heading", { name: "Your answers were sent" });

it("sends once however often Send is pressed", async () => {
  let finish = () => {};
  sending.mockReturnValue(new Promise((resolve) => (finish = () => resolve(undefined))));
  await answer();
  const button = send();
  fireEvent.click(button);
  fireEvent.click(button);
  finish();
  await sent();
  expect(sending).toHaveBeenCalledTimes(1);
  // The next answer is another one, with an address of its own.
  fireEvent.click(screen.getByRole("button", { name: "Send another answer" }));
  const box = screen.getByRole("textbox") as HTMLInputElement;
  expect(box.value).toBe("");
  fireEvent.change(box, { target: { value: "Sam" } });
  fireEvent.click(send());
  await sent();
  expect(sending.mock.calls[1]?.[2].id).not.toBe(sending.mock.calls[0]?.[2].id);
});

it("keeps the words and sends the same answer again when it can't tell if one arrived", async () => {
  sending.mockRejectedValueOnce(new FillError("uncertain"));
  await answer();
  fireEvent.click(send());
  await screen.findByText(/couldn't tell whether your answers arrived/);
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Robin");
  fireEvent.click(send());
  await sent();
  const [first, second] = sending.mock.calls;
  expect(second?.[1]).toEqual(first?.[1]);
  expect(second?.[2].id).toBe(first?.[2].id);
});

it("keeps unsent words on the device, through a refusal and a new visit", async () => {
  sending.mockRejectedValue(new FillError("not-allowed", 403));
  await answer();
  fireEvent.click(send());
  await screen.findByText(/isn't taking answers any more. Your answers were not sent/);
  cleanup();
  render(<FillView />);
  expect(((await screen.findByRole("textbox")) as HTMLInputElement).value).toBe("Robin");
  fireEvent.click(screen.getByRole("button", { name: "Start again" }));
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
});

it("does not say who answered, or keep a copy, unless asked to", async () => {
  state.session = signedIn();
  await answer();
  fireEvent.click(send());
  await sent();
  expect(sending.mock.calls[0]?.[2]).not.toHaveProperty("sender");
  expect(openForms).not.toHaveBeenCalled();
});

it("says so when the copy could not be kept, and tries again without sending twice", async () => {
  state.session = signedIn();
  const keepCopy = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  vi.mocked(openForms).mockResolvedValue({ store: { keepCopy } } as never);
  await answer();
  fireEvent.click(screen.getByRole("checkbox", { name: /copy/i }));
  fireEvent.click(send());
  await sent();
  fireEvent.click(await screen.findByRole("button", { name: "Try the copy again" }));
  await waitFor(() => expect(screen.queryByText(/couldn't keep a copy/)).toBeNull());
  expect(keepCopy).toHaveBeenCalledTimes(2);
  expect(sending).toHaveBeenCalledTimes(1);
});

it("uses the person's account at another storage only after they agree", async () => {
  const grantResource = vi.fn(async () => ({ revoke: vi.fn() }));
  state.session = { ...signedIn(), mode: "solid", grantResource };
  opening.mockImplementation(async (_shape, _session, account) => {
    if (!account) throw new FillError("needs-account", 401);
    return { model: form, route: "account" };
  });
  render(<FillView />);
  await screen.findByRole("heading", { name: "This form isn't open to everyone" });
  expect(grantResource).not.toHaveBeenCalled();
  expect(opening.mock.calls.every(([, , account]) => !account)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /account/i }));
  await screen.findByRole("textbox");
  // The form, the place its answers go and the place its pictures are, and nothing else there.
  expect(grantResource.mock.calls).toEqual([
    ["https://alice.example/forms/tea.ttl"],
    ["https://alice.example/forms/tea-answers/"],
    ["https://alice.example/forms/tea-pictures/"],
  ]);
});

/** Two pages: the second only for people who are coming. */
const paged = () => {
  const group = `${SHAPE.split("#")[0]}#food`;
  const model = buildForm(SHAPE, { label: "Tea" }, [
    ["boolean", "Coming?", { minCount: 1 }],
    [
      "choice",
      "Eating?",
      { group, minCount: 1, other: true, options: [{ value: "Cake", termType: "Literal" }] },
    ],
  ]);
  const when = { question: model.fields[0]?.path as string, answers: ["true"] };
  return { ...model, thanks: "See you there!", groups: [{ iri: group, label: "Food", when }] };
};
it("takes people through the form a page at a time, and thanks them in the author's words", async () => {
  opening.mockResolvedValue({ model: paged(), route: "visitor" });
  render(<FillView />);
  const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("radio", { name: "Yes" }));
  expect(screen.getByRole("group", { name: "Page 1 of 2" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
  next();
  const page = await screen.findByRole("group", { name: "Page 2 of 2" });
  expect(document.activeElement).toBe(page);
  // Leaving out what this page needs keeps people on it, and says why.
  fireEvent.click(send());
  await screen.findByText("One answer needs another look.");
  fireEvent.click(screen.getByRole("radio", { name: "Other" }));
  fireEvent.click(send());
  await screen.findByText(/Write your own answer beside “Other”/);
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /^Your own answer/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Your own answer to Eating?" }), {
    target: { value: "Soup" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect((await screen.findByRole("radio", { name: "Yes" })).getAttribute("aria-checked")).toBe(
    "true",
  );
  next();
  expect(
    ((await screen.findByRole("textbox", { name: /^Your own answer/ })) as HTMLInputElement).value,
  ).toBe("Soup");
  fireEvent.click(send());
  await sent();
  expect(new Set(Object.values(sending.mock.calls[0]?.[1] ?? {}))).toEqual(
    new Set([true, "Other", "Soup"]),
  );
  screen.getByText("See you there!");
});
it("finishes on the first page for someone the rest isn't for", async () => {
  opening.mockResolvedValue({ model: paged(), route: "visitor" });
  render(<FillView />);
  fireEvent.click(await screen.findByRole("radio", { name: "No" }));
  expect(screen.queryByText(/^Page 1/)).toBeNull();
  fireEvent.click(send());
  await sent();
  expect(Object.values(sending.mock.calls[0]?.[1] ?? {})).toEqual([false]);
});
it("says that the last day for answers has passed, and shows the author what others see", async () => {
  const model = { ...form, closes: "2020-05-01" };
  opening.mockResolvedValue({ model, route: "visitor" });
  const page = render(<FillView />);
  await screen.findByText(/took answers until 1 May 2020|took answers until May 1, 2020/);
  expect(screen.queryByRole("textbox")).toBeNull();
  page.unmount();
  state.session = { webId: "https://alice.example/me", storageUrl: "https://alice.example/" };
  vi.mocked(openForms).mockResolvedValue({
    access: { read: async () => ({ status: "open", audience: { kind: "anyone" } }) },
  } as never);
  opening.mockResolvedValue({ model, route: "own" });
  render(<FillView />);
  await screen.findByText(/last day for answers has passed, so other people can't send any/);
  expect((send() as HTMLButtonElement).disabled).toBe(true);
});

it("lets someone who opened the form in time finish after its last day has ended", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 4, 1, 23, 59) });
  try {
    opening.mockResolvedValue({ model: { ...form, closes: "2027-05-01" }, route: "visitor" });
    const page = render(<FillView />);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Rob" } });
    vi.setSystemTime(new Date(2027, 4, 2, 0, 1));
    // Also when the whole page is drawn again, as it is when the tab comes back.
    page.rerender(<FillView />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Robin" } });
    fireEvent.click(send());
    await sent();
  } finally {
    vi.useRealTimers();
  }
});

describe("grids, files and marks", () => {
  const Folder = "https://alice.example/forms/tea-answers/";
  const picker = (page: HTMLElement) => page.querySelector("input[type=file]") as HTMLInputElement;
  const choose = (page: HTMLElement, ...files: File[]) =>
    fireEvent.change(picker(page), { target: { files } });
  const fetched = vi.fn();
  beforeEach(() => {
    fetched.mockReset().mockImplementation(async () => new Response(null, { status: 201 }));
    // The demo's own form: files go through the session, with no visitor's address checks.
    state.session = { webId: BOB, storageUrl: "https://alice.example/", fetch: fetched };
    vi.mocked(openForms).mockResolvedValue({
      access: { read: async () => ({ status: "open" }) },
    } as never);
  });

  it("asks for each row of a grid, by keyboard focus and in words", async () => {
    const rows = [
      { id: "a", label: "Food" },
      { id: "b", label: "Music" },
    ];
    const options = ["Bad", "Good"].map(literal);
    const model = buildForm(SHAPE, { label: "Tea" }, [
      ["grid", "How was it?", { rows, options, minCount: 1 }],
      ["ticks", "Again?", { rows: rows.slice(1), options }],
      ["grid", "Optional", { rows: rows.slice(0, 1), options }],
    ]);
    opening.mockResolvedValue({ model, route: "own" });
    render(<FillView />);
    const first = await screen.findByRole("group", { name: /^How was it/ });
    fireEvent.click(within(first).getAllByRole("radio", { name: "Good" })[0] as HTMLElement);
    fireEvent.click(send());
    await screen.findByText("Please answer every row.");
    const music = within(first).getByRole("radiogroup", { name: /^Music/ });
    expect(music.contains(document.activeElement)).toBe(true);
    expect(within(first).getAllByText("Not answered yet")).toHaveLength(1);
    fireEvent.click(within(music).getByRole("radio", { name: "Bad" }));
    for (const box of within(screen.getByRole("group", { name: "Again?" })).getAllByRole(
      "checkbox",
    ))
      fireEvent.click(box);
    fireEvent.click(screen.getByRole("checkbox", { name: "Bad" }));
    // An optional answer can be taken back.
    const optional = screen.getByRole("group", { name: "Optional" });
    fireEvent.click(within(optional).getByRole("radio", { name: "Bad" }));
    fireEvent.click(within(optional).getByRole("button", { name: "Clear answer" }));
    fireEvent.click(send());
    await sent();
    expect(Object.values(sending.mock.calls[0]?.[1] ?? {})).toEqual(["Good", "Bad", ["Good"]]);
  });

  it("sends files first, once each, and says that they aren't kept on the device", async () => {
    const model = buildForm(SHAPE, { label: "Tea" }, [
      ["text", "Name"],
      ["file", "Photos", { files: "pictures", maxCount: 5 }],
    ]);
    opening.mockResolvedValue({ model, route: "own" });
    const { container } = render(<FillView />);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Robin" } });
    const photo = (name: string) => new File(["x"], name, { type: "image/png" });
    choose(container, photo("a.png"), new File(["x"], "b.txt", { type: "text/plain" }));
    await screen.findByText("“b.txt” isn't a picture.");
    choose(container, photo("b.png"));
    fireEvent.click(screen.getByRole("button", { name: "Remove a.png" }));
    choose(container, photo("c.png"));
    expect(screen.queryByText(/isn't a picture/)).toBeNull();
    // The second one doesn't arrive at first.
    fetched
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockRejectedValueOnce(new TypeError("offline"));
    fireEvent.click(send());
    await screen.findByText(/A file didn't arrive/);
    screen.getByText(/One file has arrived already, and can't be taken back\./);
    expect(sending).not.toHaveBeenCalled();
    fireEvent.click(send());
    await sent();
    expect(fetched).toHaveBeenCalledTimes(3);
    const { files } = sending.mock.calls[0]?.[2] ?? {};
    expect([...(files?.values() ?? [])]).toEqual(["b.png", "c.png"]);
    for (const url of files?.keys() ?? []) expect(url.startsWith(Folder)).toBe(true);

    // A new visit has the words, and asks for the files again.
    fireEvent.click(screen.getByRole("button", { name: "Send another answer" }));
    choose(container, photo("d.png"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Sam" } });
    cleanup();
    render(<FillView />);
    await screen.findByText(/Files aren't kept, so choose them again/);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Sam");
    expect(screen.queryByText("d.png")).toBeNull();
  });

  it("takes files that are dropped, up to the most the author asked for", async () => {
    const model = buildForm(SHAPE, { label: "Tea" }, [["file", "Photo", { minCount: 1 }]]);
    opening.mockResolvedValue({ model, route: "own" });
    const { container } = render(<FillView />);
    fireEvent.click(await screen.findByRole("button", { name: "Send answers" }));
    await screen.findByText("Please choose a file.");
    expect(document.activeElement?.textContent).toContain("Choose a file");
    const zone = container.querySelector(".fm-files") as HTMLElement;
    const over = { types: ["Files"], files: [new File(["x"], "a.txt"), new File(["x"], "b.txt")] };
    fireEvent.dragOver(zone, { dataTransfer: { types: ["text/plain"] } });
    expect(zone.dataset.over).toBeUndefined();
    fireEvent.dragOver(zone, { dataTransfer: over });
    expect(zone.dataset.over).toBe("true");
    fireEvent.dragLeave(zone);
    fireEvent.drop(zone, { dataTransfer: over });
    await screen.findByText("“b.txt” wasn't added: one file is the most.");
    expect(screen.getByRole("list", { name: "Files to send" }).textContent).toContain("a.txt");
    // There is no room for another, so the keyboard goes to what can be done now.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove a.txt" })),
    );
  });

  it("forgets words that were typed when the question didn't ask for a file yet", async () => {
    const model = buildForm(SHAPE, { label: "Tea" }, [["iri", "Your work"]]);
    opening.mockResolvedValue({ model, route: "own" });
    render(<FillView />);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "example.org" } });
    cleanup();
    const files = model.fields.map((field) => ({ ...field, files: "any" as const }));
    opening.mockResolvedValue({ model: { ...model, fields: files }, route: "own" });
    render(<FillView />);
    fireEvent.click(await screen.findByRole("button", { name: "Send answers" }));
    await sent();
    expect(sending.mock.calls[0]?.[1]).toEqual({});
  });

  it("shows marks only when the author lets people see them", async () => {
    state.session = undefined;
    const asks = buildForm(SHAPE, { label: "Tea" }, [
      ["text", "Capital?", { right: ["Paris"], marks: 2 }],
    ]);
    const model = { ...asks, quiz: { shown: true } };
    opening.mockResolvedValue({ model, route: "visitor" });
    await answer("Lyon");
    screen.getByText("2 marks");
    fireEvent.click(send());
    await sent();
    const marks = screen.getByRole("region", { name: "Your marks" });
    expect(marks.textContent).toContain("You got 0 of 2 marks");
    expect(marks.textContent).toContain("Right answer: Paris");
    cleanup();
    opening.mockResolvedValue({ model: { ...asks, quiz: { shown: false } }, route: "visitor" });
    await answer("Paris");
    fireEvent.click(send());
    await sent();
    screen.getByText(/Whoever made it sees your marks/);
    expect(screen.queryByRole("region", { name: "Your marks" })).toBeNull();
  });
});
