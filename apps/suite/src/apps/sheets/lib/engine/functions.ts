// AUTHORED-BY Claude Opus 5.6
import { BaseFunction, type BaseValueObject } from "@univerjs/preset-sheets-core";

/**
 * The engine's own IMAGE loads its address from the web as soon as the cell is calculated, in
 * every screen that opens the spreadsheet. Here it gives the address as text and loads nothing.
 * It is the only built-in function that makes a request.
 */
class PictureAddress extends BaseFunction {
  override minParams = 1;
  override maxParams = 5;

  override calculate(source: BaseValueObject) {
    return source;
  }
}

/** Functions of ours that take the place of the engine's. */
export const SHEET_FUNCTIONS: [typeof PictureAddress, string][] = [[PictureAddress, "IMAGE"]];
