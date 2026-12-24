// AUTHORED-BY Claude Opus 5.6
import { watchInvalidations } from "@jeswr/pod-notifications";
import { beforeEach, expect, it, vi } from "vitest";
import { watchLive } from "../src/lib/session/watch-live";

vi.mock("@jeswr/pod-notifications", () => ({ watchInvalidations: vi.fn() }));
const watched = vi.mocked(watchInvalidations);
const close = vi.fn(async () => {});
const topic = "https://pod.example/bea/sheets/one/collab/";
function session(mode: "demo" | "solid") {
  let tell: (url: string) => void = () => {};
  const stop = vi.fn();
  const subscribe = (listener: (url: string) => void) => {
    tell = listener;
    return stop;
  };
  return { value: { mode, fetch: vi.fn(), subscribe }, stop, tell: (url: string) => tell(url) };
}
beforeEach(() => {
  vi.clearAllMocks();
  watched.mockReturnValue({ ready: Promise.resolve(), close });
});

it("tells of changes this device makes to what is open, and to nothing else", () => {
  const { value, stop, tell } = session("demo");
  const changed = vi.fn();
  const end = watchLive(value, topic, changed);
  for (const url of [topic, `${topic}1`, "https://pod.example/bea/sheets/one/", `${topic}1`])
    tell(url);
  expect(changed.mock.calls.flat()).toEqual([topic, `${topic}1`, `${topic}1`]);
  // A file has nothing inside it: one with a longer name is another file.
  const file = vi.fn();
  watchLive(value, "https://pod.example/a.ttl", file);
  tell("https://pod.example/a.ttl.acl");
  expect(file).not.toHaveBeenCalled();
  end();
  expect(stop).toHaveBeenCalled();
  expect(watched).not.toHaveBeenCalled();
});
it("asks the pod to tell of what others save, sending the account to its server alone", async () => {
  const { value } = session("solid");
  const changed = vi.fn();
  watched.mockReturnValue({ ready: Promise.reject(new Error("no")), close });
  const end = watchLive(value, topic, changed);
  const options = watched.mock.calls[0]?.[0];
  expect(options).toMatchObject({ topics: [topic], fetch: value.fetch });
  expect(options?.scope("https://pod.example/.notifications/")).toBe(true);
  expect(options?.scope("https://elsewhere.example/.notifications/")).toBe(false);
  options?.onInvalidate({ type: "Add", object: `${topic}2` });
  expect(changed).toHaveBeenCalledWith(`${topic}2`);
  close.mockRejectedValueOnce(new Error("gone"));
  end();
  expect(close).toHaveBeenCalled();
});
