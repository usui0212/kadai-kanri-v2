/**
 * 廃止した CSV 取り込みの仕組みの後片付け (初期設定で呼ぶ)。
 *
 * - 2026-10-29: 「CSV 取込行の編集禁止」を廃止 (取込行の保護・非表示シート「_取込データ」・設定シートの「取込担当者」)
 * - 2026-10-29: 入力シートの「取込ID」「取込日時」「CSV取込」の列を廃止
 *   (CSV 取り込みは、主キーで突き合わせて 追加・更新 / 全件置き換え をする。shared/importPlan.ts)
 */
import { INPUT_SHEET_NAMES } from "../shared/types";
import { LEGACY_IMPORT_LABELS, NAMED, SHEET } from "./layout";
import { getSheet, ss, str, type Sheet } from "./sheet";

/** 以前、取り込み行に掛けていた保護の説明 (後片付けで見分けるのに使う) */
const PROTECT_IMPORTED = "CSV取込行";

/**
 * 入力シートから「取込ID」「取込日時」「CSV取込」の列を削除する (データごと)。
 * @param sheet 入力シート
 * @returns 削除した列の数
 */
const deleteLegacyColumns = (sheet: Sheet): number => {
  if (sheet.getLastColumn() === 0) return 0;
  /** 1 行目の見出し */
  const [headers = []] = sheet.getRange(1, 1, 1, sheet.getMaxColumns()).getValues();
  /** 削除する列番号 (右から消すので降順) */
  const cols = headers
    .map((h, i) => ({ label: str(h), col: i + 1 }))
    .filter(({ label }) => (LEGACY_IMPORT_LABELS as readonly string[]).includes(label))
    .map(({ col }) => col)
    .sort((a, b) => b - a);
  cols.forEach((col) => {
    // 列にかかっている保護 (自動計算列の警告など) を外してから消す
    sheet
      .getProtections(SpreadsheetApp.ProtectionType.RANGE)
      .filter((p) => {
        const range = p.getRange();
        return range.getColumn() <= col && col <= range.getLastColumn();
      })
      .forEach((p) => p.remove());
    sheet.deleteColumn(col);
  });
  return cols.length;
};

/**
 * 廃止した CSV 取り込みの仕組みで作ったものを取り除く。
 * - 入力シートの取り込み行に掛けた保護と、取込ID・取込日時・CSV取込 の列
 * - 非表示シート「_取込データ」(取り込んだときの値の控え)
 * - 設定シートの「取込担当者」(名前付き範囲 ImportEditors と 4 行目)
 */
export const removeImportLocks = (): void => {
  INPUT_SHEET_NAMES.forEach((name) =>
    getSheet(name).ifSome((sheet) => {
      sheet
        .getProtections(SpreadsheetApp.ProtectionType.RANGE)
        .filter((p) => p.getDescription() === PROTECT_IMPORTED)
        .forEach((p) => p.remove());
      deleteLegacyColumns(sheet);
    }),
  );

  getSheet(SHEET.SNAPSHOT).ifSome((sheet) => {
    sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach((p) => p.remove());
    ss().deleteSheet(sheet);
  });

  ss()
    .getNamedRanges()
    .filter((n) => n.getName() === NAMED.IMPORT_EDITORS)
    .forEach((n) => {
      // 設定シートの 4 行目 (取込担当者の見出し・値・説明) も消す
      const range = n.getRange();
      range.getSheet().getRange(range.getRow(), 1, 1, 3).clearContent().clearNote().setFontWeight("normal");
      n.remove();
    });
};
