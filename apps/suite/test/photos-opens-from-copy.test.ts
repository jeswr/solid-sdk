// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { buildPhoto } from "@jeswr/solid-photos";
import { Writer } from "n3";
import { expect, it, vi } from "vitest";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const messages = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({ toast: Object.assign(vi.fn(), messages) }));
const { IDBFactory: Factory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const ROOT = "https://copy.demo.pod/";

// A large library on a slow connection used to show nothing until every photo had been read.
it("shows the library of the last visit at once, then what changed since", async () => {
  vi.stubGlobal("indexedDB", new Factory());
  const pod = createDemoPod({ root: ROOT });
  const put = async (id: string, name: string) => {
    const url = `${ROOT}photos/items/${id}.ttl`;
    const writer = new Writer();
    writer.addQuads([
      ...buildPhoto(url, {
        name,
        contentUrl: `${ROOT}photos/originals/${id}.jpg`,
        keywords: [],
        exif: {},
      }),
    ]);
    const body = await new Promise<string>((resolve, reject) =>
      writer.end((error, text) => (error ? reject(error) : resolve(text))),
    );
    await pod.fetch(url, { method: "PUT", body, headers: { "content-type": "text/turtle" } });
  };
  await put("a", "Beach");
  let answer: () => Promise<void> = async () => {};
  const session: PodSession = {
    mode: "solid",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch: async (input, init) => {
      await answer();
      return pod.fetch(input, init);
    },
    publicFetch: async () => new Response(null, { status: 404 }),
    subscribe: () => () => {},
  };
  let state!: ReturnType<typeof usePhotos>;
  function Probe() {
    state = usePhotos();
    return null;
  }
  const open = () => mount(h(PhotosProvider, { session, children: h(Probe) }));
  const names = () => state.photos.map(({ name }) => name).sort();
  /** React shows a change once `act` ends, so each look is an act of its own. */
  const until = (check: () => void) =>
    vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      check();
    });
  const first = await open();
  await until(() => expect(names()).toEqual(["Beach"]));
  await first.unmount();

  await put("b", "Hill");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  answer = () => held;
  const second = await open();
  await until(() => expect(state.status).toBe("ready"));
  expect(names()).toEqual(["Beach"]);
  release();
  await until(() => expect(names()).toEqual(["Beach", "Hill"]));
  await second.unmount();

  answer = async () => {
    throw new TypeError("Failed to fetch");
  };
  const third = await open();
  await until(() => expect(messages.error).toHaveBeenCalled());
  expect(state.status).toBe("ready");
  expect(names()).toEqual(["Beach", "Hill"]);
  await third.unmount();
});
