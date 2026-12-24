// AUTHORED-BY Claude Opus 5.6
import type { Mood } from "@jeswr/solid-journal";
import { Angry, Frown, Laugh, type LucideIcon, Meh, Smile } from "lucide-react";

const ICONS: Record<Mood, LucideIcon> = {
  awful: Angry,
  bad: Frown,
  okay: Meh,
  good: Smile,
  great: Laugh,
};
export const moodName = (mood: Mood) => mood.charAt(0).toUpperCase() + mood.slice(1);
export function MoodIcon({ mood, size = 18 }: { mood: Mood; size?: number }) {
  const Icon = ICONS[mood];
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;
}
