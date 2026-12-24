// AUTHORED-BY Claude Opus 5.6
import type { Injector } from "@univerjs/core";
import { SetDocInputStyleCommand } from "@univerjs/preset-sheets-core";

interface InputStyles {
  getDefaultStyle(): object;
  setStyleCache(style: object): void;
}

/**
 * The engine's cell editor gives text its default colour as if somebody had chosen it, so every
 * typed cell was saved as near-black text. Leave it out: a cell without a colour is drawn in the
 * default one, and a colour chosen for a cell or for some of its words comes from elsewhere.
 */
export function typeWithoutColour(injector: Pick<Injector, "get">): void {
  const patch = (styles: InputStyles) => {
    const original = styles.getDefaultStyle.bind(styles);
    styles.getDefaultStyle = () => ({ ...original(), cl: undefined });
    return styles;
  };
  // The engine does not export the service that adds it; this command, which it does, asks for it.
  const get = (token: Parameters<Injector["get"]>[0]) => patch(injector.get(token) as InputStyles);
  SetDocInputStyleCommand.handler({ get } as never, { style: {} });
}
