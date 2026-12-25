// AUTHORED-BY Claude Opus 5.6
import type { ExportMatch } from "@jeswr/pod-connectors";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ContentsAnswer } from "../src/apps/home/components/connect/read-contents";
import { act, h, mount } from "./drive-ui-dom";

const reading = vi.hoisted(() => ({ answer: (_: ContentsAnswer) => {} }));
vi.mock("../src/apps/home/components/connect/contents-client", () => ({
  readContentsInWorker: () =>
    new Promise<ContentsAnswer>((resolve) => {
      reading.answer = resolve;
    }),
}));

import { Recognised } from "../src/apps/home/components/connect/recognised";

let host: HTMLElement;
const add = () =>
  [...host.querySelectorAll("button")].find(({ textContent }) => textContent === "Add to my pod");
const say = (answer: ContentsAnswer) => act(async () => reading.answer(answer));

beforeEach(async () => {
  const file = new File(["x"], "export.csv");
  const match: ExportMatch = { adapterId: "netflix" };
  ({ host } = await mount(
    h(Recognised, {
      check: { state: "checked", file, detection: { kind: "recognised", match } },
      onAdd: vi.fn(),
      onCancel: vi.fn(),
    }),
  ));
});
afterEach(() => vi.restoreAllMocks());

it("moves on from Add when there turns out to be nothing to add", async () => {
  add()?.focus();
  expect(document.activeElement).toBe(add());
  await say({ preview: { kinds: [], skipped: 0, unread: 0 } });
  expect(add()).toBeUndefined();
  expect(document.activeElement).toBe(host.querySelector("h2"));
  expect(host.querySelector("[role=status]")?.textContent).toBe(
    "We found nothing in this file that can be added.",
  );
});

it("leaves whoever went elsewhere where they are", async () => {
  const cancel = [...host.querySelectorAll("button")].at(-1);
  cancel?.focus();
  await say({ reason: "This file is damaged." });
  expect(document.activeElement).toBe(cancel);
});

it("asks for a damaged download again rather than calling it empty", async () => {
  await say({ preview: { kinds: [], skipped: 0, unread: 1 } });
  expect(host.querySelector("[role=status]")?.textContent).toMatch(/damaged.*Get it again/);
});

it("still adds a file whose count did not work out", async () => {
  await say({});
  expect(add()?.disabled).toBe(false);
  expect(host.textContent).toContain("What is added");
});
