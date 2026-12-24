// AUTHORED-BY Claude Opus 5.6
/**
 * `@jeswr/solid-scheduling/events`: the Suite's calendar and event documents, their validation,
 * and recurrence expansion. Shared by the calendar app and the assistant server so that both
 * read, write and expand the same events the same way. Performs no network or storage access.
 */
export * from "./rdf.js";
export * from "./recurrence.js";
export * from "./types.js";
export * from "./validation.js";
