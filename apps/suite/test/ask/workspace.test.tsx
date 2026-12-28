// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import type { AnswerModel, PodItem } from "@jeswr/pod-ask";
import { toast } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

const mocks = vi.hoisted(() => ({ connection: "online", read: vi.fn() }));
const session = {
  mode: "demo",
  webId: "https://pod.example/me",
  storageUrl: "https://pod.example/",
  displayName: "Alice Wilder",
};
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children, sidebar }: { children: ReactNode; sidebar: ReactNode }) => (
    <div>
      <nav>{sidebar}</nav>
      {children}
    </div>
  ),
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  PodSessionGate: ({ children }: { children: (value: typeof session) => ReactNode }) =>
    children(session),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => mocks.connection }));
vi.mock("../../src/apps/ask/lib/pod-items", () => ({ readPodItems: mocks.read }));
vi.mock("../../src/apps/ask/lib/demo-samples", () => ({ fillDemoSamples: async () => {} }));

import { AskApp, AskWorkspace } from "../../src/apps/ask/components/ask-app";
import { AskModelError } from "../../src/apps/ask/lib/model";
import { AskContext } from "../../src/apps/ask/state/ask-context";
import { AskController } from "../../src/apps/ask/state/controller";
import { setDateLocale } from "../../src/lib/dates";

const make = (kind: PodItem["kind"], app: string, title: string, rest: Partial<PodItem> = {}) => ({
  url: `https://pod.example/${app}/${encodeURIComponent(title)}#it`,
  kind,
  app,
  title,
  ...rest,
});
const items: PodItem[] = [
  make("other", "wallet", "Passport", {
    href: "/wallet",
    facts: [{ label: "expires", value: "2028-08-14", kind: "date" }],
  }),
  make("note", "notes", "Garden", { text: "Dana plants lavender in the garden." }),
  make("note", "docs", "Garden plan", { text: "A garden for the school." }),
  ...Array.from({ length: 8 }, (_, at) =>
    make("task", "tasks", `Garden job ${at + 1}`, { done: false, due: "2026-12-29" }),
  ),
  make("email", "mail", "Hello", {
    from: "Mallory Vane",
    date: "2026-12-20T09:00:00Z",
    text: "<script>alert(1)</script> The orchard is closed.",
  }),
];
const reading = { items, limited: false, inboxUnidentified: false };
const now = () => new Date("2026-12-23T12:00:00Z");

async function open(
  options: ConstructorParameters<typeof AskController>[0] = {},
  read: Partial<typeof reading> | null = {},
) {
  const controller = new AskController({ now, timeZone: "UTC", ...options });
  if (read) await controller.ready({ ...reading, ...read });
  const refresh = vi.fn();
  render(
    <AskContext value={controller}>
      <AskWorkspace onRefresh={refresh} />
    </AskContext>,
  );
  return { controller, refresh };
}
const box = () => screen.getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
async function ask(question: string) {
  fireEvent.change(box(), { target: { value: question } });
  await act(async () => fireEvent.keyDown(box(), { key: "Enter" }));
}
const touch = vi.fn(() => false);
beforeEach(() => {
  touch.mockReturnValue(false);
  vi.stubGlobal("matchMedia", () => ({ matches: touch() }));
  mocks.connection = "online";
  mocks.read.mockReset();
  history.replaceState(null, "", "/ask");
});
afterEach(cleanup);

it("starts with the question box and questions made from what is in the pod", async () => {
  await open();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
    "What would you like to know?",
  );
  const examples = within(screen.getByRole("region", { name: "Questions to try" }));
  const example = examples.getByRole("button", { name: "When does “Passport” expire?" });
  await act(async () => fireEvent.click(example));
  expect(box().value).toBe("When does “Passport” expire?");
  const answer = screen.getByRole("region", { name: "Answer" });
  expect(answer.textContent).toContain("“Passport” expires on Monday 14 August 2028.");
  expect(answer.textContent).toContain("Understood as: Expiry date about “Passport”");
  const link = screen.getByRole("link", { name: /Passport.*Expires Mon 14 Aug 2028/ });
  expect(link.getAttribute("href")).toBe("/wallet");
  expect(within(screen.getByRole("navigation")).getByRole("button").textContent).toBe(
    "When does “Passport” expire?",
  );
});
it("keeps the question in the address, where no server sees it", async () => {
  await open();
  await ask("When does my passport expire?");
  expect(location.pathname + location.search).toBe("/ask");
  expect(decodeURIComponent(location.hash)).toBe("#q=When does my passport expire?");
});
it("gives each question its own address, so that Back goes to the one before", async () => {
  await open();
  const shown = () => screen.queryByRole("region", { name: "Answer" })?.textContent ?? "";
  await ask("When does my passport expire?");
  await ask("garden");
  const back = async () => {
    await act(async () => {
      history.back();
      await new Promise((done) => addEventListener("popstate", done, { once: true }));
    });
  };
  await back();
  expect(box().value).toBe("When does my passport expire?");
  expect(shown()).toContain("14 August 2028");
  await back();
  expect(box().value).toBe("");
  expect(screen.getByRole("region", { name: "Questions to try" })).toBeTruthy();
  // Going to another page is not a question.
  await ask("When does my passport expire?");
  history.replaceState(null, "", "/home");
  await act(async () => dispatchEvent(new PopStateEvent("popstate")));
  expect(shown()).toContain("14 August 2028");
});
it("shows a follow-up as the whole question, there and in every link", async () => {
  await open();
  await ask("Which tasks are due this week?");
  await ask("And next week?");
  const asked = decodeURIComponent(location.hash.slice(3));
  expect(asked).toBe("Which tasks are due next week?");
  expect(screen.getByRole("region", { name: "Answer" }).textContent).toContain(asked);
  expect(screen.getByRole("link", { name: "Ask your agent instead" }).getAttribute("href")).toBe(
    `/agent/chat#q=${encodeURIComponent(asked)}`,
  );
});
it("makes room for the next question: selected after Enter, and cleared with a button", async () => {
  await open();
  expect(screen.queryByRole("button", { name: "Clear the question" })).toBeNull();
  await ask("When does my passport expire?");
  expect([box().selectionStart, box().selectionEnd]).toEqual([0, box().value.length]);
  fireEvent.click(button("Clear the question"));
  expect(box().value).toBe("");
  expect(document.activeElement).toBe(box());
  expect(screen.getByRole("region", { name: "Answer" }).textContent).toContain("14 August 2028");
});
it("puts the phone's keyboard away for the answer, and selects the question after that", async () => {
  touch.mockReturnValue(true);
  await open();
  box().focus();
  await ask("When does my passport expire?");
  expect(document.activeElement).not.toBe(box());
  act(() => box().focus());
  expect([box().selectionStart, box().selectionEnd]).toEqual([0, box().value.length]);
});
it("copies the answer, and says so when it can't", async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no"));
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  const [done, failed] = [vi.spyOn(toast, "success"), vi.spyOn(toast, "error")];
  try {
    await open();
    await ask("unicorn astrophysics");
    expect(screen.queryByRole("button", { name: "Copy the answer" })).toBeNull();
    await ask("When does my passport expire?");
    await act(async () => fireEvent.click(button("Copy the answer")));
    expect(writeText).toHaveBeenCalledWith("“Passport” expires on Monday 14 August 2028.");
    expect(done).toHaveBeenCalledWith("Answer copied");
    await act(async () => fireEvent.click(button("Copy the answer")));
    expect(failed).toHaveBeenCalledWith(expect.stringContaining("Select it"));
  } finally {
    vi.unstubAllGlobals();
  }
});
it("links the question to the agent, and shows a source in Drive when no app opens it", async () => {
  await open();
  await ask("Where is lavender & co?");
  const agent = screen.getByRole("link", { name: "Ask your agent instead" });
  expect(agent.getAttribute("href")).toBe("/agent/chat#q=Where%20is%20lavender%20%26%20co%3F");
  await ask("lavender");
  expect(screen.getByRole("link", { name: /Garden/ }).getAttribute("href")).toMatch(
    /^\/drive\/p\//,
  );
});
it("separates a booking from a price and explains what the agent will receive", async () => {
  const mail = make("email", "mail", "Roof repair", {
    from: "Valley Roofing",
    date: "2026-12-20T13:00:00Z",
    text: "The roof repair is booked for the 15th at 10am.",
  });
  const query = "How much is the roof repair?";
  await open({}, { items: [mail] });
  await ask(query);
  const answer = screen.getByRole("region", { name: "Answer" }).textContent;
  expect(answer).not.toContain("10am");
  expect(answer).toMatch(/can't|couldn't|nothing|didn't|found no/iu);
  const link = screen.getByRole("link", { name: "Ask your agent instead" });
  expect(link.getAttribute("href")).toBe(`/agent/chat#q=${encodeURIComponent(query)}`);
  expect(
    screen.getByText("Only your question opens in Chat. You choose whether to send it."),
  ).toBeTruthy();
});
it("shows a changed time with both sources, without the email sign-off", async () => {
  const checkup = make("event", "calendar", "Dentist check-up", {
    start: "2027-01-13T12:00:00Z",
    end: "2027-01-13T12:30:00Z",
  });
  const mail = make("email", "mail", "Your check-up", {
    from: "Firbank Dental",
    date: "2026-12-22T13:00:00Z",
    text: "Your check-up has been moved to Monday 18 January at 3pm.\nBest wishes,\nRose, Reception",
  });
  await open({}, { items: [checkup, mail] });
  await ask("When is my dentist check-up?");
  const answer = screen.getByRole("region", { name: "Answer" }).textContent;
  expect(answer).toContain("13 January");
  expect(answer).toContain("18 January");
  expect(answer).not.toContain("Rose, Reception");
  expect(screen.getByRole("link", { name: /Dentist check-up/ })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Your check-up/ })).toBeTruthy();
});
it("shows one invoice job and never treats a discount as the latest pay", async () => {
  const rows = [
    ["A1", "Bishop Hall", "Lift repair", "£450.00", "Yes"],
    ["A2", "River House", "Boiler repair", "£132.50", "No"],
  ];
  const bill = (title: string, value: number) =>
    make("transaction", "money", title, {
      amount: { value, currency: "GBP" },
      part: { payment: "urn:groceries" },
      date: "2026-12-20",
    });
  const sheet = make("sheet", "sheets", "Invoices", {
    text: rows.map((row) => row.join(", ")).join("\n"),
    tables: [{ columns: ["Invoice", "Customer", "Job", "Amount", "Paid"], rows }],
  });
  const earnings = make("transaction", "money", "Mill Studio", {
    date: "2026-12-10",
    amount: { value: 540, currency: "GBP" },
  });
  await open({}, { items: [sheet, bill("Food", -50), bill("Discount", 12), earnings] });
  const answer = () => screen.getByRole("region", { name: "Answer" }).textContent;
  await ask("How much is the boiler?");
  expect(answer()).toContain("£132.50");
  expect(answer()).not.toMatch(/Lift repair|£450/);
  await ask("When was I last paid?");
  expect(answer()).toContain("£540.00");
  expect(answer()).not.toContain("£12");
});
it("sends with Enter and the button, and adds a line with Shift+Enter or while composing", async () => {
  const { controller } = await open();
  expect((button("Ask") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(box(), { target: { value: "passport" } });
  fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
  fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
  fireEvent.keyDown(box(), { key: "a" });
  expect(controller.getSnapshot().status).toBe("idle");
  await act(async () => fireEvent.click(button("Ask")));
  expect(controller.getSnapshot().status).toBe("answered");
});
it("shows five of many sources until all are asked for, and an app filter that helps", async () => {
  await open();
  await ask("garden");
  expect(
    screen.getAllByRole("listitem").filter((row) => row.querySelector(".ask-source")),
  ).toHaveLength(5);
  await act(async () => fireEvent.click(button("Show all 10")));
  expect(document.querySelectorAll(".ask-source")).toHaveLength(10);
  const filter = within(screen.getByRole("group", { name: "Answer from" }));
  await act(async () => fireEvent.click(filter.getByRole("button", { name: "Notes" })));
  expect(document.querySelectorAll(".ask-source")).toHaveLength(1);
  expect(filter.getByRole("button", { name: "Notes" }).getAttribute("aria-pressed")).toBe("true");
  await act(async () => fireEvent.click(filter.getByRole("button", { name: "All apps" })));
  expect(screen.getByRole("region", { name: "Answer" }).textContent).toContain("10 things mention");
  // One source needs no filter.
  await ask("When does my passport expire?");
  expect(screen.queryByRole("group", { name: "Answer from" })).toBeNull();
});
it("says plainly when nothing matches, and what to try", async () => {
  const { controller } = await open();
  await ask("unicorn astrophysics");
  const answer = screen.getByRole("region", { name: "Answer" });
  expect(answer.textContent).toContain("Nothing in your pod mentions “unicorn”.");
  expect(answer.textContent).toContain("Try a name, a date or a different word.");
  expect(document.querySelectorAll(".ask-source")).toHaveLength(0);
  expect(
    within(screen.getByRole("region", { name: "Ask next" })).getAllByRole("button").length,
  ).toBeGreaterThan(0);
  await act(async () => controller.ask("passport", true, true, { scope: "notes" }));
  expect(answer.textContent).toContain("Only Notes was searched.");
});
it("renders text from the pod as text", async () => {
  await open();
  await ask("What did Mallory say?");
  expect(screen.getByRole("region", { name: "Answer" }).textContent).toContain("<script>alert(1)");
  expect(document.querySelector("script")).toBeNull();
});
it("keeps what it can and cannot do in one disclosure", async () => {
  const { refresh } = await open({}, { limited: true, inboxUnidentified: true });
  expect(screen.getByText(/Answers come only from your pod/)).toBeTruthy();
  const how = screen.getByText("How this works").closest("details") as HTMLDetailsElement;
  expect(how.open).toBe(false);
  expect(how.textContent).toContain("Some files were left out");
  expect(how.textContent).toContain("couldn't be read to find all of them");
  fireEvent.click(within(how).getByRole("button", { name: "Read my pod again", hidden: true }));
  expect(refresh).toHaveBeenCalledOnce();
});
it("says beside the answer when some files were not read", async () => {
  await open({}, { limited: true });
  await ask("When does my passport expire?");
  const region = () => screen.getByRole("region", { name: "Answer" });
  expect(region().textContent).toContain("Some of your files couldn't be read");
  cleanup();
  await open();
  await ask("When does my passport expire?");
  expect(region().textContent).not.toContain("couldn't be read");
});
it("says beside a closest match which words were not taken into account", async () => {
  await open();
  await ask("Has my passport not expired?");
  const { textContent } = screen.getByRole("region", { name: "Answer" });
  expect(textContent).toContain("“not”");
  expect(textContent).not.toMatch(/Yes|No\./);
});
it("says what to do with an empty pod, and when it is offline", async () => {
  mocks.connection = "offline";
  await open({}, { items: [] });
  expect(screen.getByText(/little to answer from yet/)).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("what was read from your pod before");
  cleanup();
  const { controller } = await open({}, null);
  expect(screen.getByRole("status").textContent).toContain("once it has read your pod");
  expect(screen.getByText(/Reading your pod. You can ask now/)).toBeTruthy();
  act(() => controller.progress({ read: 50, found: 90 }));
  expect(screen.getByText(/50 files so far/)).toBeTruthy();
});

const model = (answer: AnswerModel["answer"]) => ({ model: { answer: vi.fn(answer) } });
it("asks before anything goes to a model, then shows its answer with numbered sources", async () => {
  const options = model(async () => "In 2028 [1]. Invented claim [99].");
  await open(options);
  expect(screen.getByText(/Your question stays on this device/)).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Answer without AI" }));
  expect(screen.getByText(/Before anything is sent to an AI model, you are asked/)).toBeTruthy();
  await ask("When does my passport expire?");
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("listitem").textContent).toBe("Passport");
  expect(options.model.answer).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Allow" })));
  const answer = screen.getByRole("region", { name: "Answer" });
  expect(answer.textContent).toContain("In 2028.Source 1");
  expect(answer.textContent).toContain("No source for this");
  expect(answer.textContent).toContain("Written by an AI model.");
  fireEvent.click(screen.getByRole("switch", { name: "Answer without AI" }));
  expect(answer.textContent).toContain("Monday 14 August 2028");
});
it("answers without the model when it is refused, closed, offline or finds nothing", async () => {
  const options = model(async () => "I couldn't find that in your pod");
  const { controller } = await open(options);
  fireEvent.click(screen.getByRole("switch"));
  await ask("When does my passport expire?");
  await act(async () =>
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Answer without AI" }),
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  await ask("passport");
  await act(async () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }));
  expect(controller.getSnapshot().status).toBe("answered");
  await ask("When does my passport expire?");
  mocks.connection = "offline";
  await act(async () => controller.progress({ read: 1, found: 1 }));
  await act(async () =>
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Allow" })),
  );
  expect(options.model.answer).not.toHaveBeenCalled();
  mocks.connection = "online";
  await ask("passport");
  await act(async () => controller.consent());
  expect(screen.getByRole("region", { name: "Answer" }).textContent).toContain(
    "The AI model found no better answer in your pod.",
  );
});
it("keeps the answer from the pod when the model fails", async () => {
  const { controller } = await open(
    model(async () => {
      throw new AskModelError("rate-limited");
    }),
  );
  await act(async () => controller.ask("When does my passport expire?", false, true));
  await act(async () => controller.consent());
  expect(screen.getByText(/too many questions for now.*made without it/)).toBeTruthy();
  expect(screen.getByRole("region", { name: "Answer" }).textContent).toContain("14 August 2028");
});

it("writes the answer again when the dates in Settings change", async () => {
  mocks.read.mockResolvedValue(reading);
  await act(async () => {
    render(<AskApp />);
  });
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalled());
  await ask("When does my passport expire?");
  const answer = () => screen.getByRole("region", { name: "Answer" }).textContent;
  await vi.waitFor(() => expect(answer()).toContain("Monday 14 August 2028"));
  try {
    await act(async () => setDateLocale("en-US"));
    await vi.waitFor(() => expect(answer()).toContain("Monday, August 14, 2028"));
  } finally {
    await act(async () => setDateLocale(undefined));
  }
});
it("keeps a question through a failed reading of the pod, and answers it after a retry", async () => {
  let fail = (_: Error) => {};
  mocks.read.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  await act(async () => {
    render(<AskApp />);
  });
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalled());
  await ask("When does my passport expire?");
  expect(screen.getByLabelText("Reading your pod to answer…")).toBeTruthy();
  await act(async () => fail(new Error("offline")));
  expect(document.body.textContent).toContain("We couldn't read your pod");
  expect(screen.queryByLabelText("Reading your pod to answer…")).toBeNull();
  expect(box().value).toBe("When does my passport expire?");
  mocks.read.mockImplementationOnce(async (_session, { onProgress }) => {
    onProgress({ read: 1, found: 2 });
    onProgress({ read: 25, found: 26 });
    return reading;
  });
  await act(async () => fireEvent.click(button(/Try again|Retry/)));
  await vi.waitFor(() => expect(document.body.textContent).toContain("14 August 2028"));
  expect(document.body.textContent).not.toContain("We couldn't read your pod");
});
it("answers the question in the address again after coming back from a source", async () => {
  history.replaceState(null, "", `/ask#q=${encodeURIComponent("When does my passport expire?")}`);
  mocks.read.mockResolvedValue(reading);
  await act(async () => {
    render(<AskApp />);
  });
  await vi.waitFor(() => expect(document.body.textContent).toContain("14 August 2028"));
  expect(box().value).toBe("When does my passport expire?");
  cleanup();
  // A broken address is an empty question, not a broken page.
  history.replaceState(null, "", "/ask#q=%E0%A4%A");
  await act(async () => {
    render(<AskApp />);
  });
  expect(box().value).toBe("");
});

it("opens the app that can do what Ask only answers questions about", async () => {
  await open();
  fireEvent.change(box(), { target: { value: "Remind me to call Dana" } });
  fireEvent.submit(box().form as HTMLFormElement);
  const answer = screen.getByRole("region", { name: "Answer" });
  expect(within(answer).getByRole("link", { name: "Open Tasks" }).getAttribute("href")).toBe(
    "/tasks",
  );
  // It was understood, so other words are no help.
  expect(answer.textContent).not.toContain("Try a name");
});

it("gives no advice on wording when the answer is that there is nothing", async () => {
  await open();
  fireEvent.change(box(), { target: { value: "Do I have any trips in May?" } });
  fireEvent.submit(box().form as HTMLFormElement);
  const answer = screen.getByRole("region", { name: "Answer" });
  expect(answer.textContent).toContain("no trips");
  expect(answer.textContent).not.toContain("Try a name");
  expect(within(answer).queryByRole("link")).toBeNull();
});
