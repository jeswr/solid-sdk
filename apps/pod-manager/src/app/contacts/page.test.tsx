// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { buildPerson, parsePerson } from "@jeswr/solid-task-model/contacts";
import { act } from "react";
import { toast } from "@jeswr/suite-ui";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { contactsStore, type Contact } from "@/lib/contacts";
import { createMemoryPod, TEST_POD_ROOT, TEST_WEBID } from "@/lib/integrations/core/testing";
import { readResource, writeResource } from "@/lib/pod-data";
import type { StoredItem } from "@/lib/productivity-store";
import ContactsPage from "./page";
import ContactEditorPage from "./edit/page";

const url = TEST_POD_ROOT + "contacts/ada.ttl";
const params = new URLSearchParams({ id: url });
const router = { push: vi.fn() };
const fetchImpl = createMemoryPod().fetch;
const store = contactsStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl });
let item: StoredItem<Contact>;
vi.mock("next/navigation", () => ({ useSearchParams: () => params, useRouter: () => router }));
vi.mock("@/components/use-productivity", () => ({
  useStore: () => store,
  useItem: () => ({ data: item, loading: false }),
  useItems: () => ({ data: [item], loading: false }),
}));
vi.mock("@jeswr/suite-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/suite-ui")>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));

it("renders a DAV organization, edits it and clears it without leaving a placeholder", async () => {
  const card = { name: "Ada", organization: "Research", note: "Keep", emails: ["mailto:a@example.org"] };
  await writeResource(url, buildPerson(url, card), { fetchImpl, createOnly: true });
  item = (await store.read(url))!;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() => root.render(<ContactsPage />));
    expect(container.textContent).toContain("Research · a@example.org");
    for (const value of ["Design", ""]) {
      await act(() => root.render(<ContactEditorPage />));
      const org = container.querySelector<HTMLInputElement>("#contact-organization")!;
      expect(org.value).toBe(item.data.organization);
      expect(org.required).toBe(false);
      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(org, value);
        org.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(container.querySelector("form")!.checkValidity()).toBe(true);
      router.push.mockClear();
      await act(async () => {
        container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith("/contacts"));
      });
      item = (await store.read(url))!;
      const saved = parsePerson(url, (await readResource(url, fetchImpl)).dataset);
      expect(saved).toMatchObject({ name: card.name, note: card.note, emails: card.emails });
      expect(saved?.organization).toBe(value || undefined);
      await act(() => root.render(<ContactsPage />));
      expect(container.textContent).toContain(value ? "Design · a@example.org" : "a@example.org");
    }
    expect(container.textContent).not.toContain(" · ");
    expect(container.textContent).not.toContain("Design");
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("explains why a contact loaded without an ETag cannot be saved safely", async () => {
  vi.clearAllMocks();
  const other = TEST_POD_ROOT + "contacts/no-tag.ttl";
  const card = buildPerson(other, { name: "Grace" });
  await writeResource(other, card, { fetchImpl, createOnly: true });
  item = { url: other, etag: null, data: { fn: "Grace" } };
  params.set("id", other);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() => root.render(<ContactEditorPage />));
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    });
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/version tag \(ETag\).*safely/));
    expect(router.push).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    params.set("id", url);
    vi.unstubAllGlobals();
  }
});
