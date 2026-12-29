// AUTHORED-BY Claude Opus 5.6
/**
 * Whether the answer to a container's create-only PUT (`If-None-Match: *`) says it already exists.
 * RFC 9110 asks for 412. Community Solid Server refuses every PUT to an existing container with 409
 * before it looks at the precondition, so an app that knows only 412 works on its first visit and
 * fails on every later one. A 409 can also name another conflict: callers must go on to read or
 * verify the container, never assume it.
 */
export function containerExists(response: Pick<Response, "status">): boolean {
  return response.status === 412 || response.status === 409;
}
