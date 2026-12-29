// AUTHORED-BY Claude Opus 5.6
"use client";
import { usePodSessionState } from "@/lib/session/pod-session";
import { Cover } from "../playback/cover";
import { useMusic } from "../state/music-context";

/** Decoration beside a name that is always written out. */
export function Artwork({
  name,
  image,
  identity = name,
  className = "",
}: {
  name: string;
  image?: string | undefined;
  identity?: string;
  className?: string;
}) {
  const { snapshot } = useMusic();
  const state = usePodSessionState();
  return (
    <span className={`mus-artwork ${className}`} aria-hidden="true">
      <Cover
        identity={identity}
        image={image}
        session={state.status === "ready" ? state.session : undefined}
        preferences={snapshot?.preferences.value}
      />
    </span>
  );
}

/** A playlist shows the covers of what is in it: four, or one until there are four. */
export function PlaylistArtwork({
  id,
  covers,
}: {
  id: string;
  covers: readonly { id: string; image?: string | undefined }[];
}) {
  const shown = covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1);
  if (shown.length < 4)
    return <Artwork name="" identity={shown[0]?.id ?? id} image={shown[0]?.image} />;
  return (
    <span className="mus-artwork-mosaic" aria-hidden="true">
      {shown.map((cover) => (
        <Artwork key={cover.id} name="" identity={cover.id} image={cover.image} />
      ))}
    </span>
  );
}
