// AUTHORED-BY Claude Opus 5.6
"use client";
/** Share for a document, as its own app offers it: with the comments and pictures it owns. */
import { toast } from "@jeswr/suite-ui";
import { useEffect } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { ShareDocument } from "../../docs/components/share-document";
import { ShareDeck } from "../../slides/components/share-deck";
import { SlidesProvider, useSlides } from "../../slides/state/slides-context";

interface ShareManagedProps {
  app: "docs" | "slides";
  url: string;
  title: string;
  session: PodSession;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

function OpenDeck({ url, onClose }: Pick<ShareManagedProps, "url" | "onClose">) {
  const { decks } = useSlides();
  const found = decks.find((entry) => entry.url === url);
  useEffect(() => {
    if (found) return;
    toast.error("Couldn't open this presentation to share it. Try again.");
    onClose();
  }, [found, onClose]);
  return found ? <ShareDeck url={url} deck={found.deck} onClose={onClose} /> : null;
}

function Failed({ onClose }: Pick<ShareManagedProps, "onClose">) {
  useEffect(() => {
    toast.error("Couldn't open this presentation to share it. Try again.");
    onClose();
  }, [onClose]);
  return null;
}

export default function ShareManaged({ app, session, ...props }: ShareManagedProps) {
  if (app === "docs") return <ShareDocument session={session} {...props} />;
  return (
    <SlidesProvider session={session}>
      {(opening) =>
        opening?.error ? (
          <Failed onClose={props.onClose} />
        ) : opening ? null : (
          <OpenDeck url={props.url} onClose={props.onClose} />
        )
      }
    </SlidesProvider>
  );
}
