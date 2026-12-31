// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { toast } from "@jeswr/suite-ui";
import { MissingEtagError, ResourceWriteError } from "@/lib/errors";
import { CustomWorkflowError, WorkflowError } from "@/lib/issues";
import { deferred } from "@/lib/test-utils-fake-pod-auth";
import IssueEditorPage from "./page";

const url = "https://pod.example/issues/one.ttl";
const person = "https://ada.example/card#me";
const assignee = "https://bea.example/card#me";
const previous = {
  url,
  etag: '"v1"',
  data: {
    title: " Existing ", state: "open", priority: "high", description: "    code block\n",
    assignee: "http://a%zz/",
  },
};
const store = {};
const session = {
  issueAssignments: {
    createFromUser: vi.fn(async () => ({ url })),
    updateFromUser: vi.fn(async () => ({})),
  },
  podFetch: vi.fn(),
};
const params = new URLSearchParams();
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useSearchParams: () => params, useRouter: () => router }));
vi.mock("@/components/session-provider", () => ({ useSession: () => session }));
vi.mock("@/components/use-productivity", () => ({
  useStore: () => store,
  useItem: () => ({ data: params.has("id") ? previous : undefined, loading: false }),
}));
vi.mock("@/components/use-people", () => ({
  usePeople: () => ({ data: [{ webId: person, label: "Ada", source: "contact" }] }),
}));
vi.mock("@jeswr/suite-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/suite-ui")>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));

it("keeps local creation as the default and shows who can see a selected board issue", async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const id = "https://pod.example/Planning/index.ttl#this";
  Object.assign(store, { trackerChoices: async () => [{ id, title: "Planning", initial: "open" }] });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<IssueEditorPage />));
    const selector = container.querySelector<HTMLSelectElement>("#issue-tracker")!;
    expect(selector.value).toBe("");
    expect(selector.textContent).toContain("Planning");
    await act(() => {
      selector.value = id;
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("People with access to this tracker");
    expect(container.querySelector<HTMLSelectElement>("#issue-state")!.value).toBe("open");
    const title = container.querySelector("#issue-title")!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Bake bread");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(session.issueAssignments.createFromUser).toHaveBeenCalledWith(
      store, expect.objectContaining({ title: "Bake bread", tracker: id, state: "open" }), [],
    );
  } finally {
    Reflect.deleteProperty(store, "trackerChoices");
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("offers only valid states and cannot delete the whole SolidOS board", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  params.set("id", "https://pod.example/Planning/state.ttl#Iss1");
  Object.assign(previous.data, { allowedStates: ["open", "closed"] });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() => root.render(<IssueEditorPage />));
    const states = container.querySelectorAll<HTMLOptionElement>("#issue-state option");
    expect([...states].map(s => s.value)).toEqual(["open", "closed"]);
    expect(container.textContent).not.toContain("Delete");
    expect(container.querySelector("#issue-tracker")).toBeNull();
  } finally {
    Reflect.deleteProperty(previous.data, "allowedStates");
    params.delete("id");
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(["create", "edit"])("sends only selected mentions to the %s operation", async (action) => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (action === "edit") params.set("id", url);
  const container = document.createElement("div");
  const root = createRoot(container);
  const input = async (selector: string, value: string) => {
    const field = container.querySelector(selector)!;
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    await act(() => { field.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  try {
    await act(() => root.render(<IssueEditorPage />));
    const title = container.querySelector<HTMLInputElement>("#issue-title")!;
    const assigneeField = container.querySelector<HTMLInputElement>("#issue-assignee")!;
    expect(assigneeField.type).toBe(action === "edit" ? "text" : "url");
    await input("#issue-title", "");
    expect(title.validity.valueMissing).toBe(true);
    const priority = container.querySelector<HTMLSelectElement>("#issue-priority")!;
    expect(priority.value).toBe(action === "edit" ? "high" : "");
    await act(() => {
      priority.value = action === "edit" ? "" : "medium";
      priority.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await input("#issue-title", "Triage");
    await input("#issue-assignee", assignee);
    expect(assigneeField.type).toBe("url");
    await input("#issue-description", "@https://unselected.example/card#me");
    const picker = '[role="combobox"][aria-label="Mention people"]';
    await input(picker, "Ada");
    const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true, bubbles: true });
    await act(() => { container.querySelector(picker)!.dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(true);
    await act(() => container.querySelector<HTMLButtonElement>('[aria-label="Search results"] button')!.click());
    await input(picker, "https://remove.example/#me");
    await act(() => container.querySelector<HTMLButtonElement>('[aria-label="Search results"] button')!.click());
    await act(() => container.querySelector<HTMLButtonElement>('[aria-label="Remove https://remove.example/#me"]')!.click());
    expect(session.podFetch).not.toHaveBeenCalled();
    await act(() => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const data = expect.objectContaining({
      title: "Triage", assignee, priority: action === "edit" ? undefined : "medium",
    });
    if (action === "create") {
      expect(session.issueAssignments.createFromUser).toHaveBeenCalledWith(store, data, [person]);
      expect(router.replace).toHaveBeenCalledWith(`/issues/edit?id=${encodeURIComponent(url)}`);
    } else {
      expect(session.issueAssignments.updateFromUser).toHaveBeenCalledWith(store, previous, data, [person]);
      expect(router.push).toHaveBeenCalledWith("/issues");
    }
    expect(container.querySelector('[aria-label="Selected people"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
    params.delete("id");
    vi.unstubAllGlobals();
  }
});

it("does not navigate away from a new editor when an older save completes", async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const pending = deferred<object>();
  session.issueAssignments.updateFromUser.mockReturnValueOnce(pending.promise);
  params.set("id", url);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() => root.render(<IssueEditorPage />));
    await act(() => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(session.issueAssignments.updateFromUser).toHaveBeenCalledOnce();
    params.delete("id");
    await act(() => root.render(<IssueEditorPage />));
    await act(async () => pending.resolve({}));
    expect(router.push).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    params.delete("id");
    vi.unstubAllGlobals();
  }
});

it.each([
  [new MissingEtagError(), /version tag \(ETag\).*safely/],
  [new ResourceWriteError(url, 412), /changed elsewhere/],
  [new WorkflowError(), /verify this task’s workflow.*Issues board/],
  [new CustomWorkflowError(), /Issues board.*custom workflow/],
] as const)("keeps the editor open and explains %s", async (error, message) => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  params.set("id", url);
  session.issueAssignments.updateFromUser.mockRejectedValueOnce(error);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() => root.render(<IssueEditorPage />));
    expect(container.querySelector("form")!.checkValidity()).toBe(true);
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(message));
    expect(toast.success).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(session.issueAssignments.updateFromUser).toHaveBeenCalledWith(
      store, previous, expect.objectContaining(previous.data), [],
    );
  } finally {
    await act(() => root.unmount());
    params.delete("id");
    vi.unstubAllGlobals();
  }
});

it("allows a state change without replacing an imported title the model couldn't read", async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  params.set("id", url);
  const original = previous.data.title;
  previous.data.title = "";
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() => root.render(<IssueEditorPage />));
    const state = container.querySelector<HTMLSelectElement>("#issue-state")!;
    await act(() => {
      state.value = "closed";
      state.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const form = container.querySelector("form")!;
    expect(form.checkValidity()).toBe(true);
    await act(async () => { form.requestSubmit(); });
    expect(session.issueAssignments.updateFromUser).toHaveBeenCalledWith(
      store, previous, expect.objectContaining({ ...previous.data, state: "closed" }), [],
    );
    expect(router.push).toHaveBeenCalledWith("/issues");
  } finally {
    await act(() => root.unmount());
    previous.data.title = original;
    params.delete("id");
    vi.unstubAllGlobals();
  }
});
