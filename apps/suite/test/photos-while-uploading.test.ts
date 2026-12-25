// AUTHORED-BY Claude Opus 5.6
// What the person does in Photos while files are on their way, against the demo pod.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { closeOpenCopies } from "../src/lib/session/open-copies";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const messages = vi.hoisted(() => ({
  toast: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  encoder: {
    dimensions: async () => ({ width: 160, height: 100 }),
    stripLocation: async (file: Blob) => file,
    thumbnail: async () => new Blob(["thumb"], { type: "image/webp" }),
  },
}));
vi.mock("@jeswr/suite-ui", () => ({ toast: Object.assign(messages.toast, messages) }));
vi.mock("../src/apps/photos/demo/sample", () => ({ ensureSample: async () => {} }));
vi.mock("../src/apps/photos/lib/browser/encoder", async (load) => ({
  ...(await load<object>()),
  browserEncoder: messages.encoder,
}));
const ROOT = "https://busy.demo.pod/";
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const picture = (name: string) => new File([PNG], name, { type: "image/png" });
const until = (check: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      check();
    },
    { timeout: 5_000 },
  );
let unmount = async () => {};
beforeEach(() => {
  messages.toast.mockClear();
  messages.error.mockClear();
});
afterEach(() => unmount());

async function setup() {
  const pod = createDemoPod({ root: ROOT });
  /** Requests that wait until the test lets them go. */
  const gate = { holds: (_url: string, _method: string) => false, open: () => {} };
  const hold = (holds: typeof gate.holds) => {
    gate.open();
    let open = () => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    waiting = opened;
    Object.assign(gate, {
      holds,
      open: () => {
        gate.holds = () => false;
        open();
      },
    });
  };
  let waiting = Promise.resolve();
  const session: PodSession = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch: async (input, init) => {
      if (gate.holds(String(input), init?.method ?? "GET")) await waiting;
      return pod.fetch(input, init);
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  let state!: ReturnType<typeof usePhotos>;
  function Probe() {
    state = usePhotos();
    return null;
  }
  const view = await mount(h(PhotosProvider, { session, children: h(Probe) }));
  unmount = () => view.unmount();
  await until(() => expect(state.status).toBe("empty"));
  const upload = (...names: string[]) => act(async () => state.upload(names.map(picture), false));
  await upload("a.png", "b.png");
  await until(() => expect(state.photos).toHaveLength(2));
  // The library is read once more at the end of the uploads.
  await until(() => expect(state.photos.every(({ etag }) => etag)).toBe(true));
  const there = new Set(state.photos.map(({ url }) => url));
  return {
    pod,
    gate,
    hold,
    /** An upload that stays on its way until `gate.open()`. */
    uploading: async (name: string) => {
      hold((url, method) => method === "PUT" && /\/items\/.+\.ttl$/.test(url) && !there.has(url));
      await upload(name);
      await until(() => expect(state.uploads.items.at(-1)?.status).toBe("uploading"));
    },
    get state() {
      return state;
    },
    names: () => state.photos.map(({ name }) => name).sort(),
    photo: (name: string) => {
      const photo = state.photos.find((item) => item.name === name);
      if (!photo) throw new Error(`No ${name}`);
      return photo;
    },
  };
}

it("shows a deleted photo in the trash at once, and lets a restored one be changed", async () => {
  // The library was not read again until every upload had ended.
  const s = await setup();
  await s.uploading("long.png");
  await act(async () => {
    await s.state.moveToTrash([s.photo("a.png")]);
  });
  await until(() => expect(s.state.trash).toHaveLength(1));
  await act(async () => {
    await s.state.restore(s.state.trash.map(({ url }) => url));
  });
  await until(() => expect(s.names()).toEqual(["a.png", "b.png"]));
  await act(async () => {
    expect(await s.state.editPhoto(s.photo("a.png"), { description: "Back" })).toBe(true);
  });
  expect(messages.error).not.toHaveBeenCalled();
  expect(s.state.uploads.items.at(-1)?.status).toBe("uploading");
  s.gate.open();
  await until(() => expect(s.names()).toEqual(["a.png", "b.png", "long.png"]));
});

it("reads a photo that was changed elsewhere again, so that the next change is saved", async () => {
  // It said that the photos were refreshed, and every further change failed in the same way.
  const s = await setup();
  await s.uploading("long.png");
  const { url } = s.photo("a.png");
  const text = await (await s.pod.fetch(url)).text();
  await s.pod.fetch(url, {
    method: "PUT",
    body: `${text}\n<#it> <http://schema.org/description> "Elsewhere" .`,
    headers: { "content-type": "text/turtle" },
  });
  await act(async () => {
    expect(await s.state.editPhoto(s.photo("a.png"), { keywords: ["sea"] })).toBe(false);
  });
  expect(messages.error).toHaveBeenCalledWith(expect.stringContaining("changed elsewhere"));
  await act(async () => {
    expect(await s.state.editPhoto(s.photo("a.png"), { keywords: ["sea"] })).toBe(true);
  });
  expect(s.photo("a.png").keywords).toEqual(["sea"]);
  s.gate.open();
  await until(() => expect(s.names()).toContain("long.png"));
});

it("keeps a photo that arrives while the library is being read, once", async () => {
  const s = await setup();
  await s.uploading("long.png");
  const uploaded = s.gate.open;
  let listed = false;
  // The answer to the listing is made before the photo arrives, and comes after it.
  let answer = () => {};
  const late = new Promise<void>((resolve) => {
    answer = resolve;
  });
  s.state.io.loadPhotos = ((load) => async (url: string) => {
    const loaded = await load(url);
    if (!listed) {
      listed = true;
      await late;
    }
    return loaded;
  })(s.state.io.loadPhotos);
  const reading = act(async () => {
    await s.state.editPhoto(s.photo("a.png"), { description: "Mine" });
  });
  await vi.waitFor(() => expect(listed).toBe(true));
  uploaded();
  await new Promise((resolve) => setTimeout(resolve, 600));
  answer();
  await reading;
  await until(() => expect(s.names()).toEqual(["a.png", "b.png", "long.png"]));
  await until(() => expect(s.state.uploads.items.at(-1)?.status).toBe("done"));
  expect(s.names()).toEqual(["a.png", "b.png", "long.png"]);
});

it("says what is still to upload when Photos closes, but not when the account signs out", async () => {
  // Signing out has its own notice; "Open Photos to go on" made no sense then.
  const s = await setup();
  await s.uploading("long.png");
  await unmount();
  expect(messages.toast).toHaveBeenCalledWith(
    "1 photo still to upload. Open Photos to go on.",
    expect.anything(),
  );
  s.gate.open();
  messages.toast.mockClear();
  const again = await setup();
  await again.uploading("long.png");
  await closeOpenCopies(again.state.session.webId, 50);
  await unmount();
  expect(messages.toast).not.toHaveBeenCalled();
  again.gate.open();
  unmount = async () => {};
});
