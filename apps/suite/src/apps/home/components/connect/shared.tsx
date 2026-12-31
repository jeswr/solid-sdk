// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { Badge } from "@jeswr/suite-ui";
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import {
  Activity,
  AppWindow,
  Bike,
  Bookmark,
  BookOpen,
  BotMessageSquare,
  Calendar,
  Car,
  Clapperboard,
  Code,
  Contact,
  Folder,
  Gamepad2,
  HeartPulse,
  Image,
  Landmark,
  type LucideIcon,
  Mail,
  MessageCircle,
  Music,
  NotebookText,
  Package,
  PlugZap,
  Route,
  Tv,
  Users,
  Wind,
} from "lucide-react";
import type { CSSProperties } from "react";
import type { ConnectorEntry } from "../../lib/connect/catalogue";

export function DemoDataBadge() {
  return (
    <Badge
      role="note"
      aria-label={DEMO_CONNECTOR.label}
      variant="secondary"
      className="bg-warning text-warning-foreground"
    >
      {DEMO_CONNECTOR.label}
    </Badge>
  );
}

/** A picture of the kind of data and a chart colour of the design system, never the service's own logo. */
const MARKS: Readonly<Record<string, readonly [LucideIcon, number]>> = {
  spotify: [Music, 2],
  github: [Code, 4],
  strava: [Bike, 3],
  reddit: [Users, 5],
  discord: [MessageCircle, 4],
  twitch: [Tv, 4],
  notion: [NotebookText, 3],
  dropbox: [Folder, 1],
  whoop: [HeartPulse, 5],
  "google-calendar": [Calendar, 1],
  "google-contacts": [Contact, 1],
  "google-drive": [Folder, 2],
  "google-photos": [Image, 3],
  gmail: [Mail, 5],
  youtube: [Tv, 5],
  "google-health": [HeartPulse, 2],
  garmin: [Activity, 1],
  instagram: [Image, 5],
  facebook: [Users, 1],
  tiktok: [Clapperboard, 5],
  linkedin: [Users, 1],
  "x-twitter": [MessageCircle, 1],
  slack: [MessageCircle, 4],
  pinterest: [Image, 5],
  vesync: [Wind, 1],
  "activity-files": [Route, 2],
  netflix: [Clapperboard, 5],
  "amazon-orders": [Package, 3],
  uber: [Car, 1],
  "apple-health": [HeartPulse, 5],
  whatsapp: [MessageCircle, 2],
  goodreads: [BookOpen, 3],
  steam: [Gamepad2, 1],
  chatgpt: [BotMessageSquare, 2],
  "bank-statements": [Landmark, 2],
  "google-takeout": [AppWindow, 1],
  letterboxd: [Clapperboard, 2],
  pocket: [Bookmark, 5],
  storygraph: [BookOpen, 1],
  telegram: [MessageCircle, 1],
};
export function ConnectorLogo({ entry }: { entry: Pick<ConnectorEntry, "id"> }) {
  const [Icon, colour] = MARKS[entry.id] ?? [PlugZap, 1];
  return (
    <span
      className="hm-connect-logo"
      style={{ "--connect-colour": `var(--chart-${colour})` } as CSSProperties}
      aria-hidden="true"
    >
      <Icon size={22} strokeWidth={2} />
    </span>
  );
}
