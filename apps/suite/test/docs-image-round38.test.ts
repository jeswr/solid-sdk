// @vitest-environment jsdom
// AUTHORED-BY Codex
import { Editor } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { documentImageConsent } from "../src/apps/docs/editor/document-fetch";
import { baseExtensions } from "../src/apps/docs/editor/extensions";

afterEach(() => vi.unstubAllGlobals());

it.each([
  "network",
  "http",
  "content",
])("round38 failed private images retry on reconnect after a %s failure", async (failure) => {
  const createObjectURL = vi.fn(() => "blob:reconnected");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    },
  );
  let online = false;
  let resolve!: (response: Response) => void;
  const response = new Promise<Response>((done) => {
    resolve = done;
  });
  const fetchImage = vi.fn<typeof fetch>(async () => {
    if (online) return response;
    if (failure === "network") throw new Error("Offline");
    return new Response("unavailable", {
      status: failure === "http" ? 503 : 200,
      headers: { "content-type": "text/plain" },
    });
  });
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: baseExtensions(fetchImage),
    content: {
      type: "doc",
      content: [{ type: "image", attrs: { src: "https://pod.test/image.png", alt: "Photo" } }],
    },
  });
  try {
    const image = editor.view.dom.querySelector("img") as HTMLImageElement;
    await vi.waitFor(() => expect(image.alt).toBe("Image unavailable: Photo"));
    const initialRequests = fetchImage.mock.calls.length;
    online = true;
    window.dispatchEvent(new Event("online"));
    expect(fetchImage).toHaveBeenCalledTimes(initialRequests + 1);
    expect(image.dataset.docsImageState).toBe("loading");
    expect(image.alt).toBe("Photo");
    expect(image.getAttribute("aria-busy")).toBe("true");
    window.dispatchEvent(new Event("online"));
    expect(fetchImage).toHaveBeenCalledTimes(initialRequests + 1);
    resolve(new Response("pixels", { headers: { "content-type": "image/png" } }));
    await vi.waitFor(() => expect(image.getAttribute("src")).toBe("blob:reconnected"));
    expect(image.dataset.docsImageState).toBe("loaded");
    expect(image.hasAttribute("aria-busy")).toBe(false);
    expect(editor.getJSON().content?.[0]?.attrs?.src).toBe("https://pod.test/image.png");
    window.dispatchEvent(new Event("online"));
    expect(fetchImage).toHaveBeenCalledTimes(initialRequests + 1);
  } finally {
    editor.destroy();
  }
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:reconnected");
  const requests = fetchImage.mock.calls.length;
  window.dispatchEvent(new Event("online"));
  expect(fetchImage).toHaveBeenCalledTimes(requests);
});

it("keeps checking an open document’s own pictures after a long interruption", async () => {
  vi.useFakeTimers();
  const fetchImage = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
  const images = documentImageConsent({
    session: { storageUrl: "https://pod.test/", webId: "https://pod.test/#me" },
    stored: { url: "https://pod.test/docs/plan.ttl", data: { instanceId: "ours" } },
  });
  const editor = new Editor({
    extensions: baseExtensions(fetchImage, images),
    content: {
      type: "doc",
      content: [
        {
          type: "image",
          attrs: { src: "https://pod.test/docs/plan/assets/a.png", alt: "Drawing" },
        },
      ],
    },
  });
  try {
    await vi.advanceTimersByTimeAsync(530_000);
    const requests = fetchImage.mock.calls.length;
    expect(requests).toBeGreaterThan(1);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fetchImage.mock.calls.length).toBeGreaterThan(requests);
  } finally {
    editor.destroy();
    vi.useRealTimers();
  }
});
