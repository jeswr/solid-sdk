// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bumpAccountEpoch } from "../src/lib/native/account-epoch";

const filesPlugin = vi.hoisted(() => ({
  pdfBegin: vi.fn(async () => ({ handle: "seat" })),
  pdfChunk: vi.fn(async () => {}),
  pdfOpen: vi.fn(async () => {}),
}));
vi.mock("@jeswr/suite-native/capacitor", () => ({ filesPlugin }));
const tickets = {
  owns: () => true,
  open: async () => new Blob(["%PDF-1.7"], { type: "application/pdf" }),
};
const context = { tickets };
vi.mock("../src/apps/trips/state/trips-context", () => ({ useTrips: () => context }));
beforeEach(() => {
  context.tickets = tickets;
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  URL.createObjectURL = vi.fn(() => "blob:ticket");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
async function start() {
  const { TicketButton } = await import("../src/apps/trips/components/tickets");
  const ticket = () => (
    <TicketButton
      item={{
        kind: "FlightReservation",
        id: "booking",
        title: "Lisbon",
        tickets: [{ name: "Seat", url: "ticket" }],
      }}
    />
  );
  const { unmount, rerender } = render(ticket());
  fireEvent.click(screen.getByRole("button", { name: "Ticket for Lisbon" }));
  const open = await screen.findByRole("button", { name: "Open PDF" });
  fireEvent.click(open);
  const switchSource = () => {
    context.tickets = { ...tickets };
    rerender(ticket());
  };
  return { open, unmount, switchSource };
}
it("offers a PDF to the phone viewer without putting private bytes at a web address", async () => {
  await start();
  await vi.waitFor(() => expect(filesPlugin.pdfOpen).toHaveBeenCalledWith({ handle: "seat" }));
  expect(filesPlugin.pdfBegin).toHaveBeenCalledWith({ name: "Seat.pdf", size: 8 });
  expect(filesPlugin.pdfChunk).toHaveBeenCalledWith({ handle: "seat", data: btoa("%PDF-1.7") });
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});
it.each([
  "switch",
  "close",
])("cancels a handoff on account or dialog change (%s)", async (action) => {
  const gate = Promise.withResolvers<void>();
  filesPlugin.pdfChunk.mockReturnValueOnce(gate.promise);
  const { open, unmount } = await start();
  await vi.waitFor(() => expect(filesPlugin.pdfChunk).toHaveBeenCalledOnce());
  if (action === "switch") act(bumpAccountEpoch);
  else unmount();
  await act(async () => gate.resolve());
  expect(filesPlugin.pdfOpen).not.toHaveBeenCalled();
  expect(open.isConnected && !!screen.queryByRole("alert")).toBe(false);
});
it("allows one handoff at a time and offers another try after a viewer error", async () => {
  const gate = Promise.withResolvers<void>();
  filesPlugin.pdfOpen.mockReturnValueOnce(gate.promise);
  const { open } = await start();
  await vi.waitFor(() => expect(filesPlugin.pdfOpen).toHaveBeenCalledOnce());
  fireEvent.click(open);
  await act(async () => gate.reject(new Error("unavailable")));
  expect(filesPlugin.pdfBegin).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert").textContent).toContain("phone");
  fireEvent.click(open);
  await vi.waitFor(() => expect(filesPlugin.pdfOpen).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("announces a ready PDF when Trips switches to the offline copy during a transfer", async () => {
  const gate = Promise.withResolvers<void>();
  filesPlugin.pdfChunk.mockReturnValueOnce(gate.promise);
  const { switchSource, open } = await start();
  await vi.waitFor(() => expect(filesPlugin.pdfChunk).toHaveBeenCalledOnce());
  expect(open.getAttribute("aria-busy")).toBe("true");
  switchSource();
  await act(async () => gate.resolve());
  expect(filesPlugin.pdfOpen).not.toHaveBeenCalled();
  const retry = await screen.findByRole("button", { name: "Open PDF" });
  expect(retry.getAttribute("aria-busy")).toBe("false");
  expect(retry.hasAttribute("aria-disabled")).toBe(false);
  fireEvent.click(retry);
  await vi.waitFor(() => expect(filesPlugin.pdfOpen).toHaveBeenCalledOnce());
});
