// AUTHORED-BY Claude Fable 5.2
import { oklchToHex, tokens } from "@jeswr/suite-ui/tokens";

/**
 * The page ships one `theme-color` meta per system colour scheme, so the browser and OS chrome
 * follow the system. With an explicit in-app theme the chrome must follow that instead: point
 * every meta at the chosen theme's background. "system" (or an unknown value) puts each meta
 * back on its own scheme. Hex, because older browsers drop an oklch() theme-color.
 */
export function applyThemeColor(root: ParentNode, theme: string | undefined): void {
  const background = tokens.find((token) => token.name === "--background");
  if (!background) return;
  for (const meta of root.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme =
      theme === "light" || theme === "dark"
        ? theme
        : meta.media.includes("dark")
          ? "dark"
          : "light";
    const color = oklchToHex(background[scheme]);
    if (meta.content !== color) meta.content = color;
  }
}
