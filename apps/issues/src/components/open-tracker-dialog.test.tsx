// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { resolveTracker } from "@/lib/profile";
import { OpenTrackerDialog } from "./open-tracker-dialog";

vi.mock("@/lib/profile", () => ({ resolveTracker: vi.fn() }));
afterEach(cleanup);

const ownerWebId = "https://people.example/bob#me";

it("keeps a failed lookup private and lets the person correct the address", async () => {
  const tracker = { ownerWebId, trackerUrl: "https://work.example/team/tracker.ttl" };
  vi.mocked(resolveTracker).mockResolvedValueOnce(tracker);
  const onOpen = vi.fn(() => {
    throw new Error("Error from a remote service");
  });
  render(<OpenTrackerDialog open onOpen={onOpen} onOpenChange={vi.fn()} />);
  const input = screen.getByLabelText("Their WebID");
  fireEvent.change(input, { target: { value: ownerWebId } });
  fireEvent.click(screen.getByRole("button", { name: "Open tracker" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("alert").textContent).toBe(
    "Couldn't open that tracker. Check the address and try again.",
  );
  expect(input.hasAttribute("readonly")).toBe(false);
  expect(screen.getByRole("button", { name: "Open tracker" })).toBeTruthy();
});

it("stops if the person cancelled while waiting for the tracker address", async () => {
  const tracker = { ownerWebId, trackerUrl: "https://people.example/bob/issues/tracker.ttl" };
  const route = Promise.withResolvers<typeof tracker>();
  vi.mocked(resolveTracker).mockReturnValue(route.promise);
  const onOpen = vi.fn();
  render(<OpenTrackerDialog open onOpen={onOpen} onOpenChange={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Their WebID"), { target: { value: ownerWebId } });
  fireEvent.click(screen.getByRole("button", { name: "Open tracker" }));
  await waitFor(() => expect(resolveTracker).toHaveBeenCalledWith(ownerWebId));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await act(async () => route.resolve(tracker));
  expect(onOpen).not.toHaveBeenCalled();
});

it("explains sign-in and opens the chosen person's tracker on their site", async () => {
  const tracker = { ownerWebId, trackerUrl: "https://people.example/bob/issues/tracker.ttl" };
  vi.mocked(resolveTracker).mockResolvedValue(tracker);
  const onOpen = vi.fn();
  render(<OpenTrackerDialog open onOpen={onOpen} onOpenChange={vi.fn()} />);
  expect(screen.getByText(/site will know who you are/i)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Their WebID"), { target: { value: ownerWebId } });
  fireEvent.click(screen.getByRole("button", { name: "Open tracker" }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(tracker));
});

it("asks before identifying the user to a tracker on another site", async () => {
  const tracker = { ownerWebId, trackerUrl: "https://work.example/team/tracker.ttl" };
  vi.mocked(resolveTracker).mockResolvedValue(tracker);
  const onOpen = vi.fn();
  const onOpenChange = vi.fn();
  render(<OpenTrackerDialog open onOpen={onOpen} onOpenChange={onOpenChange} />);
  fireEvent.change(screen.getByLabelText("Their WebID"), { target: { value: ownerWebId } });
  fireEvent.click(screen.getByRole("button", { name: "Open tracker" }));
  await screen.findByText(/work\.example/);
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(tracker));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(resolveTracker).toHaveBeenLastCalledWith(ownerWebId);
});
