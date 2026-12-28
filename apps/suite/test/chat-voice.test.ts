// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));

import { toast } from "@jeswr/suite-ui";
import { VoiceButton } from "../src/apps/chat/components/voice";
import { MAX_ATTACHMENT_BYTES, uploadAttachment } from "../src/apps/chat/lib/model";
import { attachmentKind, attachmentLabel } from "../src/apps/chat/lib/text";
import {
  canRecordVoice,
  dropRecording,
  MAX_VOICE_BYTES,
  MAX_VOICE_MS,
  VoiceRecorder,
  voiceFileName,
} from "../src/apps/chat/state/recorder";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";

const ROOT = "https://alice.example/";
const ROOM = `${ROOT}chat/rooms/garden/`;

/** A microphone and a recorder as a browser gives them, one chunk a stretch. */
class FakeRecorder extends (window as unknown as typeof globalThis).EventTarget {
  static supported = new Set(["audio/webm;codecs=opus", "audio/webm"]);
  static isTypeSupported = (type: string) => FakeRecorder.supported.has(type);
  static last: FakeRecorder;
  state = "inactive";
  data = new Blob(["sound"]);
  constructor(
    readonly stream: unknown,
    readonly options: { mimeType: string },
  ) {
    super();
    FakeRecorder.last = this;
  }
  start() {
    this.state = "recording";
  }
  pause() {
    this.state = "paused";
    setTimeout(() => this.dispatchEvent(new Event("pause")));
  }
  resume() {
    this.state = "recording";
  }
  chunk(data = this.data) {
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data }));
  }
  requestData() {
    setTimeout(() => this.chunk());
  }
  stop() {
    this.state = "inactive";
    setTimeout(() => {
      this.chunk();
      this.dispatchEvent(new Event("stop"));
    });
  }
}
const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] } as unknown as MediaStream;
const getUserMedia = vi.fn<() => Promise<MediaStream>>();
let visibility = "visible";
beforeEach(() => {
  track.stop.mockClear();
  getUserMedia.mockReset().mockResolvedValue(stream);
  FakeRecorder.supported = new Set(["audio/webm;codecs=opus", "audio/webm"]);
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  Reflect.deleteProperty(document, "visibilityState");
});
const hide = () =>
  act(() => {
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  });

const pod = () => createDemoPod({ root: ROOT });
function chat(props: object) {
  const demo = pod();
  const session: ChatSession = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: demo.fetch,
    subscribe: demo.subscribe,
    reset: async () => {},
  };
  return (extra: object = {}) =>
    h(ChatProvider, {
      session,
      children: h(VoiceButton, { room: ROOM, onRecorded: vi.fn(), ...props, ...extra }),
    });
}
const button = (label: string) =>
  document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
const record = () => click(button("Record a voice message"));

it("records, and hands over one named, typed file that plays and uploads as sound", async () => {
  const onRecorded = vi.fn();
  const onActive = vi.fn();
  await mount(chat({ onRecorded, onActive })());
  button("Record a voice message").focus();
  await record();
  await vi.waitFor(() => expect(button("Send voice message")).not.toBeNull());
  expect(onActive.mock.calls).toEqual([[true]]);
  expect(document.querySelector('.chat-voice [role="status"]')?.textContent).toBe("Recording");
  // The next key press sends it.
  expect(document.activeElement).toBe(button("Send voice message"));
  await act(() => FakeRecorder.last.chunk());
  await click(button("Send voice message"));
  await vi.waitFor(() => expect(onRecorded).toHaveBeenCalledOnce());
  const file = onRecorded.mock.calls[0]?.[0] as File;
  expect(file.name).toMatch(/^Voice message \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.webm$/);
  // A codec in the type would make the room store it as plain bytes, which nothing plays.
  expect(file.type).toBe("audio/webm");
  expect(await file.text()).toBe("soundsound");
  expect(track.stop).toHaveBeenCalled();
  expect(onActive.mock.calls).toEqual([[true], [false]]);
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Record a voice message")));
  const puts: Headers[] = [];
  const url = await uploadAttachment(
    async (_, init) => {
      if (init?.method === "PUT") puts.push(new Headers(init.headers));
      return new Response(null, { status: init?.method === "PUT" ? 201 : 404 });
    },
    ROOM,
    `${ROOT}profile#me`,
    file,
  ).catch((error) => error);
  if (typeof url === "string") {
    expect(puts[0]?.get("content-type")).toBe("audio/webm");
    expect(attachmentKind(url)).toBe("voice");
    expect(attachmentLabel(url)).toBe(file.name);
  } else throw url;
});

it("is not offered where the browser can't record, or in the phone app", async () => {
  FakeRecorder.supported = new Set();
  const view = await mount(chat({})());
  expect(view.host.querySelector("button")).toBeNull();
  FakeRecorder.supported = new Set(["audio/mp4"]);
  expect(canRecordVoice()).toBe(true);
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  expect(canRecordVoice()).toBe(false);
  vi.unstubAllEnvs();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
  expect(canRecordVoice()).toBe(false);
});

it.each([
  ["NotAllowedError", "Allow it for this site"],
  ["NotFoundError", "No microphone found"],
  ["NotReadableError", "Another app is using your microphone"],
  ["TypeError", "Couldn't start recording"],
])("says what to do about %s, and can be tried again", async (name, words) => {
  const error = vi.spyOn(toast, "error");
  getUserMedia.mockRejectedValueOnce(Object.assign(new Error("no"), { name }));
  await mount(chat({})());
  await record();
  await vi.waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining(words)));
  await record();
  await vi.waitFor(() => expect(button("Send voice message")).not.toBeNull());
});

it("cancels without sending, and lets go of a microphone allowed too late", async () => {
  const onRecorded = vi.fn();
  await mount(chat({ onRecorded })());
  await record();
  await vi.waitFor(() => expect(button("Send voice message")).not.toBeNull());
  await click(button("Cancel voice message"));
  expect(track.stop).toHaveBeenCalledOnce();
  const allowed = deferred<MediaStream>();
  getUserMedia.mockReturnValueOnce(allowed.promise);
  await record();
  expect(document.querySelector('.chat-voice [role="status"]')?.textContent).toBe(
    "Allow the microphone to start",
  );
  await click(button("Cancel voice message"));
  await act(async () => allowed.resolve(stream));
  await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(2));
  expect(button("Record a voice message")).not.toBeNull();
  await new Promise((done) => setTimeout(done, 5));
  expect(onRecorded).not.toHaveBeenCalled();
});

// It used to be thrown away without a word.
it("keeps the recording while another room is open, with the microphone off", async () => {
  const here = vi.fn();
  const there = vi.fn();
  const other = `${ROOT}chat/rooms/other/`;
  const view = await mount(chat({ onRecorded: here })());
  await record();
  await vi.waitFor(() => expect(button("Send voice message")).not.toBeNull());
  await view.render(chat({ onRecorded: there })({ room: other }));
  expect(track.stop).toHaveBeenCalled();
  expect(leavingNeedsWarning()).toBe(true);
  // One at a time: the other one is named rather than lost.
  const error = vi.spyOn(toast, "error");
  await record();
  expect(error).toHaveBeenCalledWith(expect.stringContaining("your other voice message"), {
    action: { label: "Discard it", onClick: dropRecording },
  });
  const back = vi.fn();
  await view.render(chat({ onRecorded: back })());
  expect(document.querySelector('.chat-voice [role="status"]')?.textContent).toContain(
    "What you said is kept",
  );
  expect(button("Continue recording")).toBeNull();
  await new Promise((done) => setTimeout(done, 5));
  await click(button("Send voice message"));
  await vi.waitFor(() => expect(back).toHaveBeenCalledOnce());
  const [file] = back.mock.calls[0] as [File];
  expect(file.size).toBeGreaterThan(0);
  expect(here).not.toHaveBeenCalled();
  expect(there).not.toHaveBeenCalled();
  expect(leavingNeedsWarning()).toBe(false);
});

it("still sends one that was sent just before the room was left", async () => {
  const onRecorded = vi.fn();
  const view = await mount(chat({ onRecorded })());
  await record();
  await vi.waitFor(() => expect(button("Send voice message")).not.toBeNull());
  await click(button("Send voice message"));
  await view.unmount();
  await vi.waitFor(() => expect(onRecorded).toHaveBeenCalledOnce());
});

it("gives up the recording, and one still waiting for the microphone, with the account", async () => {
  const onRecorded = vi.fn();
  const view = await mount(chat({ onRecorded })());
  await record();
  await vi.waitFor(() => expect(button("Send voice message")).not.toBeNull());
  await act(async () => dropRecording());
  expect(button("Record a voice message")).not.toBeNull();
  getUserMedia.mockReturnValueOnce(new Promise(() => {}));
  await record();
  await view.unmount();
  expect(leavingNeedsWarning()).toBe(false);
  await new Promise((done) => setTimeout(done, 5));
  expect(onRecorded).not.toHaveBeenCalled();
});

it("pauses out of sight instead of listening on, says so, and goes on when asked", async () => {
  await mount(chat({})());
  await record();
  await vi.waitFor(() => expect(button("Pause recording")).not.toBeNull());
  await hide();
  expect(FakeRecorder.last.state).toBe("paused");
  expect(document.querySelector('.chat-voice [role="status"]')?.textContent).toContain(
    "Paused while Chat was out of view",
  );
  visibility = "visible";
  await click(button("Continue recording"));
  expect(FakeRecorder.last.state).toBe("recording");
});

function sounds() {
  const media = window.HTMLMediaElement.prototype;
  const made: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    made.push(blob as Blob);
    return `blob:heard-${made.length}`;
  });
  const revoked = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const play = vi.spyOn(media, "play").mockImplementation(async function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("play"));
  });
  vi.spyOn(media, "pause").mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  });
  return { made, revoked, play };
}
const pausedRecording = async (props: object = {}) => {
  const view = await mount(chat(props)());
  await record();
  await vi.waitFor(() => expect(button("Pause recording")).not.toBeNull());
  expect(button("Play your recording")).toBeNull();
  await click(button("Pause recording"));
  return view;
};
const soundOf = async () => {
  await vi.waitFor(() => expect(document.querySelector(".chat-voice audio")).not.toBeNull());
  return document.querySelector(".chat-voice audio") as HTMLAudioElement;
};

it("plays all that was said so far, then goes on recording and sends the whole", async () => {
  const { made, revoked } = sounds();
  const onRecorded = vi.fn();
  await pausedRecording({ onRecorded });
  await click(button("Play your recording"));
  const node = await soundOf();
  expect(node.getAttribute("src")).toBe("blob:heard-1");
  // The last part was still with the browser.
  expect(await made[0]?.text()).toBe("sound");
  expect(made[0]?.type).toBe("audio/webm");
  await vi.waitFor(() => expect(button("Pause your recording")).not.toBeNull());
  await click(button("Pause your recording"));
  await click(button("Play your recording"));
  expect(made).toHaveLength(1);
  await act(() => void node.dispatchEvent(new Event("ended")));
  expect(button("Play your recording")).not.toBeNull();
  await click(button("Continue recording"));
  expect(FakeRecorder.last.state).toBe("recording");
  expect(button("Play your recording")).toBeNull();
  expect(revoked).toHaveBeenCalledWith("blob:heard-1");
  await click(button("Send voice message"));
  await vi.waitFor(() => expect(onRecorded).toHaveBeenCalledOnce());
  const [sent] = onRecorded.mock.calls[0] as [File];
  expect(await sent.text()).toBe("soundsound");
});

it("goes to another place in the recording, before and while it plays", async () => {
  sounds();
  const now = vi.spyOn(performance, "now");
  await mount(chat({})());
  now.mockReturnValue(1_000);
  await record();
  await vi.waitFor(() => expect(button("Pause recording")).not.toBeNull());
  now.mockReturnValue(9_000);
  await click(button("Pause recording"));
  now.mockRestore();
  const slider = document.querySelector(".chat-voice input") as HTMLInputElement;
  const time = () => document.querySelector(".chat-voice-time")?.textContent;
  expect(slider.getAttribute("aria-label")).toBe("Position in your recording");
  expect(time()).toBe("0:08");
  await key(slider, "ArrowRight");
  expect(time()).toBe("0:01 / 0:08");
  await click(button("Play your recording"));
  const node = await soundOf();
  await vi.waitFor(() => expect(node.currentTime).toBe(1));
  await key(slider, "ArrowRight");
  expect(node.currentTime).toBe(2);
  await act(() => {
    node.currentTime = 5;
    node.dispatchEvent(new Event("timeupdate"));
  });
  expect(time()).toBe("0:05 / 0:08");
  // Enter there would send what is written in the message field.
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(() => void slider.dispatchEvent(enter));
  expect(enter.defaultPrevented).toBe(true);
});

it("says when it can't be played, and nothing when it was only paused again", async () => {
  const { play } = sounds();
  const error = vi.spyOn(toast, "error");
  play.mockRejectedValueOnce(new DOMException("paused", "AbortError"));
  await pausedRecording();
  await click(button("Play your recording"));
  await soundOf();
  await act(() => new Promise((done) => setTimeout(done, 5)));
  expect(error).not.toHaveBeenCalled();
  play.mockRejectedValueOnce(new DOMException("no", "NotSupportedError"));
  await click(button("Play your recording"));
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith("Couldn't play it here. You can still send it."),
  );
  expect(button("Send voice message")).not.toBeNull();
});

it("asks once however often Play is pressed, and says when nothing was recorded", async () => {
  sounds();
  await pausedRecording();
  FakeRecorder.last.data = new Blob([]);
  const asked = vi.spyOn(FakeRecorder.last, "requestData");
  await act(() => {
    button("Play your recording").click();
    button("Play your recording").click();
  });
  await act(() => new Promise((done) => setTimeout(done, 5)));
  expect(asked).toHaveBeenCalledOnce();
  expect(document.querySelector(".chat-voice audio")).toBeNull();
});

function recorder() {
  const recorded = vi.fn<(file: File) => void>();
  const problem = vi.fn<(message: string) => void>();
  return { made: new VoiceRecorder(recorded, problem), recorded, problem };
}

it("waits for pause so a delayed chunk cannot stand in for the end of the preview", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { made, recorded } = recorder();
  await made.start();
  const device = FakeRecorder.last;
  const request = vi.spyOn(device, "requestData");
  try {
    // A regular one-second chunk is queued before the browser finishes pausing.
    setTimeout(() => device.chunk(new Blob(["beginning "])));
    device.data = new Blob(["and end"]);
    made.pause();
    const preview = made.soFar();
    await vi.advanceTimersByTimeAsync(2);
    device.data = new Blob([]);
    made.send();
    await vi.advanceTimersByTimeAsync(1);
    const sent = await recorded.mock.calls[0]?.[0].text();
    expect(sent).toBe("beginning and end");
    expect(await (await preview)?.text()).toBe(sent);
    expect(request).toHaveBeenCalledOnce();
  } finally {
    made.cancel();
  }
});

it("only previews the current pause when the recorder is resumed and paused again quickly", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { made } = recorder();
  await made.start();
  const device = FakeRecorder.last;
  const request = vi.spyOn(device, "requestData");
  try {
    made.pause();
    const abandoned = made.soFar();
    made.resume();
    setTimeout(() => device.chunk(new Blob(["first "])));
    made.pause();
    const current = made.soFar();
    expect(request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(await abandoned).toBeUndefined();
    expect(await (await current)?.text()).toBe("first sound");
    expect(request).toHaveBeenCalledOnce();
  } finally {
    made.cancel();
  }
});
it("ends at the longest length and keeps what was said, counting no pauses", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const { made, recorded } = recorder();
  await made.start();
  vi.advanceTimersByTime(60_000);
  made.pause();
  vi.advanceTimersByTime(MAX_VOICE_MS);
  expect(made.snapshot().phase).toBe("paused");
  expect(made.elapsed()).toBe(60_000);
  made.resume();
  vi.advanceTimersByTime(MAX_VOICE_MS - 60_001);
  expect(made.snapshot().phase).toBe("recording");
  vi.advanceTimersByTime(1);
  expect(made.snapshot()).toMatchObject({ phase: "ended", note: expect.stringContaining("15") });
  // Nothing more is recorded, so nothing listens.
  expect(track.stop).toHaveBeenCalled();
  made.resume();
  expect(made.snapshot().phase).toBe("ended");
  made.send();
  vi.advanceTimersByTime(1);
  expect(recorded).toHaveBeenCalledOnce();
  expect(made.snapshot().phase).toBe("idle");
});

it("ends before the file is too large to attach, whatever rate the browser records at", async () => {
  expect(MAX_VOICE_BYTES).toBeLessThan(MAX_ATTACHMENT_BYTES);
  const { made } = recorder();
  await made.start();
  FakeRecorder.last.chunk({ size: MAX_VOICE_BYTES } as Blob);
  expect(made.snapshot().phase).toBe("ended");
  made.cancel();
});

it("keeps what was said when the microphone is unplugged, and never sends nothing", async () => {
  const { made, recorded, problem } = recorder();
  await made.start();
  FakeRecorder.last.stop();
  await vi.waitFor(() => expect(made.snapshot().phase).toBe("ended"));
  made.send();
  expect(recorded).toHaveBeenCalledOnce();
  await made.start();
  FakeRecorder.last.data = new Blob([]);
  made.send();
  await vi.waitFor(() => expect(problem).toHaveBeenCalledWith("Nothing was recorded. Try again."));
  expect(recorded).toHaveBeenCalledOnce();
});

it("hands over what was said so far only while it is not recording", async () => {
  const { made } = recorder();
  expect(await made.soFar()).toBeUndefined();
  await made.start();
  expect(await made.soFar()).toBeUndefined();
  // Left before its last part came: that is waited for.
  expect(made.away()).toBe(true);
  expect((await made.soFar())?.size).toBe(5);
  expect((await made.soFar())?.size).toBe(5);
  made.cancel();
  await made.start();
  made.pause();
  const late = made.soFar();
  made.cancel();
  expect(await late).toBeUndefined();
});

it("listens for one message at a time", async () => {
  const one = recorder();
  const two = recorder();
  await one.made.start();
  await two.made.start();
  expect(two.problem).toHaveBeenCalledWith("Send or cancel your other voice message first.", true);
  expect(two.made.snapshot().phase).toBe("idle");
  one.made.cancel();
  await two.made.start();
  expect(two.made.snapshot().phase).toBe("recording");
  two.made.cancel();
});

it("names a recording by its day and time", () => {
  expect(voiceFileName(new Date(2026, 11, 4, 9, 5), "m4a")).toBe(
    "Voice message 2026-12-04 09.05.m4a",
  );
});
