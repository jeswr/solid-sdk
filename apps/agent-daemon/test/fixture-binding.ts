// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
import type { SendBinding } from "@jeswr/agent-executor";
import { canonicalJson, digestBytes } from "@jeswr/agent-model";

/** A footer-only send binding whose wire is the canonical renderable and whose preview is the wire. */
export function fixtureBinding(id: string): SendBinding {
  return {
    id,
    carriage: { id: "fixture", structured: "footer-url-only", footer: "none", maxBytes: 65536 },
    send: {
      render: async (renderable) => {
        const bytes = canonicalJson(renderable);
        return { bytes, mediaType: "application/json", digest: digestBytes(bytes) };
      },
      preview: async (wire) => wire.bytes,
      validate: async () => ({ ok: true }),
      transmit: async () => {
        throw new Error("The fixture binding never transmits");
      },
    },
  };
}

/** Bindings for the ids the daemon fixtures project to. */
export function fixtureBindings(...ids: string[]): Record<string, SendBinding> {
  return Object.fromEntries(ids.map((id) => [id, fixtureBinding(id)]));
}
