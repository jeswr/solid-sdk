// AUTHORED-BY Claude Opus 5.6
import { encodeRef } from "@/lib/refs";

/** The page that opens someone's calendar, for them to send and for the suite to link to. */
export const sharedCalendarHref = (url: string) => `/calendar/shared?calendar=${encodeRef(url)}`;
