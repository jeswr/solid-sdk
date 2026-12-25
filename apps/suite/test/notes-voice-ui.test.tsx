// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { Editor, EditorContent } from "@tiptap/react";
import { createRef, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dropRecording, VoiceRecorder } from "../src/apps/chat/state/recorder";
import { CaptureBar } from "../src/apps/notes/components/capture-bar";
import { insertRecording, NoteRecorder } from "../src/apps/notes/components/note-recorder";
import { NoteToolbar } from "../src/apps/notes/components/note-toolbar";
import { RecordingPlayer } from "../src/apps/notes/components/recording-player";
import {
  type RecordingControl,
  VoiceRecorderPanel,
} from "../src/apps/notes/components/voice-recorder";
import { noteViewExtensions } from "../src/apps/notes/editor/recordings";
import { noteRecordings } from "../src/apps/notes/lib/images";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createPictureStore } from "../src/apps/notes/lib/offline/pictures";
import { MAX_VOICE_MS, useVoiceRecorder } from "../src/lib/voice/recorder";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, click, deferred, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  toast: { error: vi.fn(), success: vi.fn() },
  online: true,
}));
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
const store = { uploadImage: vi.fn<(file: File) => Promise<string>>() };
const create = vi.fn();
const fetchImpl = vi.fn<typeof fetch>();
let audio: HTMLMediaElement;
const playing = vi.fn<() => void>();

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
  finish() {
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: blob() }));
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
  );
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

it("closes once after the last voice bytes arrive, keeping both the words and the recording offline", async () => {
  mocks.online = false;
  MicrophoneRecorder.hold = true;
  const ui = await mount(<CaptureBar />);
  await click(button("Record"));
  await fill("Note text", "Orchard\nWind and rain");
  await click(button("Close"));
  expect(create).not.toHaveBeenCalled();
  expect(button("Close").disabled).toBe(true);
  await act(() => MicrophoneRecorder.last.finish());
  await frame();
  expect(store.uploadImage).not.toHaveBeenCalled();
  expect(create).toHaveBeenCalledExactlyOnceWith(
    { title: "Orchard", body: "<p>Wind and rain</p>", labels: [] },
    false,
    "default",
    [{ id: expect.any(String), voice: true, alt: "Voice note (0:01)" }],
    expect.any(String),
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
  );
  expect(leavingNeedsWarning()).toBe(false);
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
