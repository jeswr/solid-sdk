// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { CategoryView } from "@/app/my-data/[category]/category-view";
import MyDataPage from "@/app/my-data/page";
import ActivityPage from "@/app/activity/page";
import { notesStore } from "@/lib/notes";
import { createMemoryPod, TEST_POD_ROOT, TEST_WEBID } from "@/lib/integrations/core/testing";
import * as podData from "@/lib/pod-data";
import { readCache } from "@/lib/swr-cache";
import { useItem } from "./use-productivity";

const session = vi.hoisted(() => ({
  webId: "https://pod.example/profile#me",
  status: "logged-in",
  podFetch: vi.fn<typeof fetch>(),
}));
vi.mock("@/components/session-provider", () => ({ useSession: () => session }));
vi.mock("@/components/use-resource-notifications", () => ({ useResourceNotifications: () => {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(async () => {
  await act(() => root?.unmount());
  vi.restoreAllMocks();
  session.podFetch.mockReset();
  readCache.clearAll();
});

test("a resource without a note does not open as a blank editable note", async () => {
  const pod = createMemoryPod();
  const fetchImpl = vi.fn(pod.fetch);
  const store = notesStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl });
  const { url } = await store.create({ title: "Ideas", text: "original" });
  function Harness({ id }: { id?: string }) {
    const { data, error, loading } = useItem(store, id);
    return <span>{error ? "error" : loading ? "waiting" : data?.data.text ?? "blank"}</span>;
  }
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(<Harness />));
  expect(host.textContent).toBe("waiting");
  await act(async () => root.render(<Harness id={url} />));
  expect(host.textContent).toBe("original");
  fetchImpl.mockResolvedValueOnce(new Response("", { headers: { "content-type": "text/turtle" } }));
  await act(async () => root.render(<Harness id={`${TEST_POD_ROOT}notes/other.ttl`} />));
  expect(host.textContent).toBe("error");
});

test.each([
  ["category", <CategoryView key="category" categoryId="documents" />, "No documents items yet"],
  ["my data", <MyDataPage key="my-data" />, "Common"],
  ["activity", <ActivityPage key="activity" />, "Nothing has changed"],
] as const)("retries failed discovery on %s", async (_name, page, expected) => {
  session.podFetch
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response("", { headers: { "content-type": "text/turtle" } }));
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(page));
  expect(host.textContent).toContain("Something went wrong");
  const retry = host.querySelector("button");
  expect(retry?.textContent).toBe("Try again");
  await act(async () => retry?.click());
  expect(session.podFetch).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain(expected);
  expect(host.textContent).not.toContain("Something went wrong");
});

test("activity reports a failed refresh when every category fails and retries the listing", async () => {
  const container = "https://pod.example/calendar/";
  const empty = () => new Response("", { headers: { "content-type": "text/turtle" } });
  session.podFetch
    .mockResolvedValueOnce(empty())
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(empty());
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(<ActivityPage />));
  expect(host.textContent).toContain("Nothing has changed");
  await act(async () => {
    readCache.set(session.webId, "category-summaries", podData.summariseCategories([
      { forClass: "https://schema.org/Event", container },
    ]));
  });
  expect(host.textContent).toContain("Something went wrong");
  await act(async () => host.querySelector("button")?.click());
  expect(session.podFetch.mock.calls.slice(1).map(([url]) => String(url))).toEqual([container, container]);
  expect(host.textContent).toContain("Nothing has changed");
});

test("a partial activity refresh still shows the readable categories", async () => {
  session.podFetch.mockResolvedValueOnce(
    new Response("", { headers: { "content-type": "text/turtle" } }),
  );
  const list = vi.spyOn(podData, "listCategoryItems")
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce([{
      name: "sunset.jpg",
      url: "https://pod.example/sunset.jpg",
      modified: "2026-01-02T03:04:05.000Z",
      isContainer: false,
    }]);
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(<ActivityPage />));
  await act(async () => {
    readCache.set(session.webId, "category-summaries", podData.summariseCategories([
      { forClass: "https://schema.org/Event", container: "https://pod.example/calendar/" },
      { forClass: "https://schema.org/ImageObject", instance: "https://pod.example/sunset.jpg" },
    ]));
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("sunset.jpg");
});
