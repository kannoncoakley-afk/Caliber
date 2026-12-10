/** A spreadsheet as the importer sees it: sheets of numbered rows of cells. */

export interface Cell {
  /** The value as text, as the spreadsheet shows it (dates as YYYY-MM-DD). */
  v: string;
  /** Number cells in a workbook: the number itself. */
  n?: number;
  /** A workbook cell formatted as a date. */
  date?: boolean;
  /** A workbook number formatted with leading zeros, to this many digits. */
  pad?: number;
  /** The value is a formula's result. */
  formula?: boolean;
}

export interface SheetRow {
  /** Row number as the spreadsheet shows it (1 is the first row). */
  n: number;
  /** Cells by column (0 is column A). Empty cells are missing. */
  cells: (Cell | undefined)[];
}

export interface Sheet {
  name: string;
  hidden: boolean;
  rows: SheetRow[];
}

/** A file Caliber can't read, with what to do about it in plain words. */
export class ImportFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportFileError";
  }
}

/** "A", "B", ... "Z", "AA" for column 0, 1, ... 25, 26. */
export function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
