/**
 * 入力シートの行の読み書き (入力列だけ。自動計算列は見出しの配列数式なので触らない)。
 * 並べ替え (sortSheets.ts)・工数入力の行の同期 (effortSync.ts)・CSV 取り込み (csvImport.ts) で使う。
 */
import type { CellValue } from "../shared/importPlan";
import { INPUT_SHEETS } from "../shared/sheets";
import type { InputSheetName } from "../shared/types";
import { NUMBER_FORMATS } from "./layout";
import { refreshFilter, str, withoutValidation, type Sheet } from "./sheet";

/** 入力シートの 1 行 */
export type SheetRow = {
  /** 行番号 (1 始まり) */
  row: number;
  /** 入力列の値 */
  values: CellValue[];
};

/** 入力シートの行 (最後のデータ行まで) */
export type SheetRows = {
  /** 2 行目から最後のデータ行までの行 */
  rows: SheetRow[];
  /** 最後のデータ行の行番号 (データが無ければ 1) */
  lastUsed: number;
};

/**
 * 入力シートの行を読み込む (自動計算列の値は読まない)。
 * @param sheet 入力シート
 * @param name 入力シートの名前
 * @returns 最後のデータ行 (入力列に値がある行) までの行
 */
export const readSheetRows = (sheet: Sheet, name: InputSheetName): SheetRows => {
  /** 入力列の数 */
  const width = INPUT_SHEETS[name].inputs.length;
  /** データ行の数 (見出しを除く) */
  const count = sheet.getMaxRows() - 1;
  if (count < 1) return { rows: [], lastUsed: 1 };
  /** 入力列の値 */
  const inputs = sheet.getRange(2, 1, count, width).getValues() as CellValue[][];
  const all = inputs.map((values, i) => ({ row: i + 2, values }));
  /** 最後のデータ行の添字 */
  const last = all.map(({ values }) => values.some((v) => str(v).trim() !== "")).lastIndexOf(true);
  return { rows: all.slice(0, last + 1), lastUsed: last + 2 };
};

/**
 * 入力列を 2 行目から書き直す (足りなければ行を足し、元の最後のデータ行までの余りは空にする)。
 * 入力規則は書き込みの間だけ外す (sheet.ts の withoutValidation)。
 * @param sheet 入力シート
 * @param name 入力シートの名前
 * @param lastUsed 書き直す前の最後のデータ行の行番号
 * @param rows 書き込む行 (入力列の値)
 */
export const rewriteRows = (
  sheet: Sheet,
  name: InputSheetName,
  lastUsed: number,
  rows: ReadonlyArray<readonly unknown[]>,
): void => {
  const def = INPUT_SHEETS[name];
  /** 入力列の数 */
  const width = def.inputs.length;
  /** 必要な行数 (見出しを含む) */
  const needRows = rows.length + 1;
  if (sheet.getMaxRows() < needRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
    refreshFilter(sheet);
  }
  if (rows.length > 0) {
    /** 入力列の書き込み先 */
    const target = sheet.getRange(2, 1, rows.length, width);
    /** 入力列の表示形式 (文字列の列は先頭の 0 が消えないよう @ にする。値より先に設定する) */
    const formats = rows.map(() => def.inputs.map(({ type }) => NUMBER_FORMATS[type]));
    /** 列数をそろえた値 */
    const values = rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
    withoutValidation(target, () => target.setNumberFormats(formats).setValues(values));
  }
  /** 余った行 (元のデータ行のうち、書き込まなかった行) */
  const extra = lastUsed - 1 - rows.length;
  if (extra > 0) sheet.getRange(rows.length + 2, 1, extra, width).clearContent();
};
