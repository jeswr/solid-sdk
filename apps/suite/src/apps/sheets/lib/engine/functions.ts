// AUTHORED-BY Claude Opus 5.6
import {
  BaseFunction,
  type BaseValueObject,
  functionDate,
  NumberValueObject,
} from "@univerjs/preset-sheets-core";
import { type PivotLayouts, pivotFunction } from "../pivot/function";
import { dayNumber } from "./date-order";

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

const EngineDateValue = functionDate.find(([, name]) => name === "DATEVALUE")?.[0] as unknown as {
  new (
    name: string,
  ): Omit<BaseFunction, "calculate"> & { calculate(text: BaseValueObject): BaseValueObject };
};

/** The engine's own reads the month first everywhere, unlike a date typed into a cell. */
class DateValue extends EngineDateValue {
  override calculate(text: BaseValueObject): BaseValueObject {
    if (text.isArray()) return text.mapValue((item) => this.calculate(item));
    const day = text.isString() ? dayNumber(String(text.getValue())) : undefined;
    return day === undefined ? super.calculate(text) : NumberValueObject.create(day);
  }
}

/** Functions of ours that the engine lacks, or that take the place of the engine's. */
export const sheetFunctions = (layouts: PivotLayouts): [typeof BaseFunction, string][] => [
  [PictureAddress, "IMAGE"],
  [DateValue as unknown as typeof PictureAddress, "DATEVALUE"],
  [pivotFunction(layouts), "PIVOTBY"],
];
