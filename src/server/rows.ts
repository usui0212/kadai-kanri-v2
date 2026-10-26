/**
 * 入力シートの行の読み書き (手入力の行・取り込み行の位置を保ったまま書き直す)。
 * 並べ替え (sortSheets.ts) と、工数入力の行の同期 (effortSync.ts) で使う。
 */
import type { CellValue } from "../shared/importPlan";
import { INPUT_SHEETS } from "../shared/sheets";
import type { InputSheetName } from "../shared/types";
import { IMPORT_META_COLUMN_COUNT, NUMBER_FORMATS, importIdCol } from "./layout";
import { refreshFilter, str, withoutValidation, type Sheet } from "./sheet";

/** 入力シートの 1 行 */
export type SheetRow = {
  /** 行番号 (1 始まり) */
  row: number;
  /** 入力列の値 */
  values: CellValue[];
  /** 取込ID・取込日時・CSV取込 の値 */
  meta: unknown[];
  /** 取込ID (手入力の行は空文字) */
  importId: string;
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
 * @returns 最後のデータ行 (入力列か取込ID に値がある行) までの行
 */
export const readSheetRows = (sheet: Sheet, name: InputSheetName): SheetRows => {
  const width = INPUT_SHEETS[name].inputs.length;
  const idCol = importIdCol(name);
  /** データ行の数 (見出しを除く) */
  const count = sheet.getMaxRows() - 1;
  if (count < 1) return { rows: [], lastUsed: 1 };
  /** 入力列の値 */
  const inputs = sheet.getRange(2, 1, count, width).getValues() as CellValue[][];
  /** 取込ID・取込日時・CSV取込 の値 */
  const metas = sheet.getRange(2, idCol, count, IMPORT_META_COLUMN_COUNT).getValues();
  const all = inputs.map((values, i) => {
    const meta = metas[i] ?? [];
    return { row: i + 2, values, meta, importId: str(meta[0]).trim() };
  });
  /** 最後のデータ行の添字 */
  const last = all.map(({ values, importId }) => importId !== "" || values.some((v) => str(v).trim() !== "")).lastIndexOf(true);
  return { rows: all.slice(0, last + 1), lastUsed: last + 2 };
};

/**
 * 連続した行番号をまとめる。
 * @param rows 行番号 (昇順)
 * @returns [開始行, 行数] の配列
 */
const toBlocks = (rows: readonly number[]): Array<[number, number]> =>
  rows.reduce<Array<[number, number]>>((acc, row) => {
    const last = acc[acc.length - 1];
    if (last !== undefined && last[0] + last[1] === row) {
      last[1] += 1;
      return acc;
    }
    return [...acc, [row, 1]];
  }, []);

/**
 * 行を決めた位置に書き込む (位置が足りなければ lastUsed の後ろに足し、余った位置は空にする)。
 * 入力規則は書き込みの間だけ外す (sheet.ts の withoutValidation)。
 * @param sheet 入力シート
 * @param name 入力シートの名前
 * @param positions 書き込める行番号 (昇順)
 * @param lastUsed 最後のデータ行の行番号
 * @param rows 書き込む行 (入力列の値と、取込ID・取込日時・CSV取込 の値。meta が空なら空欄)
 */
export const writeRowsAt = (
  sheet: Sheet,
  name: InputSheetName,
  positions: readonly number[],
  lastUsed: number,
  rows: ReadonlyArray<{ values: readonly CellValue[]; meta: readonly unknown[] }>,
): void => {
  const def = INPUT_SHEETS[name];
  const width = def.inputs.length;
  const idCol = importIdCol(name);
  /** 足りない位置 (最後のデータ行の後ろ) */
  const extra = Array.from({ length: Math.max(rows.length - positions.length, 0) }, (_, i) => lastUsed + 1 + i);
  /** 使う位置すべて */
  const all = [...positions, ...extra];
  /** 必要な行数 */
  const needRows = Math.max(...all, 1);
  if (sheet.getMaxRows() < needRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
    refreshFilter(sheet);
  }

  /** 値を書く位置 */
  const filled = all.slice(0, rows.length);
  /** 行番号 → 書き込む行 */
  const rowAt = new Map(filled.map((r, i) => [r, rows[i]]));
  /** 入力列の表示形式 (1 行分) */
  const format = def.inputs.map(({ type }) => NUMBER_FORMATS[type]);

  toBlocks(filled).forEach(([start, count]) => {
    /** この範囲に書く行 */
    const block = Array.from({ length: count }, (_, i) => rowAt.get(start + i));
    /** 入力列の書き込み先 */
    const target = sheet.getRange(start, 1, count, width);
    withoutValidation(target, () =>
      target
        .setNumberFormats(block.map(() => format))
        .setValues(block.map((r) => Array.from({ length: width }, (_, i) => r?.values[i] ?? ""))),
    );
    /** 取込ID・取込日時・CSV取込 (手入力の行は空欄。FALSE を書くと最終行が伸びるため) */
    const metas = block.map((r) => Array.from({ length: IMPORT_META_COLUMN_COUNT }, (_, i) => r?.meta[i] ?? ""));
    sheet.getRange(start, idCol, count, IMPORT_META_COLUMN_COUNT).setValues(metas);
  });
  toBlocks(all.slice(rows.length)).forEach(([start, count]) => {
    sheet.getRange(start, 1, count, width).clearContent();
    sheet.getRange(start, idCol, count, IMPORT_META_COLUMN_COUNT).clearContent();
  });
};
