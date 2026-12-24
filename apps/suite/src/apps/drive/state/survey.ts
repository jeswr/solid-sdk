// AUTHORED-BY Claude Opus 5.6
"use client";
/** What one walk of My Drive found, shared by the sidebar's usage and the first page's tiles. */
import { createContext, useContext } from "react";
import type { TreeSurvey } from "../lib/operations/operations";

export interface DriveSurveyState {
  /** Undefined until a walk has finished. */
  readonly survey: TreeSurvey | undefined;
  /** The last walk could not finish. */
  readonly failed: boolean;
}

export const DriveSurvey = createContext<DriveSurveyState>({ survey: undefined, failed: false });

export const useDriveSurvey = (): DriveSurveyState => useContext(DriveSurvey);
