// AUTHORED-BY Claude Opus 5.5

// Staging sets this literal to false; the web target retains on-demand routes.
export const dynamicParams = true;
export function generateStaticParams() {
  return process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? [{ ref: "__", msgRef: "__" }] : [];
}

/** The room and its thread pane render in the layout of Chat, which reads both refs. */
export default function ThreadPage() {
  return null;
}
