// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ScanLog } from "@/components/scan-log";
import { useBarcodeScanner } from "./use-barcode-scanner";

const decode = vi.hoisted(() => vi.fn());
vi.mock("zxing-wasm/reader", () => ({ readBarcodes: decode }));

function camera() {
  const stopTrack = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const raf = vi.fn().mockReturnValue(1);
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const detect = vi.fn();
  function Scanner({ active }: { active: boolean }) {
    const { videoRef, scanning, error, stop } = useBarcodeScanner(detect, { active });
    return (
      <>
        <video ref={videoRef} muted playsInline />
        <button onClick={stop}>Stop</button>
        <p>{error ?? (scanning ? "Scanning" : "Stopped")}</p>
      </>
    );
  }
  return { Scanner, detect, play, raf, stopTrack, getUserMedia, stream };
}

it("ignores decoder results after switching to manual entry and restarting", async () => {
  const { Scanner, detect, raf, stopTrack } = camera();
  const hit = Promise.withResolvers<{ isValid: boolean; text: string }[]>();
  decode.mockReturnValueOnce(hit.promise);
  const view = render(<Scanner active />);
  await screen.findByText("Scanning");
  const video = view.container.querySelector("video")!;
  Object.defineProperties(video, {
    readyState: { value: 4 }, videoWidth: { value: 10 }, videoHeight: { value: 12 },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(), getImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const pendingFrame = raf.mock.calls[0][0]();
  expect(decode).toHaveBeenCalledOnce();
  view.rerender(<Scanner active={false} />);
  view.rerender(<Scanner active />);
  await screen.findByText("Scanning");
  await act(async () => {
    hit.resolve([{ isValid: true, text: "5000159407236" }]);
    await pendingFrame;
  });
  expect(detect).not.toHaveBeenCalled();
  expect(stopTrack).toHaveBeenCalledOnce();
  expect(screen.getByText("Scanning")).toBeInTheDocument();

  // The new generation must still be able to complete a scan.
  decode.mockResolvedValueOnce([{ isValid: true, text: "1234567890128" }]);
  await act(async () => raf.mock.calls[1][0]());
  expect(detect).toHaveBeenCalledExactlyOnceWith("1234567890128");
  expect(stopTrack).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Stopped")).toBeInTheDocument();
});

it("releases a camera acquired after stop", async () => {
  const { Scanner, getUserMedia, play, stopTrack, stream } = camera();
  const pending = Promise.withResolvers<typeof stream>();
  getUserMedia.mockReturnValue(pending.promise);
  render(<Scanner active />);
  await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
  act(() => screen.getByRole("button").click());
  await act(async () => pending.resolve(stream));
  expect(stopTrack).toHaveBeenCalledOnce();
  expect(play).not.toHaveBeenCalled();
  expect(screen.getByText("Stopped")).toBeInTheDocument();
});

it.each(["hook", "ScanLog"])("%s uses a muted inline preview and handles blocked playback", async (target) => {
  const { Scanner, play, raf, stopTrack } = camera();
  play.mockRejectedValue(new DOMException("Playback blocked", "NotAllowedError"));
  const view = render(target === "hook" ? <Scanner active /> : <ScanLog />);
  await screen.findByText(/couldn't open the camera/i);
  const video = view.container.querySelector("video")!;
  expect(play).toHaveBeenCalledOnce();
  expect(play.mock.contexts[0]).toBe(video);
  expect(video.muted).toBe(true);
  expect(video.playsInline).toBe(true);
  expect(video.srcObject).toBeNull();
  expect(stopTrack).toHaveBeenCalledOnce();
  expect(raf).not.toHaveBeenCalled();
  if (target === "ScanLog") {
    expect(screen.getByRole("textbox", { name: /by hand/i })).toBeEnabled();
  }
});

it("stops scanning when a video frame cannot be captured", async () => {
  const { Scanner, raf, stopTrack } = camera();
  const view = render(<Scanner active />);
  await screen.findByText("Scanning");
  Object.defineProperties(view.container.querySelector("video")!, {
    readyState: { value: 4 }, videoWidth: { value: 10 }, videoHeight: { value: 12 },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  await act(async () => raf.mock.calls[0][0]());
  expect(stopTrack).toHaveBeenCalledOnce();
  expect(screen.getByText(/enter the barcode by hand/i)).toBeInTheDocument();
});
