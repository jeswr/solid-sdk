// AUTHORED-BY Claude Fable 5.2
import { hostPersistPart } from "./helpers/host-persist-parts.js";

// One of four parts of the engine host persistence tests; see helpers/host-persist-suite.ts.
// The file name selects the part.
await hostPersistPart(import.meta.url);
