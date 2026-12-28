// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));

import { toast } from "@jeswr/suite-ui";
import { MessageFiles } from "../src/apps/chat/components/attachments";
import { pausePlaying, VoicePreview } from "../src/apps/chat/components/player";

const ROOT = "https://alice.example/";
const ROOM = `${ROOT}chat/rooms/garden/`;
const file = (name: string) => `${ROOM}members/abc/0a1b2c3d-${encodeURIComponent(name)}`;
const VOICE = file("Voice message 2026-12-24 20.15.webm");
let pod: ReturnType<typeof createDemoPod>;
let session: ChatSession;
const revoked: string[] = [];
const media = () => window.HTMLMediaElement.prototype;
beforeEach(() => {
  pod = createDemoPod({ root: ROOT });
  session = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: vi.fn(pod.fetch),
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  let count = 0;
  revoked.length = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:media-${++count}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
  vi.spyOn(media(), "play").mockImplementation(async function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("play"));
  });
  vi.spyOn(media(), "pause").mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  });
});
afterEach(() => vi.restoreAllMocks());
const put = (url: string, type: string, body: BodyInit = "x") =>
  pod.fetch(url, { method: "PUT", headers: { "content-type": type }, body });
const show = (files: string[]) =>
  mount(h(ChatProvider, { session, children: h(MessageFiles, { files }) }));
const button = (label: string) =>
  document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
const reads = () =>
  vi.mocked(session.fetch).mock.calls.filter(([url]) => String(url).includes("0a1b2c3d"));
/** The element as a browser drives it: a length, and the events that follow. */
async function length(node: HTMLMediaElement, seconds: number, event = "loadedmetadata") {
  Object.defineProperty(node, "duration", { configurable: true, value: seconds });
  await act(() => void node.dispatchEvent(new Event(event)));
}
async function moved(node: HTMLMediaElement, seconds: number) {
  node.currentTime = seconds;
  await act(() => void node.dispatchEvent(new Event("timeupdate")));
}
const audio = async (host: Element, index = 0) => {
  await vi.waitFor(() => expect(host.querySelectorAll("audio")[index]).toBeDefined());
  return host.querySelectorAll("audio")[index] as HTMLAudioElement;
};

it("reads a voice message only when Play is pressed, plays, seeks by key and lets go", async () => {
  await put(VOICE, "audio/webm");
  const view = await show([VOICE]);
  expect(reads()).toHaveLength(0);
  const slider = view.host.querySelector("input") as HTMLInputElement;
  expect(slider.disabled).toBe(true);
  await click(button("Play Voice message"));
  const node = await audio(view.host);
  await length(node, 20);
  expect(button("Pause Voice message")).not.toBeNull();
  await moved(node, 5);
  expect(view.host.querySelector(".chat-voice-time")?.textContent).toBe("0:05 / 0:20");
  expect(slider.getAttribute("aria-valuetext")).toBe("5 seconds of 20 seconds");
  const outer = vi.fn();
  document.body.addEventListener("keydown", outer);
  await key(slider, "ArrowRight");
  expect(node.currentTime).toBe(6);
  await key(slider, "ArrowLeft");
  expect(node.currentTime).toBe(5);
  await click(button("Pause Voice message"));
  await click(button("Play Voice message"));
  expect(reads()).toHaveLength(1);
  await moved(node, 20);
  await act(() => void node.dispatchEvent(new Event("ended")));
  expect(view.host.querySelector(".chat-voice-time")?.textContent).toBe("0:00 / 0:20");
  await view.unmount();
  expect(revoked).toEqual(["blob:media-1"]);
});

it("finds the length of a browser's own recording, which says it is endless", async () => {
  await put(VOICE, "audio/webm");
  const view = await show([VOICE]);
  await click(button("Play Voice message"));
  const node = await audio(view.host);
  await length(node, Number.POSITIVE_INFINITY);
  // It looks for the end before it plays, and none of that shows.
  expect(media().play).not.toHaveBeenCalled();
  expect(node.currentTime).toBeGreaterThan(1e6);
  await act(() => void node.dispatchEvent(new Event("timeupdate")));
  expect(view.host.querySelector(".chat-voice-time")?.textContent).toBe("0:00");
  await length(node, 12, "durationchange");
  expect(node.currentTime).toBe(0);
  expect(media().play).toHaveBeenCalledOnce();
  expect(view.host.querySelector(".chat-voice-time")?.textContent).toBe("0:00 / 0:12");
});

it("plays one thing at a time, and all of them at the speed chosen", async () => {
  const song = file("song.mp3");
  await put(VOICE, "audio/webm");
  await put(song, "audio/mpeg");
  const view = await show([VOICE, song]);
  await click(button("Play Voice message"));
  await length(await audio(view.host), 10);
  await click(button("Play song.mp3"));
  await length(await audio(view.host, 1), 10);
  expect(button("Play Voice message")).not.toBeNull();
  expect(button("Pause song.mp3")).not.toBeNull();
  await click(button("Playback speed 1×"));
  expect(view.host.querySelectorAll('[aria-label="Playback speed 1.5×"]')).toHaveLength(2);
  expect([...view.host.querySelectorAll("audio")].map((node) => node.playbackRate)).toEqual([
    1.5, 1.5,
  ]);
  await click(button("Playback speed 1.5×"));
  await click(button("Playback speed 2×"));
  expect(button("Playback speed 1×")).not.toBeNull();
  // A recording that starts pauses it too.
  await act(() => pausePlaying());
  expect(button("Play song.mp3")).not.toBeNull();
});

it("never plays what the pod says is something else, and says when a file is gone", async () => {
  const page = file("a.mp3");
  await put(page, "text/html", "<script>1</script>");
  const view = await show([page, file("gone.ogg")]);
  await click(button("Play a.mp3"));
  await click(button("Play gone.ogg"));
  await vi.waitFor(() => expect(view.host.textContent).toContain("No longer available"));
  expect(view.host.querySelector("a.chat-file")?.textContent).toBe("a.mp3");
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("refuses a document as a voice preview and lets the person try again", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce(new Blob(["not sound"], { type: "text/html" }))
    .mockResolvedValueOnce(new Blob(["sound"], { type: "audio/webm;codecs=opus" }));
  const error = vi.spyOn(toast, "error");
  const view = await mount(h(VoicePreview, { load, length: 2 }));
  await click(button("Play your recording"));
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith("Couldn't play it here. You can still send it.");
  await click(button("Play your recording"));
  expect((await audio(view.host)).src).toBe("blob:media-1");
  expect(URL.createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: "audio/webm" }));
});

it("becomes a file when this browser can't play the format", async () => {
  await put(VOICE, "audio/webm");
  const view = await show([VOICE]);
  await click(button("Play Voice message"));
  const node = await audio(view.host);
  await act(() => void node.dispatchEvent(new Event("error")));
  expect(view.host.querySelector("a.chat-file")?.textContent).toContain("Can't be played here");
});

it("can be pressed again after the pod did not answer", async () => {
  await put(VOICE, "audio/webm");
  const error = vi.spyOn(toast, "error");
  const view = await show([VOICE]);
  vi.mocked(session.fetch).mockRejectedValueOnce(new TypeError("offline"));
  await click(button("Play Voice message"));
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith("Couldn't load Voice message. Try again."),
  );
  await click(button("Play Voice message"));
  await length(await audio(view.host), 3);
  expect(button("Pause Voice message")).not.toBeNull();
});

it("shows a video in place once Play is pressed, and pauses a voice message for it", async () => {
  const clip = file("clip.mp4");
  await put(VOICE, "audio/webm");
  await put(clip, "video/mp4");
  const view = await show([VOICE, clip]);
  await click(button("Play Voice message"));
  await length(await audio(view.host), 9);
  expect(view.host.querySelector("video")).toBeNull();
  await click(button("Play video clip.mp4"));
  await vi.waitFor(() => expect(view.host.querySelector("video")).not.toBeNull());
  const video = view.host.querySelector("video") as HTMLVideoElement;
  expect(video.controls).toBe(true);
  expect(video.getAttribute("aria-label")).toBe("clip.mp4");
  await act(() => void video.dispatchEvent(new Event("play")));
  expect(button("Play Voice message")).not.toBeNull();
  await act(() => void video.dispatchEvent(new Event("error")));
  expect(view.host.querySelector("a.chat-file")?.textContent).toContain("Can't be played here");
});
