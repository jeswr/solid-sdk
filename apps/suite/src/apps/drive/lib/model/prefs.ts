// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
import { z } from "zod";

/** Folder colours, named after the suite's `--project-*` design tokens (04-drive §1.1). */
export const FOLDER_COLOURS = [
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;
export type FolderColour = (typeof FOLDER_COLOURS)[number];

/** Passed to the later usePreferences('drive', schema) adapter; no persistence here. */
export const drivePreferencesSchema = z.object({
  starred: z.array(z.url({ protocol: /^https?$/ })).default([]),
  openedShared: z
    .array(
      z.object({
        url: z.url({ protocol: /^https?$/ }),
        name: z.string().optional(),
        type: z.enum(["file", "folder"]).optional(),
        contentType: z.string().optional(),
        size: z.number().int().nonnegative().optional(),
        modified: z.iso.datetime({ offset: true }).optional(),
        /** Arrived as an unverified inbox announcement: previewed, never routed natively. */
        announced: z.boolean().optional(),
        openedAt: z.iso.datetime({ offset: true }),
      }),
    )
    .default([]),
  view: z.enum(["list", "grid"]).default("list"),
  sort: z
    .object({
      key: z.enum(["name", "modified", "size"]),
      dir: z.enum(["asc", "desc"]),
    })
    .default({ key: "name", dir: "asc" }),
  columns: z.record(z.string(), z.number().positive()).default({}),
  /** Folder address to colour token. */
  colours: z.record(z.url({ protocol: /^https?$/ }), z.enum(FOLDER_COLOURS)).default({}),
});

export type DrivePreferences = z.infer<typeof drivePreferencesSchema>;
