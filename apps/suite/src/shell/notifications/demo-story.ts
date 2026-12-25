// AUTHORED-BY Claude Opus 5.6
/**
 * The demo account's notifications. Each one is about something that is really in the demo pod
 * (`lib/demo-pod`) and opens that thing, with the same names and times as the app that holds it.
 */

import { sharedItemPage } from "@/lib/app-item";
import { formatDay, formatTime } from "@/lib/dates";
import { DEMO_ROOT } from "@/lib/demo-pod/constants";
import { LINKS, PEOPLE, type Person } from "@/lib/demo-pod/story/facts";
import { encodeRef } from "@/lib/refs";
import { sharedItemHref } from "@/lib/shared/items";
import type { SuiteNotification } from "../lib/notifications-model";
import { REQUESTS_HREF } from "../share/requests-on";

const HOUR = 3_600_000;
/** The friends' pod. Not imported from the seed's constants: the native build has none of them. */
const FRIENDS = "https://friends.demo.pod/";
const CALL_CAROL = `${DEMO_ROOT}tasks/projects/inbox/call-carol.ttl#it`;
const REQUEST = `${DEMO_ROOT}inbox/maracoach-activity.ttl`;

const actor = ({ name, webId }: Person) => ({ actor: { name, webId } });
const taskHref = (iri: string) => `/tasks/inbox?task=${encodeRef(iri)}`;

/** The request is announced only where Permissions can show and answer it. */
export function storyNotifications(now = new Date(), accessRequests = false): SuiteNotification[] {
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
  const shared = (
    id: string,
    sender: Person,
    what: string,
    path: string,
    name: string,
    hours: number,
  ): SuiteNotification => {
    const url = `${FRIENDS}${path}`;
    return {
      id,
      kind: "shared",
      target: { id: url, title: name },
      title: `${sender.name} shared ${what} with you`,
      body: name,
      // As for a real notice (pod-source.ts).
      href:
        sharedItemPage(url, DEMO_ROOT) ??
        sharedItemHref(
          { url, name, app: "drive", kind: "file", source: "inbox", announced: true },
          DEMO_ROOT,
        ),
      createdAt: ago(hours),
      read: false,
      ...actor(sender),
    };
  };
  const all: SuiteNotification[] = [
    {
      id: "demo-task",
      kind: "task",
      target: { id: CALL_CAROL, title: "Call Carol about Sunday lunch" },
      title: "Call Carol about Sunday lunch",
      body: `Due ${formatDay(now)} at ${formatTime(new Date(now).setHours(18, 0, 0, 0))}`,
      href: taskHref(CALL_CAROL),
      createdAt: ago(0.5),
      read: false,
    },
    shared("demo-share", PEOPLE.bob, "a document", "docs/launch.ttl", "Launch plan", 1),
    {
      id: "demo-request",
      kind: "access-request",
      title: "MaraCoach requested access",
      body: "Wants to see your activity to build your training plan",
      href: `${REQUESTS_HREF}?request=${encodeURIComponent(REQUEST)}`,
      createdAt: ago(2),
      read: false,
      actor: { name: "MaraCoach", webId: "https://maracoach.example/profile/card#me" },
    },
    {
      id: "demo-comment",
      category: "direct-mention",
      kind: "comment",
      target: { id: LINKS.labelsTask.iri, title: LINKS.labelsTask.label },
      title: `${PEOPLE.bob.name} commented on ${LINKS.labelsTask.label}`,
      body: "Done on my side. Have a look on a real phone?",
      href: taskHref(LINKS.labelsTask.iri),
      createdAt: ago(0.4 * 24),
      read: false,
      ...actor(PEOPLE.bob),
    },
    {
      ...shared(
        "demo-budget",
        PEOPLE.maya,
        "a spreadsheet",
        "sheets/trip-budget/",
        "Trip budget",
        2,
      ),
      read: true,
    },
    {
      id: "demo-poster",
      kind: "comment",
      target: { id: LINKS.posterTask.iri, title: LINKS.posterTask.label },
      title: `${PEOPLE.dana.name} commented on ${LINKS.posterTask.label}`,
      body: "The library will put two in the window if we bring them by the weekend.",
      href: taskHref(LINKS.posterTask.iri),
      createdAt: ago(24),
      read: true,
      ...actor(PEOPLE.dana),
    },
  ];
  return accessRequests ? all : all.filter(({ kind }) => kind !== "access-request");
}
