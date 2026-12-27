// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom

import { Toaster } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { FormPicture } from "../src/apps/forms/components/form-picture";
import { FormsProvider } from "../src/apps/forms/components/forms-context";
import { FormsHome } from "../src/apps/forms/components/forms-home";
import { readyPicture } from "../src/apps/forms/components/prepare-picture";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { formParam, pictureUrl } from "../src/apps/forms/lib/form-url";
import { buildForm } from "../src/apps/forms/lib/templates";
import { createWacPod } from "./forms-pod";

const at = vi.hoisted(() => ({ query: "", router: { push: vi.fn(), replace: vi.fn() } }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/forms",
  useSearchParams: () => new URLSearchParams(at.query),
  useRouter: () => at.router,
}));
const prepared = vi.hoisted(() => ({ make: vi.fn() }));
vi.mock("../src/apps/publish/components/prepare-picture", () => ({
  preparePicture: prepared.make,
}));
const png = (words = "robin") => new Blob([words], { type: "image/png" });
const NAME = "00000000-0000-4000-8000-000000000001.png";
beforeEach(() => {
  prepared.make.mockReset().mockImplementation(async () => png());
  vi.stubGlobal("createImageBitmap", async () => ({ width: 40, height: 30, close() {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  URL.createObjectURL = vi.fn(() => "blob:picture");
  URL.revokeObjectURL = vi.fn();
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function setup() {
  const wac = createWacPod();
  await wac.ready;
  const session = wac.session();
  const { store } = await openForms(session);
  const form = await store.create(
    buildForm("https://x.example/new.ttl#form", { label: "Birds" }, [["text", "What is this?"]]),
  );
  at.query = `form=${formParam(form.url, store.formsFolder)}`;
  render(
    <FormsProvider session={session}>
      <FormsHome />
      <Toaster />
    </FormsProvider>,
  );
  const button = (name: string) => screen.findByRole("button", { name });
  const choose = async (of: string) =>
    fireEvent.change(await screen.findByTestId(`picture-${of}`), {
      target: { files: [new File(["x"], "robin.png", { type: "image/png" })] },
    });
  const stored = async () => (await store.read(form.url)).model;
  return { ...wac, store, form, button, choose, stored };
}

it("puts a picture beside a question, says what it shows, and takes it out again", async () => {
  const { button, choose, stored, pod, form } = await setup();
  fireEvent.click(await button("Edit question 1: What is this?"));
  await choose("question 1");
  const words = await screen.findByLabelText("What the picture shows");
  // It is the next thing to do.
  await waitFor(() => expect(document.activeElement).toBe(words));
  fireEvent.change(words, { target: { value: "A robin" } });
  await screen.findByRole("img", { name: "A robin" });
  await waitFor(async () =>
    expect((await stored()).fields[0]?.picture).toMatchObject({
      width: 40,
      height: 30,
      description: "A robin",
    }),
  );
  const url = pictureUrl(form.model.shape, (await stored()).fields[0]?.picture?.name as string);
  expect(pod.has(url)).toBe(true);
  expect(await (await pod.fetch(url)).text()).toBe("robin");
  fireEvent.click(await button("Remove picture: question 1"));
  await waitFor(() => expect(pod.has(url)).toBe(false), { timeout: 5_000 });
  fireEvent.click(await screen.findByRole("button", { name: /^Undo/ }));
  await waitFor(() => expect(pod.has(url)).toBe(true), { timeout: 5_000 });
});

it("keeps what is typed about a new picture while it replaces another", async () => {
  // The words used to vanish when the picture arrived.
  const { choose, stored } = await setup();
  await choose("top of the form");
  const words = () => screen.findByLabelText("What the picture shows");
  fireEvent.change(await words(), { target: { value: "The old stall" } });
  await waitFor(async () => expect((await stored()).picture?.description).toBe("The old stall"));
  const first = (await stored()).picture?.name;
  let arrive = () => {};
  prepared.make.mockImplementationOnce(
    () => new Promise((resolve) => (arrive = () => resolve(png()))),
  );
  await choose("top of the form");
  fireEvent.change(await words(), { target: { value: "The new stall" } });
  await waitFor(() => expect(prepared.make).toHaveBeenCalledTimes(2));
  arrive();
  await waitFor(async () => {
    const { picture } = await stored();
    expect(picture?.name).not.toBe(first);
    expect(picture?.description).toBe("The new stall");
  });
  await choose("top of the form");
  await waitFor(async () => expect((await stored()).picture?.description ?? "").toBe(""));
});

it("puts a picture where its question has moved to, and nowhere once the question is gone", async () => {
  const { button, choose, stored, form } = await setup();
  const waiting: (() => void)[] = [];
  prepared.make.mockImplementation(
    () => new Promise((resolve) => waiting.push(() => resolve(png()))),
  );
  fireEvent.click(await button("Edit question 1: What is this?"));
  await choose("question 1");
  // Words typed while it is on its way stay.
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Which bird?" } });
  await waitFor(() => expect(waiting).toHaveLength(1));
  waiting[0]?.();
  await waitFor(
    async () => {
      const [field] = (await stored()).fields;
      expect([field?.label, field?.picture?.width]).toEqual(["Which bird?", 40]);
    },
    { timeout: 5_000 },
  );
  await choose("question 1");
  await waitFor(() => expect(waiting).toHaveLength(2));
  fireEvent.click(await button("Delete Which bird?"));
  waiting[1]?.();
  await waitFor(async () => expect((await stored()).fields).toEqual([]), { timeout: 5_000 });
  expect((await stored()).label).toBe(form.model.label);
});

it("says why a picture can't be used, and what to do when it couldn't be sent", async () => {
  const { choose } = await setup();
  prepared.make.mockRejectedValueOnce(new TypeError("“robin.png” couldn't be read as a picture."));
  await choose("top of the form");
  await screen.findByText("“robin.png” couldn't be read as a picture.");
  prepared.make.mockRejectedValueOnce(new Error("offline"));
  await choose("top of the form");
  await screen.findByText("Couldn't add the picture. Check your connection and try again.");
  await choose("top of the form");
  await screen.findByLabelText("What the picture shows");
});

it("refuses a moving picture that is too large, and one that only looks like a picture", async () => {
  const file = new File(["x"], "a.gif", { type: "image/gif" });
  prepared.make.mockResolvedValueOnce({ size: 11 * 1024 * 1024 });
  await expect(readyPicture(file)).rejects.toThrow("under 10 MB");
  vi.stubGlobal("createImageBitmap", async () => {
    throw new Error("not a picture");
  });
  await expect(readyPicture(file)).rejects.toThrow("couldn't be read as a picture");
});

it("says what a picture shows when it can't be had, and asks again", async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(png());
  render(
    <FormPicture
      picture={{ name: NAME, width: 4, height: 3, description: "A robin" }}
      load={load}
    />,
  );
  await screen.findByText(/It shows: A robin/);
  fireEvent.click(screen.getByRole("button", { name: "Try the picture again" }));
  await screen.findByRole("img", { name: "A robin" });
  // Bytes that are no picture after all.
  fireEvent.error(screen.getByRole("img"));
  await screen.findByText(/couldn't be shown/);
});

it("waits until a picture is nearly in view", async () => {
  let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof seen) {
        seen = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const load = vi.fn().mockResolvedValue(png());
  render(<FormPicture picture={{ name: NAME, width: 4, height: 3 }} load={load} />);
  seen([{ isIntersecting: false }]);
  expect(load).not.toHaveBeenCalled();
  seen([{ isIntersecting: true }]);
  await screen.findByRole("img", { name: "Picture without a description" });
});

it("keeps the description and retry button for a picture the browser cannot open", async () => {
  const load = vi.fn().mockResolvedValue(new Blob(["text"], { type: "text/html" }));
  render(
    <FormPicture
      picture={{ name: NAME, width: 4, height: 3, description: "A bird" }}
      load={load}
    />,
  );
  await screen.findByText(/It shows: A bird/);
  expect(screen.getByRole("button", { name: "Try the picture again" })).toBeTruthy();
});
