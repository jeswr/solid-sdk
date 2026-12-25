// AUTHORED-BY Claude Opus 5.6
"use client";
import { directionLinks, type PlaceData } from "@jeswr/solid-places";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowUpRight, Copy, Navigation, Share, Share2 } from "lucide-react";
import { shareText } from "../lib/share";

/** Plain links to other sites. Nothing is asked of them before one is pressed. */
export function Directions({ data }: { data: PlaceData }) {
  const links = directionLinks(data.latitude, data.longitude);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">
          <Navigation size={16} aria-hidden="true" />
          Directions
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="pl-menu">
        <DropdownMenuLabel className="pl-menu-note">
          Opens a new tab. The site gets this position and nothing else from your places.
        </DropdownMenuLabel>
        {(
          [
            ["OpenStreetMap", links.openStreetMap],
            ["Google Maps", links.google],
            ["Apple Maps", links.apple],
          ] as const
        ).map(([name, href]) => (
          <DropdownMenuItem key={name} asChild>
            <a href={href} target="_blank" rel="noopener noreferrer">
              <span className="pl-one-line">{name}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
/** Hands over words about a place, never access to it. */
export function SharePlace({ data }: { data: PlaceData }) {
  const text = shareText(data);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied the name, address and map link");
    } catch {
      toast.error(
        "Your browser didn’t allow copying. Open the place in OpenStreetMap and copy its address there.",
      );
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: data.name, text });
    } catch (error) {
      // Closing the sheet is a choice, not a failure.
      if ((error as { name?: string }).name !== "AbortError") await copy();
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="Share place" size="icon-sm" variant="outline">
          <Share2 size={16} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="pl-menu">
        <DropdownMenuLabel className="pl-menu-note">
          Shares only the name, address and a map link. Your notes and visits stay private.
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => void copy()}>
          <Copy size={16} aria-hidden="true" />
          Copy link and address
        </DropdownMenuItem>
        {typeof navigator.share === "function" && (
          <DropdownMenuItem onSelect={() => void share()}>
            <Share size={16} aria-hidden="true" />
            Share with another app
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
