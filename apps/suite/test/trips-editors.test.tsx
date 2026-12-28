// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { Readers } from "@jeswr/solid-trips";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { BookingEditor, TripEditor } from "../src/apps/trips/components/editors";
import { ReadNotice } from "../src/apps/trips/components/read-notice";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";

const add = vi.fn();
const addBooking = vi.fn();
const editBooking = vi.fn();
const edit = vi.fn();
const readers = vi.fn((): Readers | undefined => undefined);
const refusal = vi.fn((): "changed" | "deleted" | undefined => undefined);
vi.mock("../src/apps/trips/state/trips-context", () => ({
  useTrips: () => ({
    reservations: [],
    store: { readers },
    state: { add, addBooking, editBooking, edit, refusal, version: () => 3 },
  }),
}));
vi.mock("@jeswr/suite-ui", () => {
  const Wrapper = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  // The question before closing is covered with the real dialogs in trips-app.test.ts.
  const Hidden = () => null;
  return {
    AlertDialog: Hidden,
    AlertDialogAction: Hidden,
    AlertDialogCancel: Hidden,
    AlertDialogContent: Hidden,
    AlertDialogDescription: Hidden,
    AlertDialogFooter: Hidden,
    AlertDialogHeader: Hidden,
    AlertDialogTitle: Hidden,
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
    Checkbox: ({
      checked,
      onCheckedChange,
      ...props
    }: { checked: boolean; onCheckedChange: (on: boolean) => void } & Omit<
      React.ComponentProps<"input">,
      "checked"
    >) => (
      <input
        {...props}
        type="checkbox"
        checked={checked}
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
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
  const label = [...host.querySelectorAll("label")].find(
    (entry) => entry.htmlFor && entry.textContent === name,
  );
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
    undefined,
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
it("says what is wrong with a picture's address, and keeps what was typed", async () => {
  root = createRoot(host);
  const close = vi.fn();
  await act(() => root?.render(<TripEditor trip={trip} close={close} />));
  await type("Picture address", "holiday.jpg");
  await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    "The picture's address must start with https://.",
  );
  expect(field("Picture address").value).toBe("holiday.jpg");
  expect(close).not.toHaveBeenCalled();
  await type("Picture address", "https://pictures.example/holiday.jpg");
  await submit();
  expect(close).toHaveBeenCalled();
});
// The message was only read out: nothing said which field it was about, and the keyboard stayed put.
it("puts the keyboard on the field that is wrong, which says why", async () => {
  root = createRoot(host);
  await act(() => root?.render(<TripEditor close={vi.fn()} />));
  const wrong = async (name: string, message: string) => {
    await submit();
    const input = field(name);
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(message);
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(alert?.id);
    expect(host.querySelectorAll("[aria-invalid]")).toHaveLength(1);
  };
  await wrong("Destination", "Give the trip a destination or a name.");
  await type("Destination", "Porto");
  await wrong("First day", "Choose the dates of your trip.");
  await type("First day", "2027-05-02");
  await type("Last day", "2027-05-01");
  await wrong("Last day", "The last day must be on or after the first.");
  await type("Last day", "");
  await wrong("Last day", "Choose the dates of your trip.");
  await act(() => root?.unmount());
  await mount();
  await type("Cost", "cheap");
  await submit();
  expect(document.activeElement).toBe(field("Cost"));
  expect(field("Cost").getAttribute("aria-invalid")).toBe("true");
});
it("opens the part of the form that holds what is wrong", async () => {
  await mount();
  await type("Cost", "cheap");
  const part = host.querySelector("details") as HTMLDetailsElement;
  part.open = false;
  await submit();
  expect(part.open).toBe(true);
  expect(document.activeElement).toBe(field("Cost"));
});
it("says who sees the cost and the notes of a booking that is shared", async () => {
  const booking = { id: "one", kind: "EventReservation", title: "Opera" } as const;
  const said = () => host.textContent?.includes("the people who can open it see its cost");
  for (const [who, expected] of [
    [undefined, false],
    [{ people: [], editors: [], link: false }, false],
    [{ people: ["https://anna.example/#me"], editors: [], link: false }, true],
    [{ people: [], editors: [], link: true }, true],
  ] as const) {
    readers.mockReturnValue(who);
    await mount(booking);
    expect(said()).toBe(expected);
    await act(() => root?.unmount());
  }
  root = undefined;
  readers.mockReset();
});
it("starts another trip from one, for other days, with nothing ticked off and no bookings", async () => {
  root = createRoot(host);
  const from = {
    ...trip,
    destination: "Porto",
    notes: "Bring cash",
    checklist: "- [x] Passport",
    reservations: ["booking"],
  };
  await act(() => root?.render(<TripEditor copyOf={from} close={vi.fn()} />));
  expect(field("Trip name").value).toBe("Example");
  expect(field("First day").value).toBe("");
  await type("First day", "2027-05-01");
  await submit();
  expect(add).toHaveBeenCalledExactlyOnceWith(
    {
      id: expect.stringMatching(/^pending:/),
      name: "Example",
      destination: "Porto",
      startDate: "2027-05-01",
      endDate: "2027-05-01",
      notes: "Bring cash",
      checklist: "- [ ] Passport",
      cover: undefined,
      reservations: [],
    },
    undefined,
  );
});
it("adds something without a date, keeping what was typed when its type changes", async () => {
  root = createRoot(host);
  const close = vi.fn();
  await act(() => root?.render(<BookingEditor trip={trip} idea close={close} />));
  expect(field("Starts: date")).toBeNull();
  await type("Activity", "Tile museum");
  await type("Cost", "8");
  const kind = (name: string) =>
    [...host.querySelectorAll<HTMLLabelElement>(".tr-kinds label")]
      .find(({ textContent }) => textContent === name)
      ?.querySelector("input");
  // A flight always has a day.
  await act(() => kind("Flight")?.click());
  expect(field("Departs: date").value).toBe("2026-12-01");
  await act(() => kind("Restaurant")?.click());
  await act(() => field("No date yet").click());
  await submit();
  expect(addBooking).toHaveBeenCalledWith(
    trip.id,
    expect.objectContaining({
      kind: "FoodEstablishmentReservation",
      title: "Tile museum",
      price: 8,
      start: undefined,
      end: undefined,
    }),
    undefined,
  );
  expect(close).toHaveBeenCalledOnce();
});
it("saves the day alone when the time isn't known yet", async () => {
  await mount();
  await submit();
  expect(addBooking).toHaveBeenCalledWith(
    trip.id,
    expect.objectContaining({ start: "2026-12-01", end: undefined }),
    undefined,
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
    3,
    undefined,
  );
});
// A form opened before the page read a newer version used to write its old values over that.
it("keeps the form open, with what was typed, when the record changed or went", async () => {
  const alert = () => host.querySelector('[role="alert"]')?.textContent;
  const close = await mount({ id: "booking", kind: "LodgingReservation", start: "2026-12-01" });
  await type("Name of the place", "Casa Azul");
  refusal.mockReturnValueOnce("changed");
  await submit();
  expect(refusal).toHaveBeenLastCalledWith("booking", 3);
  expect(alert()).toContain("This booking was changed somewhere else");
  expect(field("Name of the place").value).toBe("Casa Azul");
  expect(editBooking).not.toHaveBeenCalled();
  await act(() => root?.unmount());
  const closeNew = await mount();
  refusal.mockReturnValueOnce("deleted");
  await submit();
  expect(alert()).toContain("This trip isn't in your pod any more");
  // A trip that was only renamed can still take a new booking.
  refusal.mockReturnValueOnce("changed");
  await submit();
  expect(addBooking).toHaveBeenCalledOnce();
  expect(closeNew).toHaveBeenCalledOnce();
  await act(() => root?.render(<TripEditor trip={trip} close={close} />));
  await type("Trip name", "Something else");
  refusal.mockReturnValueOnce("changed");
  await submit();
  expect(alert()).toContain("This trip was changed somewhere else");
  // No field is wrong, so none is called that.
  expect(host.querySelector("[aria-invalid]")).toBeNull();
  expect(field("Trip name").value).toBe("Something else");
  expect(edit).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  await submit();
  expect(edit).toHaveBeenCalledWith(
    trip.id,
    expect.objectContaining({ name: "Something else" }),
    3,
    undefined,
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
