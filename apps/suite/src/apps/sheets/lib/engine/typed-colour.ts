// AUTHORED-BY Claude Opus 5.6
import {
  type DocumentDataModel,
  type Injector,
  IUniverInstanceService,
  UniverInstanceType,
} from "@univerjs/core";
import { SetDocInputStyleCommand } from "@univerjs/preset-sheets-core";

interface InputStyles {
  getDefaultStyle(): object;
  setStyleCache(style: object): void;
}

/**
 * The engine's cell editor gives text its default colour as if somebody had chosen it, so every
 * typed cell was saved as near-black text. Give it the colour chosen for the cell, or none: a cell
 * without a colour is drawn in the default one.
 */
export function typeWithoutColour(injector: Pick<Injector, "get">): void {
  // The text being edited starts with the style of its cell.
  const chosen = () =>
    injector
      .get(IUniverInstanceService)
      .getCurrentUnitOfType<DocumentDataModel>(UniverInstanceType.UNIVER_DOC)
      ?.getDocumentStyle().textStyle?.cl;
  const patch = (styles: InputStyles) => {
    const original = styles.getDefaultStyle.bind(styles);
    styles.getDefaultStyle = () => ({ ...original(), cl: chosen() });
    return styles;
  };
  // The engine does not export the service that adds it; this command, which it does, asks for it.
  const get = (token: Parameters<Injector["get"]>[0]) => patch(injector.get(token) as InputStyles);
  SetDocInputStyleCommand.handler({ get } as never, { style: {} });
}
