// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { clockLabel } from "../src/apps/calendar/state/time-zone";
import { HomeSessionContext, useHomeSession } from "../src/apps/home/components/home-app";
import { useDateLabels } from "../src/apps/photos/components/use-date-labels";
import { fieldLocale } from "../src/apps/tasks/lib/format/locale";
import { formatTime, setDateLocale } from "../src/lib/dates";
import { usePodSessionState } from "../src/lib/session/shell-pod-session";
import type { PodSession } from "../src/lib/session/types";

afterEach(() => {
  cleanup();
  setDateLocale(undefined);
});
const five = new Date(2026, 10, 7, 17, 5);
const Row = () => <p>{formatTime(five)}</p>;
function App() {
  usePodSessionState();
  return <Row />;
}
function Heading() {
  return <h1>{useDateLabels().day("2020-11-07")}</h1>;
}

it("draws an open app's times again when the clock in Settings changes", () => {
  setDateLocale("en-US");
  render(<App />);
  expect(screen.getByText(/5:05\sPM/)).toBeTruthy();
  act(() => setDateLocale("en-US-u-hc-h23"));
  expect(screen.getByText("17:05")).toBeTruthy();
});

it("draws a page again that reaches its app as children", () => {
  function Page() {
    useHomeSession();
    return <Row />;
  }
  setDateLocale("en-US");
  render(
    <HomeSessionContext value={{} as PodSession}>
      <Page />
    </HomeSessionContext>,
  );
  expect(screen.getByText(/5:05\sPM/)).toBeTruthy();
  act(() => setDateLocale("en-US-u-hc-h23"));
  expect(screen.getByText("17:05")).toBeTruthy();
});

it("draws Photos' day headings again in a new language", () => {
  setDateLocale("en-GB");
  render(<Heading />);
  expect(screen.getByRole("heading").textContent).toBe("Sat 7 Nov");
  act(() => setDateLocale("fr-FR"));
  expect(screen.getByRole("heading").textContent).toBe("sam. 7 nov.");
});

it("writes Calendar's hour lines on the chosen clock", () => {
  setDateLocale("en-GB");
  expect([clockLabel("05:00"), clockLabel("17:30"), clockLabel("")]).toEqual([
    "05:00",
    "17:30",
    "",
  ]);
  setDateLocale("en-US");
  expect(clockLabel("05:00")).toMatch(/^5\sAM$/);
  expect(clockLabel("17:30")).toMatch(/^5:30\sPM$/);
});

it("gives Tasks' date fields the chosen clock but English dates", () => {
  setDateLocale("en-US-u-hc-h23");
  expect(fieldLocale()).toBe("en-US-u-hc-h23");
  setDateLocale("fr-FR-u-hc-h12");
  expect(fieldLocale()).toBe("en-GB-u-hc-h12");
  setDateLocale("fr-FR");
  expect(fieldLocale()).toBe("en-GB");
});
