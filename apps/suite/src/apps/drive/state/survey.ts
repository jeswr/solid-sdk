// AUTHORED-BY Claude Opus 5.6
"use client";
/** What one walk of My Drive found, shared by the sidebar's usage and the first page's tiles. */
import { createContext, useContext } from "react";
import type { TreeSurvey } from "../lib/operations/operations";

export const DriveSurvey = createContext<TreeSurvey | undefined>(undefined);

/** Undefined while the walk is still going, or when it failed. */
export const useDriveSurvey = (): TreeSurvey | undefined => useContext(DriveSurvey);
