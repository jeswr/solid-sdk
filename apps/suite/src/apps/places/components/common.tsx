// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  CATEGORIES,
  entities,
  type JourneyData,
  localDay,
  type PlaceData,
  type PlacesSnapshot,
  type RecordValue,
} from "@jeswr/solid-places";
import {
  Button,
  Calendar,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import {
  Bike,
  Briefcase,
  BusFront,
  CalendarDays,
  Car,
  Footprints,
  HeartPulse,
  House,
  Landmark,
  type LucideIcon,
  Luggage,
  MapPin,
  Plane,
  Route,
  Ship,
  ShoppingBag,
  TrainFront,
  Trees,
  Utensils,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useWeekStart } from "@/shell/settings/preferences";
import { capital, dayDate, dayTitle, fullDate } from "../lib/format";
import type { PlaceMarker } from "./place-map";

const CATEGORY_ICONS: Record<PlaceData["category"], LucideIcon> = {
  home: House,
  work: Briefcase,
  food: Utensils,
  shop: ShoppingBag,
  travel: Luggage,
  outdoors: Trees,
  culture: Landmark,
  health: HeartPulse,
  other: MapPin,
};
const MODE_ICONS: Record<JourneyData["activityType"], LucideIcon> = {
  walking: Footprints,
  running: Footprints,
  cycling: Bike,
  driving: Car,
  train: TrainFront,
  bus: BusFront,
  flight: Plane,
  ferry: Ship,
  other: Route,
};
export function CategoryIcon({
  category,
  size = 18,
}: {
  category: PlaceData["category"];
  size?: number;
}) {
  const Icon = CATEGORY_ICONS[category];
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;
}
export function ModeIcon({
  mode,
  size = 18,
}: {
  mode: JourneyData["activityType"];
  size?: number;
}) {
  const Icon = MODE_ICONS[mode];
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;
}
export const placeMarker = (place: RecordValue<PlaceData>): PlaceMarker => ({
  id: place.url,
  name: place.data.name,
  latitude: place.data.latitude,
  longitude: place.data.longitude,
  icon: <CategoryIcon category={place.data.category} size={16} />,
});
/** Places by the address that visits link to. */
export const useSubjects = ({ places }: PlacesSnapshot) =>
  useMemo(
    () => new Map(places.map((place) => [entities.Place.subject(place.url), place])),
    [places],
  );

export function CategorySelect<Value extends string>({
  value,
  change,
  label,
  id,
  any,
  disabled = false,
}: {
  value: Value;
  change: (value: Value) => void;
  label?: string;
  id?: string;
  /** Adds a first choice that stands for every category. */
  any?: string;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={(next) => change(next as Value)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {any && <SelectItem value="all">{any}</SelectItem>}
        {CATEGORIES.map((category) => (
          <SelectItem value={category} key={category}>
            {capital(category)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
/** A day as words, with a month calendar behind it. Marked days have history. */
export function DayPicker({
  day,
  change,
  label,
  marked,
  disabled = false,
}: {
  day: string;
  change: (day: string) => void;
  label: string;
  marked?: readonly string[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const days = useMemo(() => new Set(marked), [marked]);
  const first = useWeekStart();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          aria-label={`${label}: ${dayTitle(day)}`}
        >
          <CalendarDays size={16} aria-hidden="true" />
          {dayTitle(day)}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start" aria-label={label}>
        <Calendar
          className="pl-calendar"
          mode="single"
          weekStartsOn={first ?? 1}
          autoFocus
          selected={dayDate(day)}
          defaultMonth={dayDate(day)}
          disabled={{ after: new Date() }}
          modifiers={{ marked: (at) => days.has(localDay(at)) }}
          modifiersClassNames={{ marked: "pl-day-marked" }}
          labels={{
            labelDayButton: (at, { marked: has, selected }) =>
              `${fullDate(at)}${has ? ", has history" : ""}${selected ? ", selected" : ""}`,
          }}
          onSelect={(at) => {
            if (at) change(localDay(at));
            setOpen(false);
          }}
        />
        {marked && (
          <p className="pl-calendar-key">
            <span aria-hidden="true" /> Days with history
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
