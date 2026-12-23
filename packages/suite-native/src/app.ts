// AUTHORED-BY Claude Opus 5.6

/** The parts of `@capacitor/app` the suite uses; registered by name, so it needs no package. */
export interface AppPlugin {
  /** Android only: raised for the back button or gesture instead of the WebView's own history. */
  addListener(
    event: "backButton",
    handler: (event: { canGoBack: boolean }) => void,
  ): Promise<{ remove(): Promise<void> }>;
  /** Android only: leaves the app the way Home does, so it reopens where it was. */
  minimizeApp(): Promise<void>;
}

/** The colour of the clock, battery and navigation icons in the system bars. */
export type SystemBarsStyle = "DARK" | "LIGHT";

/** Capacitor's built-in `SystemBars` plugin. */
export interface SystemBarsPlugin {
  /** `DARK` draws light icons for a dark page, and `LIGHT` dark icons for a light one. */
  setStyle(options: { style: SystemBarsStyle }): Promise<void>;
}
