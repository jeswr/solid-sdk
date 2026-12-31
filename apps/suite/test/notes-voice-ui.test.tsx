// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { readFileSync } from "node:fs";
import { Editor, EditorContent } from "@tiptap/react";
import { createRef, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dropRecording, VoiceRecorder } from "../src/apps/chat/state/recorder";
import { CaptureBar } from "../src/apps/notes/components/capture-bar";
import { NoteDialog } from "../src/apps/notes/components/note-dialog";
import { insertRecording, NoteRecorder } from "../src/apps/notes/components/note-recorder";
import { NoteToolbar } from "../src/apps/notes/components/note-toolbar";
import { RecordingPlayer } from "../src/apps/notes/components/recording-player";
import {
  type RecordingControl,
  VoiceRecorderPanel,
} from "../src/apps/notes/components/voice-recorder";
import { noteViewExtensions } from "../src/apps/notes/editor/recordings";
import { noteRecordings } from "../src/apps/notes/lib/images";
import { createNotesStore, type StoredNote } from "../src/apps/notes/lib/model/store";
import { enqueueCapture } from "../src/apps/notes/lib/offline/capture-queue";
import { createPictureStore } from "../src/apps/notes/lib/offline/pictures";
import { getPendingDrafts } from "../src/apps/notes/state/draft-registry";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { settleCopies } from "../src/lib/session/device-databases";
import { ABSENT } from "../src/lib/session/extension-session";
import * as sessions from "../src/lib/session/pod-session";
import { MAX_VOICE_MS, useVoiceRecorder } from "../src/lib/voice/recorder";
import { leaveBy, leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, click, deferred, key, mount } from "./drive-ui-dom";
import { nativeSheet } from "./notes-native-sheet";

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  toast: { error: vi.fn(), success: vi.fn() },
  online: true,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("@/shell/sync/connection-state", () => ({
  useConnectionState: () => (mocks.online ? "online" : "offline"),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));

const root = "https://example.test/alice/";
const webId = `${root}profile/card#me`;
const src = `${root}notes/media/idea.webm`;
const note = { url: `${root}notes/one.ttl` } as StoredNote;
const blob = () => new Blob(["words"], { type: "audio/webm" });
const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] } as unknown as MediaStream;
const microphone = vi.fn<() => Promise<MediaStream>>();
const store = { uploadImage: vi.fn<(file: File, id?: string) => Promise<string>>() };
const create = vi.fn();
const fetchImpl = vi.fn<typeof fetch>();
let audio: HTMLMediaElement;
const playing = vi.fn<() => void>();

function switchableSession() {
  let active = true;
  const session: sessions.PodSession = {
    mode: "demo",
    webId,
    displayName: "Alice",
    storageUrl: root,
    fetch: fetchImpl,
    subscribe: () => () => {},
    reset: async () => {},
    active: () => active,
  };
  mocks.context.session = session;
  vi.spyOn(sessions, "usePodSessionState").mockReturnValue({
    status: "ready",
    session,
    extension: ABSENT,
    connectExtension: async () => {},
  });
  return () => {
    active = false;
  };
}

class MicrophoneRecorder extends (window as unknown as typeof globalThis).EventTarget {
  static last: MicrophoneRecorder;
  static isTypeSupported = (type: string) => type === "audio/webm";
  static hold = false;
  state = "inactive";
  start() {
    this.state = "recording";
    MicrophoneRecorder.last = this;
  }
  pause() {
    this.state = "paused";
  }
  resume() {
    this.state = "recording";
  }
  requestData = vi.fn();
  chunk(data: Blob) {
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data }));
  }
  finish() {
    this.chunk(blob());
    this.dispatchEvent(new Event("stop"));
  }
  stop() {
    this.state = "inactive";
    if (!MicrophoneRecorder.hold) queueMicrotask(() => this.finish());
  }
}

const button = (label: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll("button")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === label,
  );
  expect(found, label).toBeDefined();
  return found as HTMLButtonElement;
};
const fill = async (label: string, value: string) => {
  const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${label}"]`,
  );
  if (!input) throw new Error(`Missing ${label}`);
  await act(() => {
    const proto =
      input.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const frame = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));
const recorder = () => document.querySelector(".notes-voice");
beforeEach(() => {
  vi.clearAllMocks();
  // Tiptap scrolls to the caret on the frame after it takes focus.
  Object.defineProperties(window.Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  });
  localStorage.clear();
  mocks.online = true;
  MicrophoneRecorder.hold = false;
  microphone.mockReset().mockResolvedValue(stream);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: microphone },
  });
  vi.stubGlobal("MediaRecorder", MicrophoneRecorder);
  store.uploadImage.mockReset().mockResolvedValue(src);
  fetchImpl.mockReset().mockImplementation(async () => new Response(blob()));
  create.mockReset().mockResolvedValue(note);
  mocks.context = {
    active: {},
    archived: {},
    trashed: {},
    labels: [],
    create,
    store,
    pictures: createPictureStore(webId),
    session: { webId, storageUrl: root, fetch: fetchImpl },
  };
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(async function (
    this: HTMLMediaElement,
  ) {
    playing();
    audio = this;
    this.dispatchEvent(new Event("play"));
  });
  vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    this.dispatchEvent(new Event("pause"));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

it("records only on request, pauses out of sight, previews privately and keeps a name with the note", async () => {
  const ui = await mount(
    <StrictMode>
      <CaptureBar />
    </StrictMode>,
  );
  expect(microphone).not.toHaveBeenCalled();
  await click(button("Record"));
  expect(microphone).toHaveBeenCalledExactlyOnceWith({ audio: true });
  expect(document.activeElement).toBe(button("Stop"));
  expect(leavingNeedsWarning()).toBe(true);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  Reflect.deleteProperty(document, "visibilityState");
  expect(recorder()?.textContent).toContain("Paused while Notes was out of view");
  expect(MicrophoneRecorder.last.state).toBe("paused");
  await click(button("Continue recording"));
  expect(MicrophoneRecorder.last.state).toBe("recording");
  await click(button("Pause recording"));
  await click(button("Stop"));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(store.uploadImage).not.toHaveBeenCalled();
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(playing).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("Add to note"));
  await frame();
  // The preview uses the recording we already hold, without buffering a second copy.
  expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(File));
  await click(button("Play Voice note"));
  expect(audio.src).toBe("blob:local");
  await click(button("Pause Voice note"));
  await click(button("Add to note"));
  expect(leavingNeedsWarning()).toBe(false);
  expect(store.uploadImage).toHaveBeenCalledOnce();
  expect(await store.uploadImage.mock.calls[0]?.[0].text()).toBe("words");
  expect(recorder()).toBeNull();
  expect(document.activeElement).toBe(
    ui.host.querySelector('[aria-label="Name of the recording"]'),
  );
  await fill("Name of the recording", "Birds & traffic");
  await fill("Note title", "Morning walk");
  await click(button("Close"));
  expect(create).toHaveBeenCalledExactlyOnceWith(
    {
      title: "Morning walk",
      body: `<img src="${src}" alt="Birds &amp; traffic (0:01)">`,
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  await ui.unmount();
});

it("keeps the primary button text colour on Stop and Add to note inside the capture box", async () => {
  // Vitest doesn't build Tailwind. Include the foreground utility used by the real buttons
  // before the Notes stylesheet, so an accidental override on the capture box is visible.
  const css = readFileSync(
    new URL("../src/apps/notes/components/notes.css", import.meta.url),
    "utf8",
  );
  const ui = await mount(
    <>
      <style>{`.text-primary-foreground { color: var(--primary-foreground); }\n${css}`}</style>
      <CaptureBar />
    </>,
  );
  await click(button("Record"));
  await click(button("Pause recording"));
  const stop = button("Stop");
  const colour = getComputedStyle(stop).color;
  await click(stop);
  expect([colour, getComputedStyle(button("Add to note")).color]).toEqual([
    "var(--primary-foreground)",
    "var(--primary-foreground)",
  ]);
  await ui.unmount();
});

it("focuses the new recording's name after Add to note, leaving earlier names alone", async () => {
  recoveredCapture([{ src, alt: "Earlier (0:12)", voice: true }]);
  store.uploadImage.mockResolvedValueOnce(src.replace("idea", "later"));
  const ui = await mount(<CaptureBar />);
  expect(document.activeElement).toBe(ui.host.querySelector("textarea"));
  await click(button("Record"));
  await click(button("Stop"));
  expect(document.activeElement).toBe(button("Add to note"));
  await click(button("Add to note"));
  await frame();
  const names = ui.host.querySelectorAll<HTMLInputElement>('[aria-label="Name of the recording"]');
  expect(names).toHaveLength(2);
  expect(names[0]?.value).toBe("Earlier");
  expect(document.activeElement).toBe(names[1]);
  expect(names[1]?.selectionStart).toBe(0);
  expect(names[1]?.selectionEnd).toBe(names[1]?.value.length);
  await ui.unmount();
});

it("explains a denied microphone, permits a retry, and releases permission given after cancellation", async () => {
  const delayed = deferred<MediaStream>();
  microphone
    .mockRejectedValueOnce(new DOMException("no", "NotAllowedError"))
    .mockReturnValueOnce(delayed.promise);
  await mount(<CaptureBar />);
  await click(button("Record"));
  expect(recorder()?.querySelector('[role="alert"]')?.textContent).toContain(
    "Allow it for this site",
  );
  await click(button("Try again"));
  await click(button("Cancel recording"));
  await act(() => delayed.resolve(stream));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(leavingNeedsWarning()).toBe(false);
  expect(store.uploadImage).not.toHaveBeenCalled();
});

it("takes turns with Chat, even for a room called notes, and leaving Chat cannot cancel Notes", async () => {
  const problem = vi.fn();
  const chat = new VoiceRecorder(vi.fn(), problem, "notes");
  await chat.start();
  try {
    await mount(<CaptureBar />);
    await click(button("Record"));
    expect(recorder()?.textContent).toContain("Finish your recording in Chat first.");
    expect(microphone).toHaveBeenCalledOnce();
    expect(chat.snapshot().phase).toBe("recording");
    dropRecording();
    expect(chat.snapshot().phase).toBe("idle");
    expect(track.stop).toHaveBeenCalledOnce();
    await click(button("Try again"));
    expect(microphone).toHaveBeenCalledTimes(2);
    await chat.start();
    expect(problem).toHaveBeenCalledWith("Finish your recording in Notes first.");
    dropRecording();
    expect(MicrophoneRecorder.last.state).toBe("recording");
    expect(track.stop).toHaveBeenCalledOnce();
    await click(button("Stop"));
    await click(button("Add to note"));
    await click(button("Close"));
    expect(create).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledTimes(2);
  } finally {
    chat.cancel();
  }
});

it("keeps the selected audio format even if browser support changes during the recording", async () => {
  const supports = vi.spyOn(MicrophoneRecorder, "isTypeSupported");
  const saved = vi.fn<(file: File) => void>();
  const problem = vi.fn();
  const mic = new VoiceRecorder(saved, problem);
  try {
    await mic.start();
    supports.mockImplementation((type) => type === "audio/mp4");
    mic.send();
    await frame();
    const file = saved.mock.calls[0]?.[0];
    expect(file?.type).toBe("audio/webm");
    expect(file?.name).toMatch(/\.webm$/);
    expect(await file?.text()).toBe("words");
    supports.mockReturnValue(false);
    await mic.start();
    expect(problem).toHaveBeenCalledWith("This browser can't record audio.");
    expect(microphone).toHaveBeenCalledOnce();
  } finally {
    mic.cancel();
  }
});

it("waits for the current pause and previews every chunk in the same format that is saved", async () => {
  const saved = vi.fn<(file: File) => void>();
  const mic = new VoiceRecorder(saved, vi.fn());
  const supports = vi.spyOn(MicrophoneRecorder, "isTypeSupported").mockReturnValue(true);
  try {
    expect(await mic.soFar()).toBeUndefined();
    await mic.start();
    expect(await mic.soFar()).toBeUndefined();
    const device = MicrophoneRecorder.last;
    mic.pause();
    const first = mic.soFar();
    mic.resume();
    mic.pause();
    const second = mic.soFar();
    device.dispatchEvent(new Event("pause"));
    expect(await first).toBeUndefined();
    device.chunk(new Blob(["Earlier "]));
    expect(device.requestData).not.toHaveBeenCalled();
    device.dispatchEvent(new Event("pause"));
    await Promise.resolve();
    expect(device.requestData).toHaveBeenCalledOnce();
    supports.mockImplementation((type) => type === "audio/mp4");
    device.chunk(new Blob(["and later "]));
    const preview = await second;
    expect(preview?.type).toBe("audio/webm");
    expect(await preview?.text()).toBe("Earlier and later ");
    mic.resume();
    mic.send();
    await frame();
    expect(saved).toHaveBeenCalledOnce();
    expect(saved.mock.calls[0]?.[0].type).toBe(preview?.type);
    expect(await saved.mock.calls[0]?.[0].text()).toBe("Earlier and later words");
  } finally {
    mic.cancel();
  }
});

it("waits for the last bytes of an ended recording, even if the microphone stopped during a pause", async () => {
  const mic = new VoiceRecorder(vi.fn(), vi.fn());
  try {
    await mic.start();
    mic.away();
    expect(await (await mic.soFar())?.text()).toBe("words");
    expect(await (await mic.soFar())?.text()).toBe("words");
    mic.cancel();
    await mic.start();
    mic.pause();
    const preview = mic.soFar();
    const device = MicrophoneRecorder.last;
    device.stop();
    mic.resume();
    expect(device.state).toBe("inactive");
    expect(await (await preview)?.text()).toBe("words");
    expect(device.requestData).not.toHaveBeenCalled();
    mic.cancel();
    await mic.start();
    MicrophoneRecorder.last.stop();
    mic.pause();
    expect(MicrophoneRecorder.last.state).toBe("inactive");
  } finally {
    mic.cancel();
  }
});

it("drops late, empty and cancelled previews and never includes them in the next recording", async () => {
  const saved = vi.fn<(file: File) => void>();
  const mic = new VoiceRecorder(saved, vi.fn());
  try {
    await mic.start();
    mic.pause();
    const abandoned = mic.soFar();
    mic.cancel();
    await mic.start();
    expect(await abandoned).toBeUndefined();
    const device = MicrophoneRecorder.last;
    mic.pause();
    const empty = mic.soFar();
    device.dispatchEvent(new Event("pause"));
    await Promise.resolve();
    device.chunk(new Blob([]));
    expect(await empty).toBeUndefined();
    const resumed = mic.soFar();
    await Promise.resolve();
    mic.resume();
    device.chunk(new Blob(["This "]));
    expect(await resumed).toBeUndefined();
    mic.pause();
    const sending = mic.soFar();
    device.dispatchEvent(new Event("pause"));
    await Promise.resolve();
    mic.send();
    expect(await sending).toBeUndefined();
    expect(await saved.mock.calls[0]?.[0].text()).toBe("This words");
    await mic.start();
    mic.pause();
    const earlySend = mic.soFar();
    mic.send();
    MicrophoneRecorder.last.dispatchEvent(new Event("pause"));
    expect(await earlySend).toBeUndefined();
    expect(saved).toHaveBeenCalledTimes(2);
  } finally {
    mic.cancel();
  }
});

it("ignores a delayed refusal and a time limit belonging to a previous recording", async () => {
  const permission = deferred<MediaStream>();
  microphone.mockReturnValueOnce(permission.promise);
  const problem = vi.fn();
  const mic = new VoiceRecorder(vi.fn(), problem);
  const timed = vi.spyOn(globalThis, "setTimeout");
  try {
    const first = mic.start();
    mic.cancel();
    await mic.start();
    permission.reject(new DOMException("no", "NotAllowedError"));
    await first;
    expect(problem).not.toHaveBeenCalled();
    expect(mic.snapshot().phase).toBe("recording");
    const expired = timed.mock.calls.find(([, delay]) => delay === MAX_VOICE_MS)?.[0];
    if (typeof expired !== "function") throw new Error("No recording limit");
    mic.pause();
    mic.resume();
    expired();
    expect(mic.snapshot().phase).toBe("recording");
    mic.cancel();
    await mic.start();
    expired();
    expect(mic.snapshot().phase).toBe("recording");
    mic.cancel();
    microphone.mockRejectedValueOnce("unavailable");
    await mic.start();
    expect(problem).toHaveBeenCalledExactlyOnceWith("Couldn't start recording. Try again.");
  } finally {
    mic.cancel();
  }
});

it("shows the microphone level only while recording and still saves if the meter fails to close", async () => {
  const original = globalThis.AudioContext;
  const close = vi.fn().mockRejectedValue(new Error("already closed"));
  let sample = 128;
  const meter = { fftSize: 0, getByteTimeDomainData: (wave: Uint8Array) => wave.fill(sample) };
  class Meter {
    createAnalyser = () => meter;
    createMediaStreamSource = () => ({ connect: vi.fn() });
    close = close;
  }
  vi.stubGlobal("AudioContext", Meter);
  const saved = vi.fn();
  const mic = new VoiceRecorder(saved, vi.fn());
  try {
    expect(mic.elapsed()).toBe(0);
    mic.pause();
    mic.send();
    await mic.start();
    await mic.start();
    expect(microphone).toHaveBeenCalledOnce();
    expect(mic.level()).toBe(0);
    sample = 144;
    expect(mic.level()).toBe(0.5);
    sample = 255;
    expect(mic.level()).toBe(1);
    mic.pause();
    expect(mic.level()).toBe(0);
    // A disconnected microphone can already be inactive before its last event.
    MicrophoneRecorder.last.state = "inactive";
    expect(mic.away()).toBe(true);
    expect(mic.away()).toBe(true);
    mic.send();
    mic.send();
    expect(mic.away()).toBe(false);
    MicrophoneRecorder.last.finish();
    await frame();
    expect(saved).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
  } finally {
    mic.cancel();
    vi.stubGlobal("AudioContext", original);
  }
});

it("leaves a paused message available to its room when Notes asks for the microphone", async () => {
  const saved = vi.fn();
  const problem = vi.fn();
  function Room() {
    const { recorder } = useVoiceRecorder("garden", saved, problem);
    return (
      <button type="button" onClick={() => void recorder.start()}>
        Listen
      </button>
    );
  }
  const ui = await mount(<Room />);
  try {
    await click(button("Listen"));
    await ui.render(<CaptureBar />);
    await click(button("Record"));
    expect(recorder()?.textContent).toContain("Finish your recording in Chat first.");
    expect(microphone).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(saved).not.toHaveBeenCalled();
    expect(problem).not.toHaveBeenCalled();
  } finally {
    dropRecording();
    await ui.unmount();
  }
});

it("never sends a restored draft's foreign picture or recording to the signed-in fetch", async () => {
  const foreign = "https://different.example/notes/media/";
  localStorage.setItem(
    "notes-capture-draft:older",
    JSON.stringify({
      webId,
      podRoot: root,
      title: "Recovered",
      body: "Keep the words",
      labels: [],
      tabId: "older",
      pinned: false,
      colour: "default",
      images: [
        { src: `${foreign}picture.png`, alt: "Bird" },
        { src: `${foreign}sound.webm`, alt: "Bird song (0:04)", voice: true },
      ],
    }),
  );
  const ui = await mount(<CaptureBar />);
  await frame();
  expect(ui.host.querySelector("textarea")?.value).toBe("Keep the words");
  await click(button("Play Bird song"));
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toContain("You don't have access");
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(playing).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

function recoveredCapture(images: unknown[] = []) {
  localStorage.setItem(
    "notes-capture-draft:older",
    JSON.stringify({
      webId,
      podRoot: root,
      tabId: "older",
      maybeSaved: true,
      title: "Private meeting",
      body: "Confidential",
      labels: [],
      pinned: false,
      colour: "default",
      images,
    }),
  );
}

const discardDraft = () =>
  click(button("Discard", document.querySelector(".notes-capture-save") as HTMLElement));

async function waitingRecording() {
  const id = await createPictureStore(webId).keep(new Blob(["waiting"], { type: "audio/webm" }));
  enqueueCapture(localStorage, {
    webId,
    podRoot: root,
    id: crypto.randomUUID(),
    queuedAt: new Date().toISOString(),
    input: { title: "Another note", body: "", labels: [] },
    pinned: false,
    colour: "default",
    pictures: [{ id, voice: true, alt: "Recording" }],
  });
  return id;
}

it("deletes a discarded draft's local audio even when another recording waits at sign-out", async () => {
  const pictures = createPictureStore(webId);
  const waiting = await waitingRecording();
  const discarded = await pictures.keep(blob());
  recoveredCapture([
    { src: "", alt: "Former (0:02)", voice: true, picture: discarded },
    { src: "", alt: "Also queued (0:02)", voice: true, picture: waiting },
  ]);
  const ui = await mount(<CaptureBar />);
  expect(button("Play Former")).toBeDefined();
  await discardDraft();
  expect(localCaptures()).toHaveLength(0);
  await ui.unmount();
  await settleCopies([{ webId, storageUrl: root }], { remove: true });
  expect(await (await pictures.read(waiting))?.text()).toBe("waiting");
  expect(await pictures.read(discarded)).toBeUndefined();
});

it("removes the private copy after a failed separate save is discarded", async () => {
  const pictures = createPictureStore(webId);
  const waiting = await waitingRecording();
  const editor = new Editor({
    extensions: noteViewExtensions(fetchImpl, root),
    content: "<p>Private</p>",
  });
  create.mockRejectedValueOnce({ status: 500 });
  const close = vi.fn();
  const ui = await mount(
    <NoteRecorder
      note={note}
      title="Private"
      editor={editor}
      control={createRef<RecordingControl>()}
      disabled
      announce={vi.fn()}
      close={close}
    />,
  );
  await click(button("Stop"));
  await click(button("Keep as a new note"));
  await vi.waitFor(() => expect(ui.host.textContent).toContain("Couldn't add the recording"));
  const discarded = create.mock.calls[0]?.[3][0].id;
  expect(await (await pictures.read(discarded))?.text()).toBe("words");
  await click(button("Discard"));
  await click(button("Discard", document.querySelector('[role="alertdialog"]') as HTMLElement));
  expect(close).toHaveBeenCalledOnce();
  await ui.unmount();
  editor.destroy();
  await settleCopies([{ webId, storageUrl: root }], { remove: true });
  expect(await (await pictures.read(waiting))?.text()).toBe("waiting");
  expect(await pictures.read(discarded)).toBeUndefined();
});

it("stops a discarded draft's microphone without uploading what it heard", async () => {
  recoveredCapture();
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  const first = MicrophoneRecorder.last;
  first.chunk(blob());
  await discardDraft();
  expect(first.state).toBe("inactive");
  expect(track.stop).toHaveBeenCalledOnce();
  expect(store.uploadImage).not.toHaveBeenCalled();
  expect(recorder()).toBeNull();
  await click(ui.host.querySelector('[aria-label="Take a note"]') as HTMLElement);
  await fill("Note title", "Invitation");
  await click(button("Close"));
  expect(create.mock.calls[0]?.[0]).toMatchObject({ title: "Invitation", body: "" });
  expect(create).toHaveBeenCalledOnce();
});

it("never attaches a discarded upload to a later note or stops the new recording", async () => {
  recoveredCapture();
  const late = deferred<string>();
  store.uploadImage.mockReturnValueOnce(late.promise);
  await mount(<CaptureBar />);
  await click(button("Record"));
  await click(button("Stop"));
  await click(button("Add to note"));
  expect(store.uploadImage).toHaveBeenCalledOnce();
  await discardDraft();
  await click(button("Record"));
  await fill("Note title", "Invitation");
  await act(() => late.resolve(`${root}notes/media/private.webm`));
  expect(MicrophoneRecorder.last.state).toBe("recording");
  expect(document.querySelector(".notes-capture-recording")).toBeNull();
  await click(button("Close"));
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]?.[0]).toMatchObject({
    title: "Invitation",
    body: `<img src="${src}" alt="Voice note (0:01)">`,
  });
});

it("disables Discard once Close starts saving the recording", async () => {
  const upload = deferred<string>();
  store.uploadImage.mockReturnValueOnce(upload.promise);
  await mount(<CaptureBar />);
  await click(button("Record"));
  await fill("Note text", "Invitation");
  await click(button("Close"));
  expect(store.uploadImage).toHaveBeenCalledOnce();
  expect(button("Discard").disabled).toBe(true);
  await click(button("Discard"));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  await act(() => upload.resolve(src));
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]?.[0]).toMatchObject({
    title: "Invitation",
    body: expect.stringContaining(src),
  });
});

async function reopenDuringUpload(full?: "leaving" | "returning") {
  recoveredCapture();
  const upload = deferred<string>();
  store.uploadImage.mockReturnValueOnce(upload.promise);
  const first = await mount(<CaptureBar />);
  await click(button("Record"));
  await click(button("Stop"));
  await click(button("Add to note"));
  expect(store.uploadImage).toHaveBeenCalledOnce();
  const block = () => {
    const proto = Object.getPrototypeOf(localStorage) as Storage;
    const original = proto.setItem;
    vi.spyOn(proto, "setItem").mockImplementation(function (this: Storage, key, text) {
      if (key.startsWith("notes-capture-draft:"))
        throw new DOMException("Full", "QuotaExceededError");
      original.call(this, key, text);
    });
  };
  if (full === "leaving") block();
  await first.unmount();
  if (full === "returning") block();
  const next = await mount(<CaptureBar />);
  expect(next.host.querySelector("textarea")?.value).toBe("Confidential");
  return { next, upload };
}

const localCaptures = () =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith("notes-capture-draft:"))
    .map((key) => JSON.parse(localStorage.getItem(key) as string));

it.each([
  "before",
  "after",
])("adds a late recording to the reopened draft %s its text is stored", async (when) => {
  const { next, upload } = await reopenDuringUpload();
  await fill("Note text", "Keep the new words");
  if (when === "after") {
    await act(() => window.dispatchEvent(new Event("pagehide")));
    expect(localCaptures()[0].body).toBe("Keep the new words");
  }
  await act(() => upload.resolve(src));
  expect(localCaptures()).toMatchObject([
    { body: "Keep the new words", images: [{ src, voice: true }] },
  ]);
  expect(next.host.querySelector("textarea")?.value).toBe("Keep the new words");
  expect(button("Play Voice note")).toBeDefined();
  await click(button("Save anyway"));
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]?.[0].body).toBe(
    `<p>Keep the new words</p><img src="${src}" alt="Voice note (0:01)">`,
  );
  expect(localCaptures()).toEqual([]);
});

it.each([
  "leaving",
  "returning",
] as const)("keeps the pending recording with its words when device storage fills up while %s", async (when) => {
  const { upload, next } = await reopenDuringUpload(when);
  await fill("Note text", "Our meeting moved to Friday");
  await click(button("Save anyway"));
  expect(create).not.toHaveBeenCalled();
  await act(() => upload.resolve(src));
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]?.[0]).toMatchObject({
    title: "Private meeting",
    body: `<p>Our meeting moved to Friday</p><img src="${src}" alt="Voice note (0:01)">`,
  });
  expect(localCaptures()).toEqual([]);
  await next.unmount();
});

it("waits for a reopened draft's pending recording before saving the new words", async () => {
  const { upload } = await reopenDuringUpload();
  await fill("Note text", "Edited meanwhile");
  await click(button("Save anyway"));
  expect(create).not.toHaveBeenCalled();
  await act(() => upload.resolve(src));
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]?.[0].body).toContain("Edited meanwhile");
  expect(create.mock.calls[0]?.[0].body).toContain(src);
  expect(localCaptures()).toEqual([]);
});

it("does not revive a discarded draft when an earlier box's upload finishes", async () => {
  const { next, upload } = await reopenDuringUpload();
  await discardDraft();
  await click(next.host.querySelector('[aria-label="Take a note"]') as HTMLElement);
  await fill("Note text", "A different note");
  await act(() => window.dispatchEvent(new Event("pagehide")));
  await act(() => upload.resolve(src));
  expect(localCaptures()).toMatchObject([{ body: "A different note" }]);
  expect(localCaptures()[0].images).toBeUndefined();
  await click(button("Close"));
  expect(create.mock.calls[0]?.[0]).toMatchObject({ title: "A different note", body: "" });
});

it.each([
  "",
  "Keep the words",
])("keeps the retry prompt on Close if the microphone sends no bytes (%s)", async (text) => {
  MicrophoneRecorder.hold = true;
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  if (text) await fill("Note text", text);
  const device = MicrophoneRecorder.last;
  await click(button("Close"));
  expect(device.state).toBe("inactive");
  await act(() => {
    device.chunk(new Blob([], { type: "audio/webm" }));
    device.dispatchEvent(new Event("stop"));
  });
  await frame();
  expect(recorder()?.querySelector('[role="alert"]')?.textContent).toBe(
    "Nothing was recorded. Try again.",
  );
  expect(document.activeElement).toBe(button("Try again"));
  expect(create).not.toHaveBeenCalled();
  expect(store.uploadImage).not.toHaveBeenCalled();
  expect(ui.host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe(text);
  expect(localCaptures()).toMatchObject([{ body: text, submitting: false }]);
  MicrophoneRecorder.hold = false;
  await click(button("Try again"));
  await click(button("Close"));
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]?.[0]).toMatchObject({
    title: text,
    body: expect.stringContaining(src),
  });
  expect(store.uploadImage).toHaveBeenCalledOnce();
  await ui.unmount();
});

it("closes once after the last voice bytes arrive, keeping both the words and the recording offline", async () => {
  mocks.online = false;
  MicrophoneRecorder.hold = true;
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  await fill("Note text", "Orchard\nWind and rain");
  await click(button("Close"));
  expect(create).not.toHaveBeenCalled();
  expect(document.querySelector(".notes-close-capture")?.textContent).toBe("Saving…");
  await act(() => MicrophoneRecorder.last.finish());
  await frame();
  expect(store.uploadImage).not.toHaveBeenCalled();
  expect(create).toHaveBeenCalledExactlyOnceWith(
    { title: "Orchard", body: "<p>Wind and rain</p>", labels: [] },
    false,
    "default",
    [{ id: expect.any(String), voice: true, alt: "Voice note (0:01)" }],
    expect.any(String),
    "first",
  );
  const kept = await createPictureStore(webId).read(create.mock.calls[0]?.[3][0].id);
  expect(await kept?.text()).toBe("words");
  await ui.unmount();
  expect(create).toHaveBeenCalledOnce();
});

it("keeps the words and final voice bytes once when a different list replaces the box", async () => {
  MicrophoneRecorder.hold = true;
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  await fill("Note title", "At the gate");
  await fill("Note text", "Wait for the birds");
  await ui.unmount();
  expect(create).not.toHaveBeenCalled();
  expect(MicrophoneRecorder.last.state).toBe("inactive");
  await act(() => MicrophoneRecorder.last.finish());
  await frame();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(store.uploadImage).toHaveBeenCalledOnce();
  expect(await store.uploadImage.mock.calls[0]?.[0].text()).toBe("words");
  expect(create).toHaveBeenCalledExactlyOnceWith(
    {
      title: "At the gate",
      body: `<p>Wait for the birds</p><img src="${src}" alt="Voice note (0:01)">`,
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  expect(leavingNeedsWarning()).toBe(false);
});

it("keeps the first upload ID when the recording has to travel with the draft", async () => {
  store.uploadImage.mockRejectedValueOnce({ status: 504 });
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  await click(button("Close"));
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  const id = create.mock.calls[0]?.[3][0].id;
  expect(await (await createPictureStore(webId).read(id))?.text()).toBe("words");
  expect(store.uploadImage.mock.calls[0]?.[1]).toBe(id);
  await ui.unmount();
});

it.each([
  "upload",
  "device",
])("never offers private audio when the session ends during the %s save", async (stage) => {
  const leave = switchableSession();
  const upload = deferred<string>();
  store.uploadImage.mockReturnValueOnce(upload.promise);
  const pictures = createPictureStore(webId);
  const device = deferred<string>();
  const keep = vi.spyOn(pictures, "keep").mockReturnValueOnce(device.promise);
  mocks.context.pictures = pictures;
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  await fill("Note text", "Private meeting");
  await click(button("Stop"));
  await click(button("Add to note"));
  expect(store.uploadImage).toHaveBeenCalledOnce();
  if (stage === "device") {
    await act(() => upload.reject(new TypeError("Failed to fetch")));
    expect(keep).toHaveBeenCalledOnce();
  }
  leave();
  await ui.unmount();
  mocks.context.session = {
    webId: "https://other.example/#me",
    storageUrl: "https://other.example/",
  };
  const other = await mount(<CaptureBar />);
  if (stage === "upload") await act(() => upload.reject({ status: 403 }));
  expect(keep).toHaveBeenCalledOnce();
  await act(() => device.reject(new Error("full")));
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  expect(other.host.querySelector("textarea")).toBeNull();
  expect(localCaptures()).toMatchObject([{ webId, body: "Private meeting" }]);
});

it("a Save file action checks the recording's session again when pressed", async () => {
  const leave = switchableSession();
  const pictures = createPictureStore(webId);
  vi.spyOn(pictures, "keep").mockRejectedValue(new Error("full"));
  mocks.context.pictures = pictures;
  mocks.online = false;
  const download = vi
    .spyOn(window.HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  await click(button("Stop"));
  await click(button("Add to note"));
  const action = mocks.toast.error.mock.lastCall?.[1].action;
  expect(action.label).toBe("Save file");
  await act(() => action.onClick());
  expect(download).toHaveBeenCalledOnce();
  leave();
  await act(() => action.onClick());
  expect(download).toHaveBeenCalledOnce();
  await ui.unmount();
});

it("keeps the preview and text when offline storage is full, then retries", async () => {
  mocks.online = false;
  const pictures = createPictureStore(webId);
  vi.spyOn(pictures, "keep").mockRejectedValueOnce(new Error("full"));
  mocks.context.pictures = pictures;
  await mount(<CaptureBar />);
  await click(button("Record"));
  await fill("Note text", "Keep both");
  await click(button("Close"));
  await frame();
  expect(create).not.toHaveBeenCalled();
  expect(recorder()?.querySelector('[role="alert"]')?.textContent).toContain("still here");
  expect(mocks.toast.error).toHaveBeenCalledWith(
    expect.stringContaining("Save it as a file"),
    expect.objectContaining({ action: expect.objectContaining({ label: "Save file" }) }),
  );
  await click(button("Add to note"));
  await click(button("Close"));
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]?.[0].title).toBe("Keep both");
  expect(create.mock.calls[0]?.[3][0].voice).toBe(true);
});

it("keeps a refused recording in the open note until insertion succeeds, without replacing any text", async () => {
  store.uploadImage.mockRejectedValueOnce({ status: 403 });
  const editor = new Editor({
    extensions: noteViewExtensions(fetchImpl, root),
    content: "<p>One thing</p><p>Another</p>",
  });
  editor.commands.setTextSelection(4);
  const control = createRef<RecordingControl>();
  const close = vi.fn();
  const announce = vi.fn();
  const ui = await mount(
    <NoteRecorder
      note={note}
      title="Walk"
      editor={editor}
      control={control}
      disabled={false}
      announce={announce}
      close={close}
    />,
  );
  await act(() => expect(control.current?.hold()).toBe(true));
  await click(button("Add to note"));
  expect(ui.host.textContent).toContain("You don't have access");
  expect(close).not.toHaveBeenCalled();
  expect(button("Keep as a new note")).toBeTruthy();
  const sent = deferred<string>();
  store.uploadImage.mockReturnValueOnce(sent.promise);
  await click(button("Add to note"));
  // The person can type elsewhere while the upload is in flight.
  expect(store.uploadImage.mock.calls[0]?.[1]).toEqual(expect.any(String));
  expect(store.uploadImage.mock.calls[1]?.[1]).toBe(store.uploadImage.mock.calls[0]?.[1]);
  await act(() => {
    editor.commands.insertContentAt(1, "Next. ");
    editor.commands.focus("end");
  });
  await frame();
  await act(() => sent.resolve(src));
  expect(close).toHaveBeenCalledOnce();
  expect(announce).toHaveBeenCalledWith("Recording added to the note");
  expect(editor.getHTML()).toContain(
    `<p>Next. One thing</p><img src="${src}" alt="Voice note (0:01)"><p>Another</p>`,
  );
  await ui.unmount();
  editor.destroy();
});

it("does not announce another account's separate voice note", async () => {
  const leave = switchableSession();
  const editor = new Editor({ extensions: noteViewExtensions(fetchImpl, root) });
  const writing = deferred<StoredNote>();
  create.mockReturnValueOnce(writing.promise);
  const close = vi.fn();
  const ui = await mount(
    <NoteRecorder
      note={note}
      title="Walk"
      editor={editor}
      control={createRef<RecordingControl>()}
      disabled
      announce={vi.fn()}
      close={close}
    />,
  );
  await click(button("Stop"));
  await click(button("Keep as a new note"));
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  leave();
  await ui.unmount();
  await act(() => writing.resolve(note));
  expect(mocks.toast.success).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  editor.destroy();
});

it("retries a separate note with one identity and the same recording, leaving the original alone", async () => {
  const editor = new Editor({
    extensions: noteViewExtensions(fetchImpl, root),
    content: "<p>Keep these words</p>",
  });
  const control = createRef<RecordingControl>();
  const close = vi.fn();
  create.mockRejectedValueOnce({ status: 403 });
  const panel = (title: string) => (
    <NoteRecorder
      note={note}
      title={title}
      editor={editor}
      control={control}
      disabled
      announce={vi.fn()}
      close={close}
    />
  );
  const ui = await mount(panel("Walk"));
  await click(button("Stop"));
  await click(button("Keep as a new note"));
  await vi.waitFor(() => expect(ui.host.textContent).toContain("You don't have access"));
  expect(close).not.toHaveBeenCalled();
  expect(button("Save file").disabled).toBe(false);
  expect(create).toHaveBeenCalledExactlyOnceWith(
    { title: "Recording for Walk", body: "", labels: [] },
    false,
    "default",
    [{ id: expect.any(String), voice: true, alt: "Voice note (0:01)" }],
    expect.any(String),
  );
  const kept = await createPictureStore(webId).read(create.mock.calls[0]?.[3][0].id);
  expect(await kept?.text()).toBe("words");
  // The new note's address uses its title as well as its key.
  await ui.render(panel("A longer walk"));
  await click(button("Keep as a new note"));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  expect(store.uploadImage).not.toHaveBeenCalled();
  expect(editor.getHTML()).toBe("<p>Keep these words</p>");
  await ui.unmount();
  editor.destroy();
});

it("reuses the uploaded recording if the note becomes read-only during the upload", async () => {
  const editor = new Editor({
    extensions: noteViewExtensions(fetchImpl, root),
    content: "<p>Walk</p>",
  });
  const sent = deferred<string>();
  store.uploadImage.mockReturnValueOnce(sent.promise);
  const close = vi.fn();
  const ui = await mount(
    <NoteRecorder
      note={note}
      title=""
      editor={editor}
      control={createRef<RecordingControl>()}
      disabled={false}
      announce={vi.fn()}
      close={close}
    />,
  );
  await click(button("Stop"));
  await click(button("Add to note"));
  await act(() => {
    editor.setEditable(false, false);
    sent.resolve(src);
  });
  expect(close).not.toHaveBeenCalled();
  expect(editor.getHTML()).toBe("<p>Walk</p>");
  await click(button("Keep as a new note"));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(store.uploadImage).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledExactlyOnceWith(
    { title: "", body: "", labels: [] },
    false,
    "default",
    [{ id: expect.any(String), voice: true, alt: "Voice note (0:01)", src }],
    expect.any(String),
  );
  await ui.unmount();
  editor.destroy();
});

it.each([
  ["audio/webm;codecs=opus", "webm"],
  ["audio/mp4", "m4a"],
  ["audio/ogg", "ogg"],
])("names the download of an unplayable offline recording by its type (%s)", async (type, extension) => {
  const pictures = createPictureStore(webId);
  const local = await pictures.keep(new Blob(["wind"], { type }));
  recoveredCapture([{ picture: local, voice: true, src: "", alt: "Wind (0:12)" }]);
  mocks.online = false;
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(
    new DOMException("Codec unavailable", "NotSupportedError"),
  );
  const downloads: string[] = [];
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  const ui = await mount(<CaptureBar />);
  await click(button("Play Wind"));
  await frame();
  await vi.waitFor(() =>
    expect(ui.host.textContent).toContain("This browser can't play this recording"),
  );
  await click(button("Save the file of Wind"));
  expect(downloads).toEqual([`Wind.${extension}`]);
  expect(fetchImpl).not.toHaveBeenCalled();
  await ui.unmount();
});

async function brokenRecording() {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(
    new DOMException("Codec unavailable", "NotSupportedError"),
  );
  await mount(<RecordingPlayer src={src} label="Surf (0:12)" fetchImpl={fetchImpl} />);
  await click(button("Play Surf"));
  return button("Save the file of Surf");
}

it("opens the phone file sheet with the unplayable recording, including after a failure and dismissal", async () => {
  const sheet = nativeSheet();
  sheet.begin.mockRejectedValueOnce(new Error("Device full"));
  sheet.share.mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
  const save = await brokenRecording();
  await click(save);
  expect(sheet.click).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't save the file. Try again."),
  );
  expect(sheet.share).not.toHaveBeenCalled();
  await click(save);
  await vi.waitFor(() => expect(sheet.share).toHaveBeenCalledOnce());
  expect(sheet.begin).toHaveBeenLastCalledWith({
    name: "Surf.webm",
    mimeType: "audio/webm",
    size: 5,
  });
  expect(sheet.bytes().toString()).toBe("words");
  expect(mocks.toast.error).toHaveBeenCalledOnce();
  await click(save);
  await vi.waitFor(() => expect(sheet.share).toHaveBeenCalledTimes(2));
  expect(fetchImpl).toHaveBeenCalledOnce();
});

it("does not open the phone file sheet if the account changed while preparing the recording", async () => {
  const leave = switchableSession();
  const sheet = nativeSheet();
  sheet.canShare.mockImplementationOnce(async () => {
    leave();
    return { value: true };
  });
  const save = await brokenRecording();
  await click(save);
  expect(sheet.click).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(sheet.canShare).toHaveBeenCalledOnce());
  expect(sheet.share).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it("offers the original file when this browser cannot play the recording", async () => {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(
    new DOMException("Codec unavailable", "NotSupportedError"),
  );
  const downloads: string[] = [];
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  const ui = await mount(<RecordingPlayer src={src} label="Surf (0:12)" fetchImpl={fetchImpl} />);
  await click(button("Play Surf"));
  expect(ui.host.textContent).toContain("This browser can't play this recording");
  await click(button("Save the file of Surf"));
  expect(downloads).toEqual(["Surf.webm"]);
  expect(fetchImpl).toHaveBeenCalledOnce();
  const saved = vi.mocked(URL.createObjectURL).mock.calls.at(-1)?.[0] as Blob;
  expect(saved.type).toBe("audio/webm");
  expect(await saved.text()).toBe("words");
  await ui.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it("fetches only on Play, retries a refusal and seeks or changes speed without another read", async () => {
  fetchImpl.mockResolvedValueOnce(new Response(null, { status: 403 }));
  const ui = await mount(
    <RecordingPlayer src={src} label="The sea (1:05)" fetchImpl={fetchImpl} />,
  );
  expect(fetchImpl).not.toHaveBeenCalled();
  await click(button("Play The sea"));
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toContain("You don't have access");
  await click(button("Play The sea"));
  expect(fetchImpl).toHaveBeenLastCalledWith(
    src,
    expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }),
  );
  expect(playing).toHaveBeenCalledOnce();
  expect(audio.src).toBe("blob:local");
  expect(ui.host.innerHTML).not.toContain(src);
  const slider = ui.host.querySelector('input[type="range"]') as HTMLInputElement;
  await key(slider, "ArrowRight");
  expect(audio.currentTime).toBe(5);
  expect(slider.getAttribute("aria-valuetext")).toBe("5 seconds of 1 minute 5 seconds");
  await click(button("Playback speed 1×"));
  expect(audio.playbackRate).toBe(1.5);
  await click(button("Pause The sea"));
  await click(button("Play The sea"));
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  await act(() => audio.dispatchEvent(new Event("ended")));
  expect(audio.currentTime).toBe(0);
  await ui.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:local");
});

it("never plays audio that finishes loading after an account switch, even before unmount", async () => {
  const leave = switchableSession();
  const loading = deferred<Response>();
  fetchImpl.mockReturnValueOnce(loading.promise);
  const ui = await mount(<RecordingPlayer src={src} label="Private" fetchImpl={fetchImpl} />);
  await click(button("Play Private"));
  expect(fetchImpl).toHaveBeenCalledOnce();
  leave();
  await act(() => loading.resolve(new Response(blob())));
  expect(playing).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  await ui.unmount();
});

it("cancels a slow read and ignores its late response, including after the source changes", async () => {
  const late = deferred<Response>();
  fetchImpl.mockReturnValueOnce(late.promise);
  const ui = await mount(<RecordingPlayer src={src} label="Old" fetchImpl={fetchImpl} />);
  await click(button("Play Old"));
  const signal = fetchImpl.mock.calls[0]?.[1]?.signal;
  await click(button("Cancel loading Old"));
  expect(signal?.aborted).toBe(true);
  await ui.render(
    <RecordingPlayer src={src.replace("idea", "next")} label="New" fetchImpl={fetchImpl} />,
  );
  await act(() => late.resolve(new Response(blob())));
  expect(playing).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  await click(button("Play New"));
  expect(playing).toHaveBeenCalledOnce();
});

it("starting another recording or pressing Play elsewhere cancels a pending Play", async () => {
  const late = deferred<Response>();
  const later = deferred<Response>();
  fetchImpl.mockReturnValueOnce(late.promise);
  await mount(
    <>
      <RecordingPlayer src={src} label="First" fetchImpl={fetchImpl} />
      <RecordingPlayer src={src.replace("idea", "next")} label="Next" fetchImpl={fetchImpl} />
      <CaptureBar />
    </>,
  );
  await click(button("Play First"));
  const signal = fetchImpl.mock.calls[0]?.[1]?.signal;
  await click(button("Play Next"));
  expect(signal?.aborted).toBe(true);
  expect(playing).toHaveBeenCalledOnce();
  await act(() => late.resolve(new Response(blob())));
  expect(playing).toHaveBeenCalledOnce();
  expect(button("Pause Next")).toBeTruthy();
  fetchImpl.mockReturnValueOnce(later.promise);
  await click(button("Play First"));
  const pending = fetchImpl.mock.calls[2]?.[1]?.signal;
  await click(button("Record"));
  expect(pending?.aborted).toBe(true);
  await act(() => later.resolve(new Response(blob())));
  expect(playing).toHaveBeenCalledOnce();
  expect(button("Play First")).toBeTruthy();
  expect(button("Play Next")).toBeTruthy();
  await click(button("Stop"));
  await click(button("Add to note"));
});

it("can discard a stopped preview when the note becomes read-only", async () => {
  const control = createRef<RecordingControl>();
  const onKeep = vi.fn();
  const onClose = vi.fn();
  const panel = (disabled: boolean) => (
    <VoiceRecorderPanel control={control} onKeep={onKeep} onClose={onClose} disabled={disabled} />
  );
  const ui = await mount(panel(false));
  await click(button("Stop"));
  await ui.render(panel(true));
  expect(button("Save file").disabled).toBe(false);
  await click(button("Add to note"));
  expect(onKeep).not.toHaveBeenCalled();
  await click(button("Discard"));
  const prompt = document.querySelector('[role="alertdialog"]');
  expect(prompt?.textContent).toContain("can't be undone");
  await click(button("Discard", prompt as Element));
  expect(onClose).toHaveBeenCalledOnce();
});

it("keeps an open note's recording before following a link to another note", async () => {
  const original: StoredNote = {
    ...note,
    location: "active",
    title: "Bluebells",
    body: "<p>Birds</p>",
    format: "text/html",
    labels: [],
    revisions: [],
    etag: '"1"',
  };
  const other = {
    ...original,
    url: `${root}notes/two.ttl`,
    title: "Flowers",
    body: `<p><a href="${original.url}">Bluebells</a></p>`,
  };
  Object.assign(mocks.context, {
    notes: [original, other],
    prefs: { pinned: [], colours: {} },
    opener: { current: null },
    openNote: vi.fn(),
    closeNote: vi.fn(),
    commit: vi.fn(),
  });
  await mount(<NoteDialog note={original} />);
  await click(button("Record"));
  expect(MicrophoneRecorder.last.state).toBe("recording");
  const link = document.querySelector(".notes-backlinks a") as HTMLAnchorElement;
  expect(link.textContent).toBe("Flowers");
  const follow = new MouseEvent("click", { bubbles: true, cancelable: true });
  await act(() => link.dispatchEvent(follow));
  expect(follow.defaultPrevented).toBe(true);
  expect(track.stop).toHaveBeenCalledOnce();
  expect(recorder()?.textContent).toContain("Add or discard");
  expect(document.activeElement).toBe(button("Add to note"));
  expect(mocks.context.openNote).not.toHaveBeenCalled();
  await click(button("Play Voice note"));
  expect(playing).toHaveBeenCalledOnce();
  expect(store.uploadImage).not.toHaveBeenCalled();
});

async function openRecordedNote(withId = false) {
  const pod = createDemoPod({ root });
  const open = () => createNotesStore({ fetch: pod.fetch, webId, podRoot: root });
  const notes = open();
  const file = await notes.uploadImage(blob());
  const input = {
    title: crypto.randomUUID(),
    body: `<p>Before</p><img src="${file}" alt="Wind (0:12)"><p>After</p>`,
  };
  const original = withId
    ? await notes.createOnce(input, crypto.randomUUID())
    : await notes.create(input);
  Object.assign(mocks.context, {
    store: notes,
    notes: [original],
    prefs: { pinned: [], colours: {} },
    opener: { current: null },
    openNote: vi.fn(),
    closeNote: vi.fn(),
    commit: vi.fn(),
  });
  const ui = await mount(<NoteDialog note={original} />);
  await frame();
  const other = open();
  const renameElsewhere = async () => {
    const incoming = await other.save(
      original,
      { body: original.body.replace("Wind (0:12)", "River (0:12)") },
      original.etag,
    );
    mocks.context.notes = [incoming];
    await ui.render(<NoteDialog note={incoming} />);
    await frame();
    expect(button("Play River")).toBeDefined();
  };
  return { notes, original, file, ui, other, renameElsewhere };
}

async function removeAndClose(withId = true) {
  const { notes, original, file, ui, other } = await openRecordedNote(withId);
  await click(button("Remove Wind"));
  const undo = mocks.toast.success.mock.lastCall?.[1].action;
  expect(undo.label).toBe("Undo");
  await click(button("Close"));
  expect(mocks.context.closeNote).toHaveBeenCalledOnce();
  await ui.unmount();
  await frame();
  const pending = getPendingDrafts(webId);
  await vi.waitFor(() => expect(pending.get(original.url)).toBeUndefined());
  const saved = await other.read(original.url);
  if (!saved) throw new Error("Missing note");
  expect(saved.body).not.toContain(file);
  return {
    notes,
    original,
    file,
    saved,
    other,
    pending,
    undo: () =>
      act(async () => {
        await undo.onClick();
      }),
  };
}

it.each([
  "unchanged",
  "on this device",
  "on another device",
] as const)("Undo after Close restores a recording through the registry and keeps later edits (%s)", async (where) => {
  const { saved, original, other, undo, file, pending, notes } = await removeAndClose(
    where !== "unchanged",
  );
  const edited = { title: "Changed", labels: ["Nature"], body: `${saved.body}<p>Later words</p>` };
  if (where === "on this device") pending.change(saved, edited, (...args) => notes.save(...args));
  if (where === "on another device") await other.save(saved, edited, saved.etag);
  const acknowledged = vi.fn();
  const unsubscribe = pending.subscribe(acknowledged);
  try {
    await undo();
    await vi.waitFor(() =>
      expect(acknowledged).toHaveBeenCalledWith(
        original.url,
        expect.objectContaining({ body: expect.stringContaining(file) }),
      ),
    );
    const back = await other.read(original.url);
    expect(noteRecordings(back?.body ?? "", root)).toEqual([
      { src: file, name: "Wind", seconds: 12 },
    ]);
    if (where === "unchanged") expect(back?.body).toBe(original.body);
    else {
      expect(back).toMatchObject({ title: edited.title, labels: edited.labels });
      expect(back?.body).toContain("<p>Later words</p>");
    }
    expect(pending.get(original.url)).toBeUndefined();
    await undo();
    expect((await other.read(original.url))?.etag).toBe(back?.etag);
  } finally {
    unsubscribe();
    pending.discard(original.url);
  }
});

it.each([
  "before",
  "during",
  "failure",
])("ignores a recording Undo from the last account (%s)", async (when) => {
  const leave = switchableSession();
  const { saved, other, undo, notes } = await removeAndClose();
  const read = vi.spyOn(notes, "read").mockImplementation(async () => {
    leave();
    if (when === "failure") throw { status: 403 };
    return saved;
  });
  if (when === "before") leave();
  await undo();
  expect(read).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect((await other.read(saved.url))?.etag).toBe(saved.etag);
});

it("queues Undo behind the removal still saving when the editor closes", async () => {
  const { notes, original, file, ui, other } = await openRecordedNote(true);
  const release = deferred<void>();
  const save = notes.save.bind(notes);
  const writes = vi.spyOn(notes, "save").mockImplementationOnce(async (...args) => {
    await release.promise;
    return save(...args);
  });
  await click(button("Remove Wind"));
  const undo = mocks.toast.success.mock.lastCall?.[1].action;
  await click(button("Close"));
  await ui.unmount();
  const pending = getPendingDrafts(webId);
  try {
    expect(writes).toHaveBeenCalledOnce();
    expect(pending.get(original.url)?.draft.body).not.toContain(file);
    await act(async () => {
      const restored = undo.onClick();
      expect(pending.get(original.url)?.draft.body).toContain(file);
      release.resolve();
      await restored;
    });
    expect(writes).toHaveBeenCalledTimes(2);
    expect(pending.get(original.url)).toBeUndefined();
    expect((await other.read(original.url))?.body).toBe(original.body);
  } finally {
    release.resolve();
    pending.discard(original.url);
  }
});

it.each([
  "replacement",
  "refused",
] as const)("Undo after Close reports a problem without changing another note (%s)", async (reason) => {
  const { notes, saved, other, undo, pending } = await removeAndClose();
  const read = vi.spyOn(notes, "read");
  if (reason === "replacement")
    read.mockResolvedValueOnce({ ...saved, instanceId: crypto.randomUUID() });
  else read.mockRejectedValueOnce({ status: 403 });
  await undo();
  expect(mocks.toast.error).toHaveBeenCalledWith(
    reason === "refused" ? "You don't have access." : "Couldn't restore the recording.",
  );
  expect(pending.get(saved.url)).toBeUndefined();
  expect((await other.read(saved.url))?.etag).toBe(saved.etag);
});

it("leaves an incoming rename alone when the name field was untouched", async () => {
  const { notes, original, ui, other, renameElsewhere } = await openRecordedNote();
  const save = vi.spyOn(notes, "save");
  await click(button("Rename Wind"));
  await renameElsewhere();
  expect(leavingNeedsWarning()).toBe(false);
  await act(() => document.querySelector<HTMLInputElement>(".notes-voice-rename input")?.blur());
  await click(button("Close"));
  await ui.unmount();
  expect(save).not.toHaveBeenCalled();
  expect((await other.read(original.url))?.body).toContain("River (0:12)");
});

it.each([
  "Keep my name",
  "Use saved name",
])("asks which of two recording names to keep (%s)", async (choice) => {
  const { notes, original, ui, other, renameElsewhere } = await openRecordedNote();
  const save = vi.spyOn(notes, "save");
  await click(button("Rename Wind"));
  await fill("Name of the recording", "Breeze");
  await renameElsewhere();
  const field = document.querySelector<HTMLInputElement>(
    ".notes-voice-rename input",
  ) as HTMLInputElement;
  await act(() => field.blur());
  await act(() => window.dispatchEvent(new Event("pagehide")));
  await click(button("Close"));
  expect(mocks.context.closeNote).not.toHaveBeenCalled();
  expect(document.querySelector(".notes-voice-rename [role=alert]")?.textContent).toContain(
    "River",
  );
  expect(field.value).toBe("Breeze");
  expect(document.activeElement).toBe(field);
  expect(save).not.toHaveBeenCalled();
  expect(leavingNeedsWarning()).toBe(true);
  await click(button(choice));
  expect(leavingNeedsWarning()).toBe(false);
  await click(button("Close"));
  expect(mocks.context.closeNote).toHaveBeenCalledOnce();
  await ui.unmount();
  const name = choice === "Keep my name" ? "Breeze" : "River";
  await vi.waitFor(async () =>
    expect((await other.read(original.url))?.body).toContain(`${name} (0:12)`),
  );
  expect(save).toHaveBeenCalledTimes(choice === "Keep my name" ? 1 : 0);
});

it.each([
  "navigate",
  "pagehide",
])("keeps a recording name typed just before leaving (%s)", async (how) => {
  const editor = new Editor({ extensions: noteViewExtensions(fetchImpl, root) });
  const ui = await mount(<EditorContent editor={editor} />);
  await act(() => expect(insertRecording(editor, src, "Wind (0:12)")).toBe(true));
  await frame();
  await click(button("Rename Wind"));
  await fill("Name of the recording", "Wind & waves");
  if (how === "navigate") {
    const go = vi.fn();
    await act(() => leaveBy(go, vi.fn()));
    expect(go).toHaveBeenCalledOnce();
  } else await act(() => window.dispatchEvent(new Event("pagehide")));
  expect(noteRecordings(editor.getHTML(), root)).toEqual([
    { src, name: "Wind & waves", seconds: 12 },
  ]);
  expect(leavingNeedsWarning()).toBe(false);
  await ui.unmount();
  editor.destroy();
});

it("keeps a name when focus moves outside the recording and cancels only on Escape", async () => {
  const editor = new Editor({ extensions: noteViewExtensions(fetchImpl, root) });
  const ui = await mount(<EditorContent editor={editor} />);
  await act(() => expect(insertRecording(editor, src, "Wind (0:12)")).toBe(true));
  await frame();
  const field = () => ui.host.querySelector(".notes-voice-rename input") as HTMLInputElement;
  await click(button("Rename Wind"));
  await fill("Name of the recording", "Coast");
  await act(() => field().blur());
  await frame();
  expect(noteRecordings(editor.getHTML(), root)).toEqual([{ src, name: "Coast", seconds: 12 }]);
  await click(button("Rename Coast"));
  await fill("Name of the recording", "Unfinished");
  await key(field(), "Escape");
  await frame();
  expect(document.activeElement).toBe(button("Rename Coast"));
  expect(editor.getHTML()).not.toContain("Unfinished");
  await click(button("Rename Coast"));
  await fill("Name of the recording", "Wave");
  const press = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true });
  document.documentElement.setAttribute("data-phone-keyboard", "");
  try {
    button("Save name").dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field());
  } finally {
    document.documentElement.removeAttribute("data-phone-keyboard");
  }
  await act(() => button("Save name").focus());
  await click(button("Save name"));
  expect(noteRecordings(editor.getHTML(), root)).toEqual([{ src, name: "Wave", seconds: 12 }]);
  await ui.unmount();
  editor.destroy();
});

it("keeps one tab stop when Record goes away and arrows pass unavailable commands", async () => {
  const editor = new Editor({ extensions: noteViewExtensions(fetchImpl, root) });
  const draw = vi.fn();
  const toolbar = (onRecord?: () => void) => (
    <NoteToolbar
      editor={editor}
      announce={vi.fn()}
      onLink={vi.fn()}
      onDraw={draw}
      onRecord={onRecord}
    />
  );
  const ui = await mount(toolbar(vi.fn()));
  const stops = () => [...ui.host.querySelectorAll('.notes-toolbar button[tabindex="0"]')];
  expect(stops()).toEqual([button("Checklist")]);
  await act(() => button("Checklist").focus());
  // Undo, Redo and More formatting have nothing to offer on a blank desktop note.
  await key(button("Checklist"), "End");
  expect(document.activeElement).toBe(button("Link"));
  await key(button("Link"), "ArrowLeft");
  expect(document.activeElement).toBe(button("Record"));
  expect(stops()).toEqual([button("Record")]);
  await ui.render(toolbar());
  expect(stops()).toEqual([button("Checklist")]);
  await act(() => button("Checklist").focus());
  await key(button("Checklist"), "ArrowLeft");
  expect(document.activeElement).toBe(button("Link"));
  await key(button("Link"), "Home");
  expect(document.activeElement).toBe(button("Checklist"));
  await ui.unmount();
  editor.destroy();
});

it("renames the right recording, removes it and offers Undo in the real editor", async () => {
  const editor = new Editor({
    extensions: noteViewExtensions(fetchImpl, root),
    content: "<p></p>",
  });
  const ui = await mount(<EditorContent editor={editor} />);
  await act(() => expect(insertRecording(editor, src, "Memo (0:12)")).toBe(true));
  await frame();
  expect(fetchImpl).not.toHaveBeenCalled();
  await click(button("Rename Memo"));
  await fill("Name of the recording", "Town bells");
  await key(ui.host.querySelector(".notes-voice-rename input") as HTMLElement, "Enter");
  expect(noteRecordings(editor.getHTML(), root)).toEqual([
    { src, name: "Town bells", seconds: 12 },
  ]);
  await click(button("Remove Town bells"));
  expect(editor.getHTML()).not.toContain(src);
  const undo = mocks.toast.success.mock.lastCall?.[1].action;
  expect(undo.label).toBe("Undo");
  await act(() => editor.commands.insertContentAt(1, "Keep these words"));
  await act(() => undo.onClick());
  expect(editor.getText()).toContain("Keep these words");
  expect(noteRecordings(editor.getHTML(), root)).toEqual([
    { src, name: "Town bells", seconds: 12 },
  ]);
  await ui.unmount();
  editor.destroy();
});

it("refuses voice sources outside this account even if inserted programmatically", async () => {
  const editor = new Editor({ extensions: noteViewExtensions(fetchImpl, root) });
  const ui = await mount(<EditorContent editor={editor} />);
  await act(() => insertRecording(editor, src.replace("alice", "other"), "Wrong (0:01)"));
  await frame();
  expect(ui.host.querySelector(".notes-recording")).toBeNull();
  expect(fetchImpl).not.toHaveBeenCalled();
  await ui.unmount();
  editor.destroy();
});

it("stops before a discard question and only discards on confirmation", async () => {
  const control = createRef<RecordingControl>();
  const onKeep = vi.fn();
  const onClose = vi.fn();
  await mount(<VoiceRecorderPanel control={control} onKeep={onKeep} onClose={onClose} />);
  await click(button("Cancel recording"));
  expect(track.stop).toHaveBeenCalledOnce();
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain("can't be undone");
  expect(onClose).not.toHaveBeenCalled();
  await click(button("Keep editing", dialog as Element));
  await click(button("Discard"));
  await click(button("Discard", document.querySelector('[role="alertdialog"]') as Element));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onKeep).not.toHaveBeenCalled();
});
