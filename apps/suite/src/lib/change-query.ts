// AUTHORED-BY GPT-6.3 Astra
/**
 * Change a view on the current page. Next keeps useSearchParams in sync with
 * the History API. A router navigation would fetch the page all over again.
 * Leave another page (or a filter set that has since changed) to the router.
 */
export function changeQuery(
  href: string,
  how: "push" | "replace",
  previous?: URLSearchParams,
): boolean {
  const { location, history } = window;
  const next = new URL(href, location.href);
  if (
    next.origin !== location.origin ||
    next.pathname !== location.pathname ||
    (previous && previous.toString() !== new URLSearchParams(location.search).toString())
  )
    return false;
  if (next.href !== location.href) {
    if (how === "push") history.pushState(null, "", href);
    else history.replaceState(null, "", href);
  }
  return true;
}
