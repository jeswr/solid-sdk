// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button } from "@jeswr/suite-ui";
import Image from "next/image";
import { useState } from "react";

/** A cover can name any host (a scanned booking may have set it): loading it would tell that
 * host when the trip was viewed, so it waits for a click (C-9). */
export function TripCover({ url }: { url: string }) {
  const [shown, setShown] = useState(false);
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return null;
  }
  return shown ? (
    <Image
      src={url}
      alt=""
      fill
      unoptimized
      sizes="(max-width: 600px) 100vw, 500px"
      referrerPolicy="no-referrer"
    />
  ) : (
    <Button variant="outline" size="sm" onClick={() => setShown(true)}>
      Load cover image from {host}
    </Button>
  );
}
