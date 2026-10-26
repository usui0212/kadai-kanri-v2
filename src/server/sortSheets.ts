/**
 * 入力シートの並べ替え (メニュー / ボタン「並べ替え」)。
 * - 並び順は shared/sortRows.ts (メンバID・PJコード・期間などのキーの順)
 * - CSV で取り込んだ行 (取込ID のある行) と手入力の行は、それぞれの位置の中で並べ替える
 *   (取り込み行はシートの先頭にまとまっているので、取り込み行 → 手入力の行 の順になる)
 * - 取り込み行を並べ替えるときは「_取込データ」の行番号と保護も付け直す。
 *   保護を付け直せない人 (取込担当者でない人) が実行したときは、手入力の行だけを並べ替える
 */
import { INPUT_SHEETS } from "../shared/sheets";
import { isReordered, sortedOrder } from "../shared/sortRows";
import { INPUT_SHEET_NAMES, type InputSheetName } from "../shared/types";
import { assertCanReprotect, protectImportedRows, updateSnapshotRows } from "./importGuard";
import { readPeriods } from "./periods";
import { readSheetRows, writeRowsAt, type SheetRow } from "./rows";
import { getSheet, str } from "./sheet";

/** 1 シートの並べ替えの結果 */
export type SortResult = {
  /** 並べ替えたか */
  changed: boolean;
  /** 取り込み行の並べ替えを飛ばしたか (権限が無いため) */
  skippedImported: boolean;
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

      // ---- 手入力の行 (空行は後ろに詰める)
      /** 手入力の行の位置 (空行を含む) */
      const manualSlots = rows.filter(({ importId }) => importId === "");
      /** 値のある手入力の行 */
      const manual = manualSlots.filter((r) => !isEmpty(r));
      /** 並べ替え後の順 */
      const manualOrder = sortedOrder(def, periodLabels, manual.map(({ values }) => values));
      /** 空行が値のある行の間にあるか (後ろに詰める必要があるか) */
      const hasGap = manualSlots.slice(0, manual.length).some(isEmpty);
      /** 手入力の行を書き直すか */
      const manualChanged = isReordered(manualOrder) || hasGap;
      if (manualChanged) {
        writeRowsAt(
          sheet,
          name,
          manualSlots.map(({ row }) => row),
          lastUsed,
          manualOrder.map((i) => ({ values: manual[i]?.values ?? [], meta: [] })),
        );
      }

      // ---- 取り込み行
      /** 取り込み行 */
      const imported = rows.filter(({ importId }) => importId !== "");
      /** 並べ替え後の順 */
      const importedOrder = sortedOrder(def, periodLabels, imported.map(({ values }) => values));
      if (!isReordered(importedOrder)) return { changed: manualChanged, skippedImported: false };
      try {
        assertCanReprotect(name);
      } catch {
        return { changed: manualChanged, skippedImported: true };
      }
      /** 取り込み行の位置 (今の位置のまま、中身だけ入れ替える) */
      const slots = imported.map(({ row }) => row);
      /** 並べ替え後の取り込み行 */
      const sorted = importedOrder.map((i) => imported[i]).filter((r): r is SheetRow => r !== undefined);
      writeRowsAt(sheet, name, slots, lastUsed, sorted);
      updateSnapshotRows(name, new Map(sorted.map(({ importId }, i) => [importId, slots[i] ?? 0])));
      protectImportedRows(name);
      return { changed: true, skippedImported: false };
    })
    .getOrElse({ changed: false, skippedImported: false });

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
    /** 取り込み行を並べ替えられなかったシート */
    const skipped = results.filter(({ skippedImported }) => skippedImported).map(({ name }) => name);
    return [
      changed.length > 0 ? `並べ替えました: ${changed.join("、")}` : "並べ替えの必要はありませんでした。",
      skipped.length > 0 ? `${skipped.join("、")} の CSV 取込行は、取込担当者でないため並べ替えていません。` : "",
    ]
      .filter((m) => m !== "")
      .join("\n");
  } finally {
    lock.releaseLock();
  }
};
