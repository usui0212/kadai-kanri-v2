/**
 * 入力シートの並べ替え (メニュー / ボタン「並べ替え」)。
 * - 並び順は shared/sortRows.ts (メンバID・PJコード・期間などのキーの順)
 * - 空行は後ろに詰める
 */
import { INPUT_SHEETS } from "../shared/sheets";
import { isReordered, sortedOrder } from "../shared/sortRows";
import { INPUT_SHEET_NAMES, type InputSheetName } from "../shared/types";
import { readPeriods } from "./periods";
import { readSheetRows, rewriteRows, type SheetRow } from "./rows";
import { getSheet, str } from "./sheet";

/** 1 シートの並べ替えの結果 */
export type SortResult = {
  /** 並べ替えたか */
  changed: boolean;
};

/**
 * 入力列の値が空の行か。
 * @param row 行
 * @returns 空なら true
 */
const isEmpty = ({ values }: SheetRow) => values.every((v) => str(v).trim() === "");

/**
 * 1 シートを並べ替える (ロックは呼び出し元で取ること)。
 * @param name 入力シートの名前
 * @param periodLabels 設定シートの期間のラベル
 * @returns 並べ替えの結果
 */
export const sortSheetUnlocked = (name: InputSheetName, periodLabels: readonly string[]): SortResult =>
  getSheet(name)
    .map((sheet): SortResult => {
      const def = INPUT_SHEETS[name];
      const { rows, lastUsed } = readSheetRows(sheet, name);

      /** 値のある行 */
      const filled = rows.filter((r) => !isEmpty(r));
      /** 並べ替え後の順 */
      const order = sortedOrder(def, periodLabels, filled.map(({ values }) => values));
      /** 空行が値のある行の間にあるか (後ろに詰める必要があるか) */
      const hasGap = rows.slice(0, filled.length).some(isEmpty);
      if (!isReordered(order) && !hasGap) return { changed: false };
      rewriteRows(sheet, name, lastUsed, order.map((i) => filled[i]?.values ?? []));
      return { changed: true };
    })
    .getOrElse({ changed: false });

/**
 * すべての入力シートを並べ替える。
 * @returns 結果のメッセージ
 */
export const sortAllSheets = (): string => {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30 * 1000);
  try {
    const periodLabels = readPeriods().map(({ label }) => label);
    const results = INPUT_SHEET_NAMES.map((name) => ({ name, ...sortSheetUnlocked(name, periodLabels) }));
    /** 並べ替えたシート */
    const changed = results.filter(({ changed: c }) => c).map(({ name }) => name);
    return changed.length > 0 ? `並べ替えました: ${changed.join("、")}` : "並べ替えの必要はありませんでした。";
  } finally {
    lock.releaseLock();
  }
};
