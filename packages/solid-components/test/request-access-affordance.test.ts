// AUTHORED-BY Claude Opus 5.5
//
// Bead sst-93m.1: the read elements' opt-in "Request access" affordance at an
// AccessDeniedError. Without a handler the error view is unchanged; with one, only a
// denied read (401/403) offers the button, and a click hands the handler that error.

import "../src/index.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessDeniedError, type JeswrTaskList } from "../src/index.js";
import { mount, waitFor } from "./fixtures.js";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const failing = (status: number): typeof fetch =>
  vi.fn(async () => new Response("", { status, headers: { "content-type": "text/turtle" } }));

async function failed(status: number, handler?: (error: AccessDeniedError) => void) {
  const el = await mount<JeswrTaskList>("jeswr-task-list");
  if (handler) el.onRequestAccess = handler;
  el.fetch = failing(status);
  el.src = "https://pod.example/tasks/";
  await waitFor(el, (e) => !!e.querySelector('[part="error"]'), "error state renders");
  return el;
}

describe("request access affordance", () => {
  it("adds nothing to a denied read without a handler", async () => {
    const el = await failed(403);
    expect(el.querySelector('[part="request-access"]')).toBeNull();
  });

  it("offers Request access for a denied read and passes the error to the handler", async () => {
    const handler = vi.fn();
    const el = await failed(403, handler);
    const button = el.querySelector<HTMLButtonElement>('[part="request-access"]');
    expect(button?.textContent?.trim()).toBe("Request access");
    button?.click();
    expect(handler).toHaveBeenCalledOnce();
    const [error] = handler.mock.calls[0] as [AccessDeniedError];
    expect(error).toBeInstanceOf(AccessDeniedError);
  });

  it("does not offer it for other read failures", async () => {
    const el = await failed(404, vi.fn());
    expect(el.querySelector('[part="request-access"]')).toBeNull();
  });
});
