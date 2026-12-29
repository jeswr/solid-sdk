// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, ErrorState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  BrainCircuit,
  ClipboardList,
  Droplet,
  Footprints,
  HeartPulse,
  LayoutDashboard,
  LockKeyhole,
  Moon,
  Pill,
  Plus,
  Route,
  Ruler,
  Scale,
  Syringe,
  Thermometer,
  Wind,
} from "lucide-react";
import Link from "next/link";
import { createContext, type ReactNode, useContext, useState } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { useAppSearchItems } from "@/shell/search/search-context";
import { CATALOGUE, type MetricId } from "../lib/data/metrics";
import { measureSuggestions } from "../lib/measure-pages";
import type { Measurement } from "../lib/model";
import { pageHeading } from "../lib/page-heading";
import { WaitingToSend } from "../state/device-log";
import { HealthProvider, useHealth } from "../state/health-context";
import { FolderRepair } from "./folder-repair";
import { MeasurementSheet } from "./measurement-sheet";

/** Opens the measurement form: empty for a metric, or filled in with a saved reading. */
type OpenMeasurement = (metric?: MetricId, editing?: readonly Measurement[]) => void;
const MeasurementContext = createContext<OpenMeasurement>(() => {});
export function useMeasurement() {
  return useContext(MeasurementContext);
}
type NavLink = readonly [href: string, label: string, icon: typeof Pill];
const ICONS: Record<MetricId, typeof Pill> = {
  steps: Footprints,
  heartRate: HeartPulse,
  sleep: Moon,
  weight: Scale,
  "blood-pressure": Activity,
  glucose: Droplet,
  temperature: Thermometer,
  oxygen: Wind,
  height: Ruler,
};
const GROUPS: { label: string; links: readonly NavLink[] }[] = [
  {
    label: "Body",
    links: [
      ...CATALOGUE.map(
        (metric): NavLink => [`/health/m/${metric.id}`, metric.label, ICONS[metric.id]],
      ),
      ["/health/workouts", "Workouts", Route],
    ],
  },
  {
    label: "Records",
    links: [
      ["/health/medications", "Medicines", Pill],
      ["/health/conditions", "Conditions", ClipboardList],
      ["/health/immunisations", "Immunisations", Syringe],
    ],
  },
];
const MORE: readonly NavLink[] = [
  ["/health/knowledge", "Assistant knowledge", BrainCircuit],
  ["/health/import", "Import", ArrowDownToLine],
  ["/health/export", "Export", ArrowUpFromLine],
];
function Links({ links, pathname }: { links: readonly NavLink[]; pathname: string }) {
  return (
    <ul>
      {links.map(([href, label, Icon]) => {
        // A single workout, or the diary's patterns, belongs to the page it was opened from.
        const within =
          (href === "/health/workouts" && pathname.startsWith("/health/w/")) ||
          (href === "/health/diary" && pathname.startsWith("/health/diary/"));
        return (
          <li key={href}>
            <Link
              href={href}
              aria-current={pathname === href ? "page" : within ? "true" : undefined}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
function Sidebar({ privateOnly }: { privateOnly: boolean }) {
  const pathname = useRoutePathname();
  const inMore = MORE.some(([href]) => href === pathname);
  return (
    <div className="hlt-sidebar">
      <nav aria-label="Health">
        <Links
          pathname={pathname}
          links={[
            ["/health", "Summary", LayoutDashboard],
            ["/health/diary", "Diary", BookOpen],
          ]}
        />
        {GROUPS.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <p className="hlt-nav-label" aria-hidden="true">
              {group.label}
            </p>
            <Links links={group.links} pathname={pathname} />
          </section>
        ))}
        <details className="hlt-nav-more" open={inMore || undefined}>
          <summary>More</summary>
          <Links links={MORE} pathname={pathname} />
        </details>
      </nav>
      {privateOnly && (
        <p className="hlt-sidebar-foot">
          <LockKeyhole size={14} aria-hidden="true" />
          Only you can see this
        </p>
      )}
    </div>
  );
}
/** Health's place in the suite's shell, there from the first moment. */
function Frame({
  onAdd,
  privateOnly = false,
  children,
}: {
  onAdd?: (() => void) | undefined;
  privateOnly?: boolean;
  children: ReactNode;
}) {
  // Pages with an Add or Log button of their own keep that as their one main action.
  const ownAction =
    /^\/health\/(?:knowledge|diary|medications|conditions|immunisations|workouts|import|export|w\/|m\/)/.test(
      useRoutePathname() ?? "",
    );
  return (
    <AppFrame
      app="health"
      flush
      sidebar={<Sidebar privateOnly={privateOnly} />}
      search={{
        placeholder: "Search in Health",
        action: "/health/search",
        scopeLabel: "in Health",
        suggest: true,
      }}
      actions={
        !ownAction && (
          <Button
            size="sm"
            className="hlt-main-action"
            aria-label="Add measurement"
            onClick={onAdd}
            disabled={!onAdd}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Add measurement</span>
          </Button>
        )
      }
    >
      {children}
    </AppFrame>
  );
}
/** The page that was asked for, under its own name, until there is something to put on it. */
function Opening({ label }: { label: string }) {
  const pathname = useRoutePathname();
  return (
    <div className="hlt-page">
      <header className="hlt-page-header">
        <h1>{pageHeading(pathname ?? "")}</h1>
      </header>
      <LoadingSkeleton preset="grid" label={label} />
    </div>
  );
}
function Chrome({ children }: { children: ReactNode }) {
  const { boot, retryBoot, saving, session, store, device, clock } = useHealth();
  // The storage has readings, and no document that is a measure's page.
  useAppSearchItems(session.webId, "health", measureSuggestions(session.webId), true);
  const pathname = useRoutePathname();
  const knowledge = pathname === "/health/knowledge";
  const [measurement, setMeasurement] = useState<{
    metric: MetricId;
    chosen: boolean;
    editing?: readonly Measurement[] | undefined;
  } | null>(null);
  return (
    <MeasurementContext
      value={(metric, editing) =>
        setMeasurement({ metric: metric ?? "weight", chosen: metric !== undefined, editing })
      }
    >
      <Frame
        privateOnly={boot.status === "ready" && device.checkedEmpty}
        onAdd={
          boot.status === "ready"
            ? () => setMeasurement({ metric: "weight", chosen: true })
            : undefined
        }
      >
        {!knowledge && boot.status === "ready" && <WaitingToSend device={device} clock={clock} />}
        {knowledge ? (
          children
        ) : boot.status === "loading" ? (
          <Opening label="Preparing private Health storage" />
        ) : boot.status === "error" ? (
          <div className="hlt-page">
            <h1>Health storage needs attention</h1>
            <ErrorState error="unreachable" actions={{ retry: retryBoot }}>
              <p>
                We couldn't confirm that your Health storage is private. Nothing else will be saved
                until that is certain. Your storage may only be busy, so try again first. If it
                stays like this, check your storage permissions.
              </p>
              <FolderRepair store={store} onSealed={retryBoot} />
            </ErrorState>
          </div>
        ) : (
          children
        )}
        <div className="hlt-save-status" role="status">
          {saving ? "Saving to your pod…" : ""}
        </div>
        <MeasurementSheet
          metric={measurement?.metric ?? null}
          chosen={measurement?.chosen}
          editing={measurement?.editing}
          onClose={() => setMeasurement(null)}
        />
      </Frame>
    </MeasurementContext>
  );
}
function SessionGate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  const pathname = useRoutePathname();
  const knowledge = pathname === "/health/knowledge";
  if (state.status === "loading")
    return (
      <Frame>
        <Opening label="Loading Health" />
      </Frame>
    );
  // Native builds start signed out until native sign-in lands.
  if (state.status === "signed-out")
    return (
      <div className="hlt-page">
        <h1>Health</h1>
        <p role="status">Sign in to open your Health</p>
      </div>
    );
  if (state.status === "error")
    return (
      <div className="hlt-page">
        <h1>Can't open Health</h1>
        <ErrorState error="unreachable" actions={{ retry: () => location.reload() }}>
          <p>This browser couldn't open the demo pod's storage.</p>
        </ErrorState>
      </div>
    );
  return (
    <HealthProvider session={state.session} enabled={!knowledge} summary={pathname === "/health"}>
      <Chrome>{children}</Chrome>
    </HealthProvider>
  );
}
export function HealthApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate>{children}</SessionGate>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
