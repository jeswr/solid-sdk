// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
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
let current: InsightsSnapshot & { session: PodSession; timeZone: string; refresh: () => void };
beforeEach(() => {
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
    expect(screen.queryByRole("heading", { name })).toBeNull();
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
