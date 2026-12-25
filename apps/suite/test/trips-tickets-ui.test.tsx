// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import {
  type Reservation,
  type TicketFile,
  TicketFileError,
  TripsPrivacyError,
} from "@jeswr/solid-trips";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TicketButton, TicketField } from "../src/apps/trips/components/tickets";
import { TicketStorageError } from "../src/apps/trips/lib/data/tickets";

const tickets = {
  add: vi.fn(),
  open: vi.fn(),
  owns: ({ url }: TicketFile) => url.startsWith("https://pod.example/trips/tickets/"),
};
vi.mock("../src/apps/trips/state/trips-context", () => ({ useTrips: () => ({ tickets }) }));
const at = (name: string): TicketFile => ({
  name,
  url: `https://pod.example/trips/tickets/${name}`,
});
const booking = (...own: TicketFile[]): Reservation => ({
  id: "https://pod.example/trips/reservations/a#it",
  kind: "FlightReservation",
  title: "To Lisbon",
  tickets: own,
});
beforeEach(() => {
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
  vi.unstubAllGlobals();
});
function Form({
  first = [] as TicketFile[],
  busy = () => {},
}: {
  first?: TicketFile[];
  busy?: (on: boolean) => void;
}) {
  const [now, setNow] = useState<readonly TicketFile[]>(first);
  return <TicketField tickets={now} onChange={(next) => setNow(next)} onBusy={busy} />;
}
const choose = (...files: File[]) =>
  fireEvent.change(document.querySelector("input[type=file]") as HTMLInputElement, {
    target: { files },
  });

it("lists a ticket once it is in the pod, and takes it off again", async () => {
  const busy = vi.fn();
  tickets.add.mockResolvedValue(at("Seat"));
  render(<Form busy={busy} />);
  choose(new File(["x"], "Seat.pdf"));
  expect(screen.getByRole("status").textContent).toBe("Adding Seat.pdf…");
  fireEvent.click(await screen.findByRole("button", { name: "Remove Seat" }));
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a ticket" }));
  expect(busy.mock.calls).toEqual([[true], [false]]);
  expect(screen.getByRole("group", { name: "Tickets" })).toBeTruthy();
});
it("says why a file wasn't added", async () => {
  render(<Form />);
  for (const [cause, words] of [
    [new TicketFileError("type"), "PDF or a PNG"],
    [new TicketFileError("size"), "larger than 20 MB"],
    [new TripsPrivacyError("", "shared"), "folder is shared"],
    [new TypeError("no connection"), "Check your connection"],
    [new TicketStorageError(), "free space"],
  ] as const) {
    tickets.add.mockRejectedValueOnce(cause);
    choose(new File(["x"], "Seat.pdf"));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain(words));
  }
});
it("has room for ten", async () => {
  tickets.add.mockResolvedValue(at("Last"));
  render(<Form first={Array.from({ length: 9 }, (_, n) => at(`Seat ${n}`))} />);
  choose(new File(["x"], "a.pdf"), new File(["x"], "b.pdf"));
  expect((await screen.findByRole("alert")).textContent).toBe("A booking can have 10 tickets.");
  expect(tickets.add).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Add a ticket" })).toHaveProperty("disabled", true);
});
it("shows a picture, and says when a ticket can't be opened", async () => {
  tickets.open.mockRejectedValueOnce(new TypeError("no connection"));
  tickets.open.mockResolvedValue(new Blob(["x"], { type: "image/png" }));
  render(<TicketButton item={booking(at("Seat"))} />);
  fireEvent.click(screen.getByRole("button", { name: "Ticket for To Lisbon" }));
  expect((await screen.findByRole("alert")).textContent).toContain("isn't saved on this device");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect((await screen.findByRole("img", { name: "Ticket: Seat" })).getAttribute("src")).toBe(
    "blob:ticket",
  );
});
it("gives a PDF a way to a tab of its own", async () => {
  tickets.open.mockResolvedValue(new Blob(["x"], { type: "application/pdf" }));
  render(<TicketButton item={booking(at("Seat"))} />);
  fireEvent.click(screen.getByRole("button", { name: "Ticket for To Lisbon" }));
  const link = await screen.findByRole("link", { name: /^Open PDF\s*in a new tab$/ });
  expect(link.getAttribute("href")).toBe("blob:ticket");
});
it("offers several in a menu, and none that Trips doesn't keep", () => {
  const elsewhere = { name: "Other", url: "https://other.example/a.pdf" };
  const { rerender } = render(<TicketButton item={booking(at("One"), at("Two"), elsewhere)} />);
  expect(screen.getByRole("button", { name: "2 tickets for To Lisbon" })).toBeTruthy();
  rerender(<TicketButton item={booking(elsewhere)} />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("says that an offline ticket still needs its booking to be saved", async () => {
  tickets.add.mockResolvedValueOnce({ url: "pending-ticket:seat", name: "Seat" });
  render(<Form />);
  choose(new File(["%PDF-1.7"], "Seat.pdf"));
  expect(await screen.findByText(/On this device. Save the booking/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove Seat" }));
  expect(screen.queryByText(/On this device. Save the booking/)).toBeNull();
});
