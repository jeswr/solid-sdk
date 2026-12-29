// AUTHORED-BY Codex GPT-6.1-Sol
export { adherenceByPeriod, logDose } from "./adherence";
export { generateDueDoses, MAX_DOSES } from "./schedule";
export type {
  AdherencePeriod,
  DoseEntry,
  DoseLog,
  DoseWindow,
  DueDose,
  MedicationSchedule,
} from "./types";
export { MedicationError, type MedicationErrorCode, validateSchedule } from "./validation";
