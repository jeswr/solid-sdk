// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { Badge } from "@jeswr/suite-ui";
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
import { type ConnectorEntry, DEMO_CONNECTOR } from "../../lib/connect/catalogue";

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

/** A picture of the kind of data and a colour (an OKLCH hue), never the service's own logo. */
const MARKS: Readonly<Record<string, readonly [LucideIcon, number]>> = {
  spotify: [Music, 150],
  github: [Code, 280],
  strava: [Bike, 45],
  reddit: [Users, 35],
  discord: [MessageCircle, 275],
  twitch: [Tv, 300],
  notion: [NotebookText, 80],
  dropbox: [Folder, 255],
  whoop: [HeartPulse, 15],
  "google-calendar": [Calendar, 255],
  "google-contacts": [Contact, 255],
  "google-drive": [Folder, 145],
  "google-photos": [Image, 90],
  gmail: [Mail, 25],
  youtube: [Tv, 25],
  "google-health": [HeartPulse, 145],
  garmin: [Activity, 240],
  instagram: [Image, 350],
  facebook: [Users, 260],
  tiktok: [Clapperboard, 340],
  linkedin: [Users, 245],
  "x-twitter": [MessageCircle, 250],
  slack: [MessageCircle, 320],
  pinterest: [Image, 20],
  vesync: [Wind, 200],
  "activity-files": [Route, 165],
  netflix: [Clapperboard, 25],
  "amazon-orders": [Package, 65],
  uber: [Car, 240],
  "apple-health": [HeartPulse, 0],
  whatsapp: [MessageCircle, 155],
  goodreads: [BookOpen, 70],
  steam: [Gamepad2, 235],
  chatgpt: [BotMessageSquare, 170],
  "bank-statements": [Landmark, 130],
  "google-takeout": [AppWindow, 255],
  letterboxd: [Clapperboard, 145],
  pocket: [Bookmark, 10],
  storygraph: [BookOpen, 200],
  telegram: [MessageCircle, 230],
};
export function ConnectorLogo({ entry }: { entry: Pick<ConnectorEntry, "id"> }) {
  const [Icon, hue] = MARKS[entry.id] ?? [PlugZap, 250];
  return (
    <span
      className="hm-connect-logo"
      style={{ "--connect-hue": hue } as CSSProperties}
      aria-hidden="true"
    >
      <Icon size={22} strokeWidth={2} />
    </span>
  );
}
