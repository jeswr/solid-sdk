// AUTHORED-BY Claude Opus 5.6
import { buildReservation, type ReservationInput } from "../src/index.js";

export {
  bookingFromEvent,
  bookingFromText,
  bookingsFromMarkup,
  bookingsFromText,
  type MarkupNode,
} from "../src/index.js";
/** Whether an imported booking can be stored as it is. */
export function prepareReservationInput(input: ReservationInput | undefined): boolean {
  return !!input && buildReservation("https://pod.example/new", input).size > 0;
}
