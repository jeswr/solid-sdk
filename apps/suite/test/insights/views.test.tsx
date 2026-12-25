// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import type { Series } from "@jeswr/suite-insights";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";
import type { Source } from "../../src/apps/insights/lib/sources";
import type { InsightsSnapshot } from "../../src/apps/insights/state/store";
import { formatDays } from "../../src/lib/dates";
import type { PodSession } from "../../src/lib/session/pod-session";

vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({
    children,
    actions,
    sidebar,
  }: {
    children: ReactNode;
    actions: ReactNode;
    sidebar: ReactNode;
  }) => (
    <main>
      {sidebar}
      {actions}
      {children}
    </main>
  ),
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  PodSessionGate: ({ children }: { children: (session: PodSession) => ReactNode }) =>
    children(session),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/route-params", () => ({ useRoutePathname: () => "/insights" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => asked }));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => connection }));
vi.mock("../../src/apps/insights/state/insights-context", () => ({
  InsightsProvider: ({ children }: { children: ReactNode }) => children,
  useInsights: () => current,
}));
vi.mock("@jeswr/suite-insights", async (original) => {
  const actual = await original<typeof import("@jeswr/suite-insights")>();
  return {
    ...actual,
    insights: vi.fn(actual.insights),
    laggedCorrelation: vi.fn(actual.laggedCorrelation),
    dailySeries: vi.fn(actual.dailySeries),
  };
});

import { dailySeries, insights, laggedCorrelation, shiftDay } from "@jeswr/suite-insights";
import { InsightsApp } from "../../src/apps/insights/components/insights-app";
import { Explore, Overview, Sources, Trends } from "../../src/apps/insights/components/views";

const now = new Date("2026-11-11T12:00:00Z");
const session = {
  mode: "demo",
  webId: "https://insights.test/#me",
  storageUrl: "https://insights.test/",
  displayName: "Fictional",
} as PodSession;
const series: Series[] = [
  { id: "health.steps", label: "Steps", unit: "steps", aggregation: "sum" as const, points: [] },
  { id: "health.sleep", label: "Sleep", unit: "min", aggregation: "sum" as const, points: [] },
].map((s, index) => ({
  ...s,
  points: Array.from({ length: 35 }, (_, i) => ({
    at: shiftDay("2026-10-07", i),
    value: index ? 360 + ((i * 11) % 35) * 2 : 4000 + ((i * 11) % 35) * 100,
  })),
}));
const fixture: Source[] = [
  { id: "health", label: "Health", status: "found", days: 35, series, droppedPoints: 1 },
];
let connection = "online";
let asked = new URLSearchParams();
let current: InsightsSnapshot & {
  session: PodSession;
  timeZone: string;
  refresh: () => void;
  store: { setYear: (wanted: boolean) => void };
  setOn: (id: string, on: boolean) => void;
};
beforeEach(() => {
  // The list of a select scrolls to its choice, which jsdom has no layout for.
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  current = {
    status: "ready",
    sources: fixture,
    refreshing: false,
    now,
    session,
    timeZone: "UTC",
    refresh: vi.fn(),
    store: { setYear: vi.fn() },
    setOn: vi.fn(),
  };
  connection = "online";
  asked = new URLSearchParams();
  vi.clearAllMocks();
});
afterEach(cleanup);
const cases = [
  ["Overview", Overview],
  ["Compare", Explore],
  ["Trends", Trends],
  ["Sources", Sources],
] as const;
describe.each(cases)("%s view", (name, View) => {
  const page = () => (
    <InsightsApp>
      <View />
    </InsightsApp>
  );
  it("renders loaded fixture data with accessible shared charts or source details", () => {
    // Unasked, Compare opens on the night after a day's walking.
    if (name === "Compare") asked = new URLSearchParams("x=health.steps&y=health.sleep");
    render(page());
    expect(screen.getByRole("heading", { name })).toBeTruthy();
    if (name === "Sources") {
      expect(screen.getByText("Steps and Sleep")).toBeTruthy();
      expect(screen.getByText("35 days, 1 unreadable record left out")).toBeTruthy();
    } else if (name === "Trends") {
      expect(screen.getByRole("figure", { name: "Steps by weekday" })).toBeTruthy();
      expect(screen.getByRole("figure", { name: "Sleep, 7-day average" })).toBeTruthy();
    } else {
      expect(screen.getByText("You sleep longer on days you walk more")).toBeTruthy();
      expect(screen.getByText("Over 5,700 steps")).toBeTruthy();
    }
  });
  it("renders an empty state", () => {
    current.sources = [{ id: "health", label: "Health", status: "empty", days: 0, series: [] }];
    render(page());
    expect(
      screen.getByText(name === "Sources" ? /Nothing recorded yet/ : "Nothing to go on yet"),
    ).toBeTruthy();
  });
  it("renders source failures with a retry", () => {
    current.status = "error";
    render(page());
    expect(screen.getByText(/We couldn't read any of your apps/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(current.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole("heading", { name })).toBeNull();
  });
  it("announces loading", () => {
    current.status = "loading";
    render(page());
    expect(screen.getByLabelText("Reading your records")).toBeTruthy();
    // The page's own name from the start, so the heading doesn't change once the records are in.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Overview");
  });
  it("keeps loaded data available offline", () => {
    connection = "offline";
    render(page());
    expect(screen.getByText(/You're offline/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByRole("heading", { name })).toBeTruthy();
  });
});
it("does not recompute findings, exploration or trends when refreshing changes", () => {
  for (const [View, calculate] of [
    [Overview, insights],
    [Explore, laggedCorrelation],
    [Trends, dailySeries],
  ] as const) {
    const { rerender, unmount } = render(
      <InsightsApp>
        <View />
      </InsightsApp>,
    );
    const calls = vi.mocked(calculate).mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    current = { ...current, refreshing: !current.refreshing };
    rerender(
      <InsightsApp>
        <View />
      </InsightsApp>,
    );
    expect(vi.mocked(calculate).mock.calls).toHaveLength(calls);
    current = {
      ...current,
      sources: fixture.map((source) => ({
        ...source,
        series: source.series.map((s) => ({ ...s })),
      })),
    };
    rerender(
      <InsightsApp>
        <View />
      </InsightsApp>,
    );
    expect(vi.mocked(calculate).mock.calls.length).toBeGreaterThan(calls);
    unmount();
  }
});
it("shows every day behind a comparison, with the statistics to hand", () => {
  asked = new URLSearchParams({ x: "health.sleep", y: "health.steps", lag: "0" });
  render(
    <InsightsApp>
      <Explore />
    </InsightsApp>,
  );
  const figure = screen.getByRole("figure", { name: "Sleep and Steps" });
  const first = figure.querySelector('[tabindex="0"]');
  fireEvent.keyDown(first as Element, { key: "ArrowRight" });
  expect(document.activeElement?.getAttribute("aria-label")).toContain("2026");
  fireEvent.click(within(figure).getByRole("button", { name: "Show table for Sleep and Steps" }));
  expect(within(figure).getByRole("table")).toBeTruthy();
  expect(screen.getAllByText("1.00")).toHaveLength(2);
  expect(screen.getByText(/doesn't mean one causes the other/)).toBeTruthy();
});
it("ignores a link that asks for something Insights doesn't have", () => {
  asked = new URLSearchParams({ x: "gone", y: "gone", lag: "400" });
  render(
    <InsightsApp>
      <Explore />
    </InsightsApp>,
  );
  expect(screen.getByRole("figure", { name: "Steps and Sleep" })).toBeTruthy();
});
it("says so plainly when two things have no link, or too few days", () => {
  const flat = series.map((s, index) => ({
    ...s,
    points: s.points.map((p, i) => ({ ...p, value: index ? (i % 2) + 1 : i })),
  }));
  current.sources = [{ ...(fixture[0] as Source), series: flat }];
  const { unmount } = render(
    <InsightsApp>
      <Explore />
    </InsightsApp>,
  );
  expect(screen.getByRole("heading", { name: "No clear link." })).toBeTruthy();
  unmount();
  current.sources = [
    {
      ...(fixture[0] as Source),
      series: series.map((s) => ({ ...s, points: s.points.slice(-5) })),
    },
  ];
  render(
    <InsightsApp>
      <Explore />
    </InsightsApp>,
  );
  expect(screen.getByRole("heading", { name: /Only 4 days have both/ })).toBeTruthy();
});
it("changes the period of every trend", () => {
  render(
    <InsightsApp>
      <Trends />
    </InsightsApp>,
  );
  expect(screen.getAllByText(/from 35 days/)).toHaveLength(2);
  fireEvent.click(screen.getByRole("radio", { name: "30 days" }));
  expect(screen.getAllByText(/from 30 days/)).toHaveLength(2);
});
it("names an app it couldn't read and still shows the rest", () => {
  current.sources = [
    ...fixture,
    {
      id: "money",
      label: "Money",
      status: "error",
      days: 0,
      series: [],
      message: "Couldn't read this.",
    },
  ];
  render(
    <InsightsApp>
      <Sources />
    </InsightsApp>,
  );
  expect(screen.getByText(/Money couldn't be read, so it isn't included/)).toBeTruthy();
  expect(screen.getByText("Couldn't read this.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Health" })).toBeTruthy();
});

const empty = (id: string, label: string): Source => ({
  id,
  label,
  status: "empty",
  days: 0,
  series: [],
});
const others = [empty("money", "Money"), empty("journal", "Journal")];
const show = (view: ReactNode) => render(<InsightsApp>{view}</InsightsApp>);
const linkTo = (name: string | RegExp) =>
  screen.getByRole("link", { name }).getAttribute("href") as string;

describe("finding the way", () => {
  it("offers each app that has nothing yet, with a link that starts it", () => {
    current.sources = [empty("health", "Health"), ...others];
    show(<Overview />);
    const starters = within(screen.getByRole("list", { name: "Apps to start with" }));
    expect(starters.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/health/import",
      "/money/import",
      "/journal",
    ]);
  });
  it("says to come back tomorrow when the first records are from today", () => {
    current.sources = [
      {
        ...(fixture[0] as Source),
        series: series.map((s) => ({ ...s, points: [{ at: "2026-11-11", value: 5000 }] })),
      },
      ...others,
    ];
    show(<Overview />);
    expect(screen.getByText("Come back tomorrow")).toBeTruthy();
    expect(screen.getByText(/today's records in Health/)).toBeTruthy();
  });
  it("says so when every source is off", () => {
    current.sources = [{ ...empty("health", "Health"), status: "off" }];
    show(<Trends />);
    expect(screen.getByText("Every source is off")).toBeTruthy();
    expect(linkTo("See sources")).toBe("/insights/sources");
  });
  it("asks for a second kind of record where there is only one", () => {
    current.sources = [{ ...(fixture[0] as Source), series: series.slice(0, 1) }, ...others];
    const { unmount } = show(<Overview />);
    expect(screen.getByText(/so far there is only steps/)).toBeTruthy();
    expect(screen.getAllByRole("list", { name: "Apps to start with" })).toHaveLength(1);
    unmount();
    const compare = show(<Explore />);
    expect(screen.getByText(/so far there is only steps/)).toBeTruthy();
    expect(screen.queryByText("Nothing to go on yet")).toBeNull();
    compare.unmount();
    current.sources = [
      { ...(fixture[0] as Source), series: series.slice(0, 1) },
      { ...empty("money", "Money"), status: "off" },
    ];
    show(<Explore />);
    expect(linkTo("Turn on another source")).toBe("/insights/sources");
  });
  it("suggests a second app when only one is in use", () => {
    current.sources = [...fixture, ...others];
    const { unmount } = show(<Overview />);
    const more = within(screen.getByRole("region", { name: "Add another app" }));
    expect(more.getByText(/only Health/)).toBeTruthy();
    expect(more.getAllByRole("link")).toHaveLength(2);
    unmount();
    current.sources = [...fixture, { ...(fixture[0] as Source), id: "music", label: "Music" }];
    show(<Overview />);
    expect(screen.queryByRole("region", { name: "Add another app" })).toBeNull();
  });
});
describe("the week", () => {
  it("names the days it covers and says when it was read", () => {
    show(<Overview />);
    const week = within(screen.getByRole("region", { name: "Last seven days" }));
    expect(week.getByText(/4.*10.*Nov|Nov.*4.*10/)).toBeTruthy();
    expect(
      week.getByRole("img", { name: /^Sleep, last 30 days recorded: First \d h/ }),
    ).toBeTruthy();
    expect(screen.getByText(/^Read at /)).toBeTruthy();
  });
  it("tells a quiet month from one too short to judge", () => {
    const long = (days: number) =>
      series.map((s) => ({
        ...s,
        points: Array.from({ length: days }, (_, i) => ({
          at: shiftDay("2026-11-11", i - days),
          value: 100 + (i % 2),
        })),
      }));
    current.sources = [{ ...(fixture[0] as Source), series: long(20) }];
    const { unmount } = show(<Overview />);
    expect(screen.getByText(/It takes about six weeks/)).toBeTruthy();
    unmount();
    current.sources = [{ ...(fixture[0] as Source), series: long(60) }];
    show(<Overview />);
    expect(screen.getByText(/Nothing in the last 30 days goes beyond/)).toBeTruthy();
  });
});
describe("an average over every day", () => {
  const spent = (amounts: readonly number[]) => {
    current.sources = [
      {
        id: "money",
        label: "Money",
        status: "found",
        days: 12,
        series: [
          {
            id: "money.spending.GBP",
            label: "Spending (GBP)",
            unit: "GBP",
            aggregation: "sum",
            points: amounts.map((value, i) => ({
              at: shiftDay("2026-11-11", i - amounts.length),
              value,
            })),
          },
        ],
      },
    ];
    const { unmount } = show(<Trends />);
    const text = screen.getByText(/^On average/).textContent;
    unmount();
    return text;
  };
  // It said "from 12 days", which would make it £75 a day.
  it("says how many days it is over, and on how many there was anything", () => {
    const days = Array.from({ length: 90 }, (_, i) => (i % 8 === 0 ? 75 : 0));
    expect(spent(days)).toBe("On average £10 a day over 90 days, with spending on 12");
  });
  it("needs no second number when there was something every day", () => {
    expect(spent(Array.from({ length: 30 }, () => 20))).toBe("On average £20 a day over 30 days");
  });
  it("still says when that is too few to draw", () => {
    expect(spent([20, ...Array.from({ length: 19 }, () => 0)])).toBe(
      "On average £1 a day over 20 days, with spending on 1. Too few to draw yet",
    );
    expect(spent([20])).toBe("On average £20 a day over 1 day. Too few to draw yet");
  });
});
describe("a day behind the numbers", () => {
  it("reads a day off a trend and leads to it in its app", () => {
    current.sources = [
      {
        id: "money",
        label: "Money",
        status: "found",
        days: 35,
        series: [
          {
            ...(series[0] as Series),
            id: "money.spending.GBP",
            label: "Spending (GBP)",
            unit: "GBP",
          },
        ],
      },
    ];
    show(<Trends />);
    const spending = within(screen.getByRole("region", { name: "Spending (GBP)" }));
    expect(spending.getByText("Choose a day on the chart to read it.")).toBeTruthy();
    const last = [
      ...spending
        .getByRole("figure", { name: "Spending (GBP), 7-day average" })
        .querySelectorAll<SVGGElement>(".sc-point"),
    ].at(-1) as SVGGElement;
    expect(last.getAttribute("aria-label")).toMatch(
      /^7-day average, .*10.*2026: £\d,\d{3}, £6,400 that day$/,
    );
    fireEvent.focus(last);
    expect(spending.getByText(/Spending \(GBP\): £6,400\./)).toBeTruthy();
    expect(linkTo(/^See .*10.* in Money$/)).toBe(
      "/money/transactions?period=custom&from=2026-11-10&to=2026-11-10",
    );
  });
  it("draws sleep in hours and says where its scale starts", () => {
    show(<Trends />);
    const sleep = screen.getByRole("region", { name: "Sleep" });
    const axis = [
      ...sleep.querySelectorAll('figure[aria-label="Sleep, 7-day average"] .sc-axis g text'),
    ].map((text) => text.textContent);
    expect(axis.some((text) => /^[67](\.\d)? h$/.test(text ?? ""))).toBe(true);
    // Seven bars of the same height would say nothing.
    expect(sleep.querySelector('figure[aria-label="Sleep by weekday"]')).toBeNull();
    expect(within(sleep).getByText(/^About the same every day of the week: from 6 h/)).toBeTruthy();
    expect(within(sleep).getByText(/The scale starts at [\d.]+ h, not at zero/)).toBeTruthy();
    expect(linkTo("Open sleep in Health")).toBe("/health/m/sleep");
  });
  it("tells a chosen dot in words, both days of it, until something else is compared", () => {
    show(<Explore />);
    const dot = document.querySelector(".sc-point") as SVGGElement;
    expect(dot.getAttribute("aria-label")).toMatch(/Steps: 4,000 steps, Sleep: \d h \d+ min$/);
    fireEvent.focus(dot);
    const told = () => document.querySelector(".ins-day")?.textContent;
    expect(told()).toMatch(/7.*Steps: 4,000 steps\. Sleep on .*8.*: \d h \d+ min\./);
    expect(linkTo("Open steps in Health")).toBe("/health/m/steps");
    expect(screen.queryByText(/r = /)).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "When" }));
    fireEvent.click(screen.getByRole("option", { name: "On the same day" }));
    expect(told()).toContain("Choose a day on the chart");
  });
});
describe("coming back to what was asked", () => {
  const pick = (label: string, option: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: label }));
    fireEvent.click(screen.getByRole("option", { name: option }));
  };
  afterEach(() => window.history.replaceState(null, "", "/"));
  it("keeps the comparison in the address, and swaps the sides when one is chosen twice", () => {
    asked = new URLSearchParams({ x: "health.steps", y: "health.sleep", lag: "0" });
    show(<Explore />);
    pick("Compare", "Sleep");
    expect(location.search).toBe("?x=health.sleep&y=health.steps&lag=0");
    expect(screen.getByRole("figure", { name: "Sleep and Steps" })).toBeTruthy();
    pick("With", "Sleep");
    expect(location.search).toBe("?x=health.steps&y=health.sleep&lag=0");
    pick("When", "The next day");
    expect(location.search).toContain("lag=1");
  });
  it("keeps the period in the address and opens with it", () => {
    asked = new URLSearchParams({ period: "30" });
    show(<Trends />);
    expect((screen.getByRole("radio", { name: "30 days" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "5 months" }));
    expect(location.search).toBe("?period=150");
  });
  it("opens a whole year only when chosen, with its dates, then returns to the ordinary period", () => {
    const older: Series = {
      ...(series[0] as Series),
      points: Array.from({ length: 365 }, (_, i) => ({
        at: shiftDay("2025-11-11", i),
        value: 7000,
      })),
    };
    current.year = [{ ...(fixture[0] as Source), days: 365, series: [older] }];
    show(<Trends />);
    expect(current.store.setYear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "1 year" }));
    expect(location.search).toBe("?period=365");
    expect(current.store.setYear).toHaveBeenLastCalledWith(true);
    expect(screen.getByText(/^Last 365 days/).textContent).toBe(
      `Last 365 days, ${formatDays("2025-11-11", "2026-11-10")}.`,
    );
    expect(screen.getByText(/from 365 days/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "30 days" }));
    expect(current.store.setYear).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText(/from 365 days/)).toBeNull();
  });
  it("lets someone ask for older data even when there are no recent points", () => {
    current.sources = [{ ...(fixture[0] as Source), status: "empty", days: 0, series: [] }];
    show(<Trends />);
    fireEvent.click(screen.getByRole("radio", { name: "1 year" }));
    expect(current.store.setYear).toHaveBeenCalledWith(true);
  });
  it("keeps a short offline read clearly labelled when a link asks for a year", () => {
    connection = "offline";
    asked = new URLSearchParams("period=365");
    show(<Trends />);
    expect(screen.getByText(/A year isn.t saved here/)).toBeTruthy();
    expect(screen.queryByRole("figure", { name: "Steps by weekday" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "3 months" }));
    expect(screen.getByRole("figure", { name: "Steps by weekday" })).toBeTruthy();
  });
});
describe("coming back to a day chosen on a chart", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });
  const settle = () => vi.advanceTimersByTime(500);
  const dots = (name: string) => [
    ...screen.getByRole("figure", { name }).querySelectorAll<SVGGElement>(".sc-point"),
  ];
  const told = (name: string) =>
    screen.getByRole("region", { name }).querySelector(".ins-day")?.textContent;
  /** Leaves for another app and comes Back to the address as it was left. */
  const leaveAndReturn = (view: ReactNode) => {
    cleanup();
    asked = new URLSearchParams(location.search);
    show(view);
  };
  it("keeps the day of each trend beside the period", () => {
    show(<Trends />);
    fireEvent.focus(dots("Steps, 7-day average").at(-1) as SVGGElement);
    fireEvent.focus(dots("Sleep, 7-day average").at(-2) as SVGGElement);
    settle();
    expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({
      period: "90",
      "health.steps": "2026-11-10",
      "health.sleep": "2026-11-09",
    });
    fireEvent.click(screen.getByRole("radio", { name: "30 days" }));
    const [steps, sleep] = [told("Steps"), told("Sleep")];
    expect(steps).toMatch(/Steps: [\d,]+ steps/);
    leaveAndReturn(<Trends />);
    expect((screen.getByRole("radio", { name: "30 days" }) as HTMLInputElement).checked).toBe(true);
    expect([told("Steps"), told("Sleep")]).toEqual([steps, sleep]);
  });
  it("keeps the day chosen in a comparison, until something else is compared", () => {
    show(<Explore />);
    fireEvent.focus(dots("Steps and Sleep")[3] as SVGGElement);
    settle();
    expect(location.search).toBe("?x=health.steps&y=health.sleep&lag=1&day=2026-10-10");
    const before = document.querySelector(".ins-day")?.textContent;
    expect(before).toContain("Steps: ");
    leaveAndReturn(<Explore />);
    expect(document.querySelector(".ins-day")?.textContent).toBe(before);
    fireEvent.click(screen.getByRole("combobox", { name: "When" }));
    fireEvent.click(screen.getByRole("option", { name: "On the same day" }));
    expect(location.search).toBe("?x=health.steps&y=health.sleep&lag=0");
  });
  it("ignores a day in the address that the chart doesn't have", () => {
    asked = new URLSearchParams({ "health.steps": "2020-01-01", day: "soon" });
    show(<Trends />);
    expect(told("Steps")).toContain("Choose a day on the chart");
    cleanup();
    show(<Explore />);
    expect(document.querySelector(".ins-day")?.textContent).toContain("Choose a day on the chart");
  });
  it("writes the day before a link pressed straight after it is followed", () => {
    show(<Trends />);
    fireEvent.focus(dots("Steps, 7-day average").at(-1) as SVGGElement);
    expect(location.search).toBe("");
    fireEvent.click(document.body);
    expect(location.search).toContain("health.steps=2026-11-10");
  });
  // A held arrow key passes dozens of days a second. Safari throws after 100 changes in 30 s.
  it("writes the address once for a run of days, and never after leaving the page", () => {
    show(<Trends />);
    const replace = vi.spyOn(window.history, "replaceState");
    for (const dot of dots("Steps, 7-day average").slice(0, 20)) fireEvent.focus(dot);
    settle();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0]?.[0]).toBeNull();
    replace.mockClear();
    fireEvent.focus(dots("Steps, 7-day average").at(-1) as SVGGElement);
    cleanup();
    settle();
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
  });
});
describe("sources and refreshing", () => {
  it("explains the longer read and lets a person hide a measure seen only in the year", () => {
    current.sources = [empty("health", "Health")];
    current.year = [
      {
        id: "health",
        label: "Health",
        status: "found",
        days: 1,
        series: [
          {
            id: "health.weight",
            label: "Weight",
            unit: "kg",
            aggregation: "last",
            points: [{ at: "2026-02-01", value: 75 }],
          },
        ],
      },
    ];
    show(<Sources />);
    expect(screen.getByText(/A year was read for Trends/)).toBeTruthy();
    fireEvent.click(screen.getByText("Choose Health measures"));
    fireEvent.click(screen.getByRole("switch", { name: "Show Weight" }));
    expect(current.setOn).toHaveBeenCalledWith("health.weight", false);
  });
  it("can hide one measure, restore it later, and tells the person if the choice could not be kept", () => {
    const shown = series[0];
    if (!shown) throw new Error("missing steps");
    current.temporaryChoices = true;
    show(<Sources />);
    fireEvent.click(screen.getByText("Choose Health measures"));
    fireEvent.click(screen.getByRole("switch", { name: "Show Steps" }));
    expect(current.setOn).toHaveBeenCalledWith("health.steps", false);
    expect(screen.getByText(/only while Insights is open/)).toBeTruthy();
    cleanup();
    current.sources = [
      {
        id: "health",
        label: "Health",
        days: 0,
        status: "found",
        series: [{ ...shown, points: [], suppressed: "hidden" }],
      },
    ];
    show(<Overview />);
    expect(screen.getByText(/No measures showing/)).toBeTruthy();
    expect(screen.queryByText(/Come back tomorrow/)).toBeNull();
    cleanup();
    show(<Sources />);
    expect(screen.getByText("All measures hidden")).toBeTruthy();
    fireEvent.click(screen.getByText("Choose Health measures"));
    fireEvent.click(screen.getByRole("switch", { name: "Show Steps" }));
    expect(current.setOn).toHaveBeenLastCalledWith("health.steps", true);
    cleanup();
    current.sources = [
      {
        id: "health",
        label: "Health",
        days: 0,
        status: "found",
        series: [{ ...shown, points: [], suppressed: "unread" }],
      },
    ];
    show(<Sources />);
    expect(screen.getByText(/Refresh when you're online to show Steps/)).toBeTruthy();
  });
  it("turns an app off and on", () => {
    show(<Sources />);
    fireEvent.click(screen.getByRole("switch", { name: "Read Health" }));
    expect(current.setOn).toHaveBeenCalledWith("health", false);
    cleanup();
    current.sources = [{ ...empty("health", "Health"), status: "off" }];
    show(<Sources />);
    expect(screen.getByText(/Insights doesn't read it/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Read Health" }));
    expect(current.setOn).toHaveBeenLastCalledWith("health", true);
  });
  it("says that an app turned on again is being read, or waits for a connection", () => {
    current.sources = [{ ...empty("health", "Health"), status: "unread" }];
    const { unmount } = show(<Sources />);
    expect(screen.getByText(/Not read yet/)).toBeTruthy();
    unmount();
    current.refreshing = true;
    show(<Sources />);
    expect(screen.getByText("Reading…")).toBeTruthy();
    expect(screen.getByText("Reading your apps again…")).toBeTruthy();
  });
  it("offers a start for an app with nothing in it", () => {
    current.sources = others;
    show(<Sources />);
    expect(linkTo("Import a statement")).toBe("/money/import");
  });
  it("keeps the numbers when a refresh fails, and says so", () => {
    current = { ...current, stale: true };
    show(<Overview />);
    expect(screen.getByRole("alert").textContent).toMatch(/Couldn't refresh.*read at/);
    expect(screen.getByRole("region", { name: "Last seven days" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(current.refresh).toHaveBeenCalledOnce();
  });
  it("gives a single explanation when an offline device has no saved data", () => {
    connection = "offline";
    current.status = "error";
    show(<Overview />);
    expect(screen.getByText(/can read your apps once you're connected/)).toBeTruthy();
    expect(
      screen.queryByText(/couldn't read any of your apps|can't reach your storage/i),
    ).toBeNull();
    expect(screen.getByRole("heading", { name: "Overview" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(current.refresh).not.toHaveBeenCalled();
  });
  it("explains an access problem when every read was refused", () => {
    current.status = "error";
    current.sources = [{ ...empty("health", "Health"), status: "error", denied: true }];
    show(<Overview />);
    expect(screen.getByRole("alert").textContent).toContain("Check that this account has access");
    expect(screen.queryByText(/check your connection/i)).toBeNull();
  });
  it("doesn't claim anything is loaded when it opens offline", () => {
    connection = "offline";
    current.status = "loading";
    show(<Overview />);
    expect(screen.getByText(/can read your apps once you're connected/)).toBeTruthy();
  });
});

describe("earlier weeks", () => {
  it("opens the oldest partial week without starting a longer read", () => {
    const steps = series[0] as Series;
    current.sources = [
      {
        ...(fixture[0] as Source),
        series: [{ ...steps, points: [{ at: "2026-06-15", value: 1234 }, ...steps.points] }],
      },
    ];
    asked = new URLSearchParams("week=21");
    show(<Overview />);
    expect(linkTo("Steps")).toContain("?period=150&health.steps=2026-06-15&");
  });
  it("opens a tile on the same seven days, including a week beyond three months and missing days", () => {
    const steps = series[0];
    if (!steps) throw new Error("missing steps");
    current.sources = [
      {
        id: "health",
        label: "Health",
        days: 36,
        status: "found",
        series: [{ ...steps, points: [{ at: "2026-07-29", value: 4510 }, ...steps.points] }],
      },
    ];
    asked = new URLSearchParams("week=21");
    show(<Overview />);
    const link = linkTo("Steps");
    expect(link).toMatch(/^\/insights\/trends\?period=150.*#health-steps$/);
    cleanup();
    asked = new URL(link as string, "https://test.invalid/").searchParams;
    expect(asked.get("health.steps")).toBe("2026-07-29");
    show(<Trends />);
    const range = screen.getByRole("region", { name: "Week from Overview" });
    expect(range.textContent).toContain("4,510 steps");
    expect(within(range).getAllByText("No record")).toHaveLength(6);
    cleanup();
    asked = new URLSearchParams("health.steps.week=2026-02-30");
    show(<Trends />);
    expect(screen.queryByRole("region", { name: "Week from Overview" })).toBeNull();
  });
  it.each([
    ["1", "30"],
    ["4", "90"],
  ])("uses the shortest period that fits week %s and marks its last reading", (week, period) => {
    asked = new URLSearchParams({ week });
    show(<Overview />);
    const link = linkTo("Steps");
    expect(link).toContain(`?period=${period}&`);
    cleanup();
    asked = new URL(link as string, "https://test.invalid/").searchParams;
    show(<Trends />);
    const selected = screen.getByRole("region", { name: "Week from Overview" });
    expect(selected.querySelectorAll("time")).toHaveLength(7);
    expect(selected.querySelector("time[aria-current=date]")?.getAttribute("datetime")).toBe(
      asked.get("health.steps"),
    );
    expect(document.querySelectorAll(".sc-chosen")).toHaveLength(1);
  });
  it("counts only whole recorded days against the current Health goals and preserves an exact target", () => {
    const [steps, sleep] = series;
    if (!steps || !sleep) throw new Error("missing fixture");
    const measured = (values: number[]) =>
      values.map((value, i) => ({ at: shiftDay("2026-11-11", -i), value }));
    current.sources = [
      {
        id: "health",
        label: "Health",
        days: 6,
        status: "found",
        series: [
          {
            ...steps,
            goal: 8001,
            points: measured([100, 8001, 8000, 8100, 4000, 0, 9900, 20, 9450]),
          },
          { ...sleep, goal: 450, points: measured([600, 450, 449, 458]) },
        ],
      },
    ];
    show(<Overview />);
    expect(screen.getByText("Current goal of 8,001 steps")).toBeTruthy();
    expect(screen.getByText("Met on 3 of 7 recorded days")).toBeTruthy();
    expect(screen.getByText("Current goal of 7 h 30 min")).toBeTruthy();
    expect(screen.getByText("Met on 2 of 3 recorded nights")).toBeTruthy();
    cleanup();
    asked = new URLSearchParams("week=1");
    show(<Overview />);
    expect(screen.getByText("Met on 1 of 1 recorded day")).toBeTruthy();
    expect(screen.queryByText(/recorded nights/)).toBeNull();
    cleanup();
    asked = new URLSearchParams("period=30");
    show(<Trends />);
    expect(screen.getByText("Met on 4 of 8 recorded days")).toBeTruthy();
  });
  it("names the days behind a short total and gives one mood without a change", () => {
    const old = shiftDay("2026-11-11", -9);
    const moods = {
      id: "journal.mood",
      label: "Mood",
      unit: "",
      aggregation: "mean" as const,
      points: [
        ...Array.from({ length: 7 }, (_, i) => ({ at: shiftDay(old, i - 12), value: 3 })),
        { at: old, value: 4 },
      ],
    };
    const listens = {
      id: "music.listens",
      label: "Music listens",
      unit: "",
      aggregation: "sum" as const,
      points: [
        { at: old, value: 1 },
        { at: shiftDay(old, 1), value: 0 },
      ],
    };
    current.sources = [{ ...(fixture[0] as Source), series: [moods, listens] }];
    asked = new URLSearchParams("week=1");
    render(<Overview />);
    const week = screen.getByRole("region", { name: "Seven earlier days" });
    const mood = within(week).getByRole("link", { name: "Mood" }).closest("li");
    const music = within(week).getByRole("link", { name: "Music listens" }).closest("li");
    expect(mood?.textContent).toMatch(/4 out of 5.*from 1 day/i);
    expect(mood?.textContent).not.toContain("Up ");
    expect(music?.textContent).toMatch(/1 play.*from 2 days/i);
  });
  it("explains the sample size of weekday bars and puts a labelled line above them", () => {
    render(<Trends />);
    const chart = screen.getByRole("figure", { name: "Steps by weekday" });
    expect(chart.textContent).toContain("Each bar averages 5 days.");
    const ticks = [...chart.querySelectorAll(".sc-axis g text")].map((el) =>
      Number(el.textContent?.replaceAll(",", "")),
    );
    const bars = [...chart.querySelectorAll(".sc-bar")].map((el) => Number(el.getAttribute("y")));
    const lines = [...chart.querySelectorAll(".sc-grid")].map((el) =>
      Number(el.getAttribute("y1")),
    );
    expect(Math.min(...bars)).toBeGreaterThanOrEqual(Math.min(...lines));
    expect(Math.max(...ticks)).toBeGreaterThanOrEqual(6000);
  });
  const earlier = () => screen.getByRole("button", { name: "Earlier" });
  const later = () => screen.getByRole("button", { name: "Later" });
  const at = (week?: string) => {
    cleanup();
    asked = new URLSearchParams(week === undefined ? {} : { week });
    render(<Overview />);
  };
  afterEach(() => window.history.replaceState(null, "", "/"));
  it("goes back a week at a time as far as there are records, and says which days", () => {
    at();
    expect(later().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(earlier());
    expect(location.search).toBe("?week=1");
    at("1");
    const week = screen.getByRole("region", { name: "Seven earlier days" });
    expect(within(week).getByRole("heading", { name: "The 7 days before" })).toBeTruthy();
    expect(within(week).getByText(/(28 Oct|Oct 28).*(3 Nov|Nov 3)/)).toBeTruthy();
    fireEvent.click(later());
    expect(location.search).toBe("");
    // The records start on 7 October.
    at("99");
    expect(screen.getByText(/Oct.*13/)).toBeTruthy();
    expect(earlier().getAttribute("aria-disabled")).toBe("true");
    expect(screen.getAllByText("No week before to compare with")).toHaveLength(2);
    fireEvent.click(earlier());
    expect(location.search).toBe("?week=4");
    fireEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
    expect(document.activeElement).toBe(earlier());
    expect(location.search).toBe("");
  });
  // Pressing Earlier at the first week kept that week waiting, and a later click brought it back.
  it("does not return to a week that was asked for where it already was", () => {
    window.history.replaceState(null, "", "/?week=4");
    at("4");
    fireEvent.click(earlier());
    window.history.replaceState(null, "", "/");
    fireEvent.click(document.body);
    expect(location.search).toBe("");
  });
  it("takes an address that asks for no real week as this one", () => {
    for (const odd of ["-3", "soon", "0.4", "NaN"]) {
      at(odd);
      expect(screen.getByRole("region", { name: "Last seven days" })).toBeTruthy();
    }
  });
});
describe("everything that goes with one thing", () => {
  const mood = (values: (i: number) => number, count = 35): Series => ({
    id: "journal.mood",
    label: "Mood",
    unit: "",
    aggregation: "mean",
    points: Array.from({ length: count }, (_, i) => ({
      at: shiftDay("2026-10-07", 35 - count + i),
      value: values(35 - count + i),
    })),
  });
  const rate = { ...(series[1] as Series), id: "health.heartRate", label: "Heart rate" };
  const withSeries = (...more: Series[]) => {
    current = {
      ...current,
      sources: [{ id: "a", label: "A", status: "found", days: 35, series: [...series, ...more] }],
    };
  };
  afterEach(() => window.history.replaceState(null, "", "/"));
  it("lists each link, a press away, and names what has none or too few days", () => {
    withSeries(
      rate,
      mood((i) => 3 + ((i * 17) % 5) - ((i * 5) % 3), 10),
      {
        ...mood((i) => ((i * 13) % 7) + ((i * i) % 5)),
        id: "music.listens",
        label: "Music listens",
      },
    );
    asked = new URLSearchParams({ x: "health.steps" });
    render(<Explore />);
    const around = screen.getByRole("region", { name: "What goes with steps" });
    const [shown, other] = within(around).getAllByRole("button") as [HTMLElement, HTMLElement];
    expect(shown.getAttribute("aria-current")).toBe("true");
    expect(other.textContent).toMatch(/A strong link\. 35 days$/);
    expect(within(around).getByText(/^No clear link with music listens/)).toBeTruthy();
    expect(within(around).getByText("Too few days yet to compare with mood.")).toBeTruthy();
    fireEvent.click(other);
    expect(other.getAttribute("aria-current")).toBe("true");
    expect(shown.getAttribute("aria-current")).toBeNull();
    expect(location.search).toMatch(/^\?x=health\.steps&y=health\.(sleep|heartRate)&lag=0$/);
  });
  it("opens with the strongest partner, at the days apart where it is strongest", () => {
    // Mood follows the steps of the day before.
    const steps = series[0] as Series;
    withSeries(mood((i) => (steps.points[i - 1]?.value ?? 5000) / 1000));
    current.sources[0]?.series.splice(1, 1);
    asked = new URLSearchParams({ x: "journal.mood" });
    render(<Explore />);
    expect(screen.getByRole("combobox", { name: "With" }).textContent).toBe("Steps");
    expect(screen.getByRole("combobox", { name: "When" }).textContent).toBe("The day before");
  });
  it("needs no list for the one link that is already shown", () => {
    asked = new URLSearchParams({ x: "health.steps" });
    render(<Explore />);
    expect(screen.queryByRole("region", { name: /^What goes with/ })).toBeNull();
  });
  it("leads from each trend to what goes with it, and jumps between many", () => {
    withSeries(
      rate,
      mood((i) => i % 5),
    );
    render(<Trends />);
    expect(
      screen.getByRole("link", { name: "What goes with heart rate" }).getAttribute("href"),
    ).toBe("/insights/explore?x=health.heartRate");
    const jump = screen.getByRole("navigation", { name: "Jump to" });
    expect(within(jump).getByRole("link", { name: "Mood" }).getAttribute("href")).toBe(
      "#journal-mood",
    );
  });
});
it("lights the dot of the day in the address", () => {
  asked = new URLSearchParams({ "health.steps": "2026-10-20" });
  render(<Trends />);
  const lit = document.querySelectorAll(".sc-chosen");
  expect(lit).toHaveLength(1);
  expect(lit[0]?.getAttribute("aria-label")).toMatch(/Oct 20|20 Oct/);
});

it("shows the bars for a weekday that Overview says stands out, however close the others are", () => {
  // Sundays are a little longer every week, by less than one would see at a glance.
  const points = Array.from({ length: 140 }, (_, i) => {
    const at = shiftDay("2026-11-11", i - 140);
    return { at, value: 420 + (i % 3) + (new Date(`${at}T00:00Z`).getUTCDay() === 0 ? 15 : 0) };
  });
  current = {
    ...current,
    sources: [{ ...(fixture[0] as Source), series: [{ ...(series[1] as Series), points }] }],
  };
  const { unmount } = render(<Overview />);
  expect(screen.getByText(/You sleep longest on Sundays/)).toBeTruthy();
  unmount();
  render(<Trends />);
  expect(screen.getByRole("figure", { name: "Sleep by weekday" })).toBeTruthy();
});
