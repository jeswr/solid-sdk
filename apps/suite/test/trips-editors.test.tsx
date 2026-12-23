// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { BookingEditor, TripEditor } from "../src/apps/trips/components/editors";
import { ReadNotice } from "../src/apps/trips/components/read-notice";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";

const addBooking = vi.fn();
const editBooking = vi.fn();
vi.mock("../src/apps/trips/state/trips-context", () => ({
  useTrips: () => ({ state: { addBooking, editBooking } }),
}));
vi.mock("@jeswr/suite-ui", () => {
  const Wrapper = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Wrapper,
    DialogContent: Wrapper,
    DialogTitle: Wrapper,
    DialogDescription: Wrapper,
    Input: (props: React.ComponentProps<"input">) => <input {...props} />,
    Label: (props: React.ComponentProps<"label">) => (
      <label {...props} htmlFor={props.htmlFor}>
        {props.children}
      </label>
    ),
    Button: (props: React.ComponentProps<"button">) => <button {...props} />,
    Textarea: (props: React.ComponentProps<"textarea">) => <textarea {...props} />,
    Select: Wrapper,
    SelectContent: Wrapper,
    SelectItem: Wrapper,
    SelectTrigger: Wrapper,
    SelectValue: Wrapper,
  };
});
const trip = {
  id: "https://pod.example/trips/one#it",
  name: "Example",
  startDate: "2026-12-01",
  endDate: "2026-12-02",
  reservations: [],
};
const host = document.createElement("div");
document.body.append(host);
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  if (root) await act(() => root?.unmount());
  root = undefined;
  vi.clearAllMocks();
});
async function mount(booking?: React.ComponentProps<typeof BookingEditor>["booking"]) {
  root = createRoot(host);
  const close = vi.fn();
  await act(() => root?.render(<BookingEditor trip={trip} booking={booking} close={close} />));
  return close;
}
function field(name: string) {
  const label = [...host.querySelectorAll("label")].find((entry) => entry.textContent === name);
  return (host.querySelector(`[aria-label="${name}"]`) ??
    host.querySelector(`[id="${label?.htmlFor}"]`)) as HTMLInputElement;
}
/** React listens for the native event, so the value has to go in through the native setter. */
async function type(name: string, value: string) {
  const input = field(name);
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(() =>
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}
it("works out each offset from the airports, and never asks for one", async () => {
  const close = await mount();
  expect(host.textContent).not.toMatch(/UTC|offset/i);
  await type("Flight number", "EX 123");
  await type("From", "London Heathrow (LHR)");
  await type("To", "Lisbon Humberto Delgado (LIS)");
  await type("Departs: time", "09:30");
  await type("Arrives: time", "12:30");
  expect(host.textContent).toContain("London time");
  expect(host.textContent).toContain("Lisbon time");
  await type("To", "Paris Charles de Gaulle (CDG)");
  await submit();
  expect(addBooking).toHaveBeenCalledWith(
    trip.id,
    expect.objectContaining({
      number: "EX 123",
      title: undefined,
      fromCode: "LHR",
      toCode: "CDG",
      start: "2026-12-01T09:30:00+00:00",
      end: "2026-12-01T12:30:00+01:00",
    }),
  );
  // A manual booking never claims email-markup trust.
  expect(addBooking.mock.calls[0]?.[1]).not.toHaveProperty("trust");
  expect(close).toHaveBeenCalledOnce();
});
it("asks before the page is left with unsaved work, and not otherwise", async () => {
  await mount();
  expect(leavingNeedsWarning()).toBe(false);
  await type("From", "Lisbon");
  expect(leavingNeedsWarning()).toBe(true);
  await act(() => root?.render(<TripEditor trip={trip} close={vi.fn()} />));
  expect(leavingNeedsWarning()).toBe(false);
  await type("Trip name", "Something else");
  expect(leavingNeedsWarning()).toBe(true);
  await type("Trip name", "Example");
  expect(leavingNeedsWarning()).toBe(false);
  await type("Destination", "Porto");
  await act(() => root?.unmount());
  root = undefined;
  expect(leavingNeedsWarning()).toBe(false);
});
it("saves the day alone when the time isn't known yet", async () => {
  await mount();
  await submit();
  expect(addBooking).toHaveBeenCalledWith(
    trip.id,
    expect.objectContaining({ start: "2026-12-01", end: undefined }),
  );
});
it("explains a missing date and backwards times without creating bookings", async () => {
  const close = await mount();
  await type("Departs: date", "");
  await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Choose the date for “Departs”.");
  await type("Departs: date", "2026-12-01");
  await type("Arrives: date", "2026-11-30");
  await type("Arrives: time", "12:00");
  await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("must be after");
  expect(addBooking).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});
it("edits a stored booking through the store's own path, and keeps its type", async () => {
  const stay = {
    id: "https://pod.example/trips/reservations/one.ttl#it",
    etag: '"1"',
    origin: "manual" as const,
    kind: "LodgingReservation" as const,
    title: "Casa",
    start: "2026-12-01T15:00:00+00:00",
    end: "2026-12-02T11:00:00+00:00",
  };
  await mount(stay);
  expect(host.querySelector('input[type="radio"]')).toBeNull();
  await type("Name of the place", "Casa da Aurora");
  await submit();
  expect(addBooking).not.toHaveBeenCalled();
  expect(editBooking).toHaveBeenCalledWith(
    stay.id,
    expect.objectContaining({ title: "Casa da Aurora", start: stay.start, end: stay.end }),
  );
});
it("shows skipped counts and distinguishes capped partial scans from ordinary load failures", () => {
  expect(renderToString(<ReadNotice notice={{ skipped: 0, capped: false }} />)).toBe("");
  const partial = renderToString(<ReadNotice notice={{ skipped: 3, capped: true }} scan />);
  expect(partial).toContain("Some sources skipped");
  expect(partial).toContain("3");
  expect(partial).toContain("scan limit");
  expect(partial).toContain("partial results");
  const load = renderToString(<ReadNotice notice={{ skipped: 2, capped: false }} />);
  expect(load).toContain("saved items could not be loaded");
  expect(load).toContain("2");
  expect(load).not.toContain("scan limit");
});
