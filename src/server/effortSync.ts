/**
 * PJメンバ割当 → メンバ工数入力 の行の同期 (シートの読み書き)。
 * 計画は shared/effortSync.ts の planEffortSync が立てる。
 * - 取り込み行 (取込ID のある行) の位置と値は変えない。手入力の行の位置だけを書き直す
 * - 呼ばれるタイミング: PJメンバ割当の編集 (onEdit)・CSV 取り込み・期間の追加・メニュー / ボタン
 */
import { planEffortSync, type EffortSyncPlan } from "../shared/effortSync";
import type { CellValue } from "../shared/importPlan";
import { INPUT_SHEETS } from "../shared/sheets";
import { IMPORT_META_COLUMN_COUNT, NUMBER_FORMATS, SHEET, importIdCol } from "./layout";
import { readPeriods } from "./periods";
import { getDataRows, getSheet, ss, str, withoutValidation, type Sheet } from "./sheet";

/** 同期の結果 */
export type EffortSyncResult = Pick<EffortSyncPlan, "added" | "removed">;

/** 何もしなかったときの結果 */
const NO_CHANGE: EffortSyncResult = { added: 0, removed: 0 };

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
 * 手入力の行を、決めた位置に書き込む (余った位置は空にする)。
 * @param sheet メンバ工数入力シート
 * @param positions 手入力の行を置ける行番号 (昇順。足りない分は最後のデータ行の後ろに足す)
 * @param lastUsed 最後のデータ行の行番号
 * @param manual 書き込む手入力の行
 */
const writeManualRows = (sheet: Sheet, positions: number[], lastUsed: number, manual: CellValue[][]): void => {
  const def = INPUT_SHEETS[SHEET.EFFORT];
  const width = def.inputs.length;
  const idCol = importIdCol(SHEET.EFFORT);
  /** 足りない位置 (最後のデータ行の後ろ) */
  const extra = Array.from({ length: Math.max(manual.length - positions.length, 0) }, (_, i) => lastUsed + 1 + i);
  /** 使う位置すべて */
  const all = [...positions, ...extra];
  /** 必要な行数 */
  const needRows = Math.max(...all, 1);
  if (sheet.getMaxRows() < needRows) sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());

  /** 値を書く位置 */
  const filled = all.slice(0, manual.length);
  /** 空にする位置 */
  const emptied = all.slice(manual.length);
  /** 行番号 → 書き込む値 */
  const valueOf = new Map(filled.map((row, i) => [row, manual[i] ?? []]));
  /** 入力列の表示形式 (1 行分) */
  const format = def.inputs.map(({ type }) => NUMBER_FORMATS[type]);

  toBlocks(filled).forEach(([start, count]) => {
    /** 書き込み先 */
    const target = sheet.getRange(start, 1, count, width);
    /** 書き込む値 */
    const values = Array.from({ length: count }, (_, i) => valueOf.get(start + i) ?? []);
    withoutValidation(target, () =>
      target.setNumberFormats(values.map(() => format)).setValues(values.map((v) => Array.from({ length: width }, (_, i) => v[i] ?? ""))),
    );
    // 手入力の行なので、取込ID・取込日時・CSV取込 は空にしておく
    sheet.getRange(start, idCol, count, IMPORT_META_COLUMN_COUNT).clearContent();
  });
  toBlocks(emptied).forEach(([start, count]) => {
    sheet.getRange(start, 1, count, width).clearContent();
    sheet.getRange(start, idCol, count, IMPORT_META_COLUMN_COUNT).clearContent();
  });
};

/**
 * 同期する (ロックは呼び出し元で取ること)。
 * @returns 足した行・消した行の数
 */
export const syncEffortRowsUnlocked = (): EffortSyncResult =>
  getSheet(SHEET.EFFORT)
    .map((sheet): EffortSyncResult => {
      const width = INPUT_SHEETS[SHEET.EFFORT].inputs.length;
      const idCol = importIdCol(SHEET.EFFORT);
      /** 2 行目以降の 入力列〜取込ID (自動計算列も含む) */
      const raw = sheet.getMaxRows() < 2 ? [] : sheet.getRange(2, 1, sheet.getMaxRows() - 1, idCol).getValues();
      /** 行ごとの入力列の値と取込ID */
      const rows = raw.map((row) => ({ values: row.slice(0, width), importId: str(row[idCol - 1]).trim() }));
      /** 値のある行か (入力列か取込ID) */
      const used = rows.map(({ values, importId }) => importId !== "" || values.some((v) => str(v).trim() !== ""));
      /** 最後のデータ行の行番号 (無ければ 1) */
      const lastUsed = used.lastIndexOf(true) + 2;
      /** 最後のデータ行までの行 */
      const dataRows = rows.slice(0, lastUsed - 1);

      /** 今日 (yyyy-MM-dd) */
      const today = Utilities.formatDate(new Date(), ss().getSpreadsheetTimeZone(), "yyyy-MM-dd");
      const periods = readPeriods();
      const plan = planEffortSync({
        assignments: getDataRows(SHEET.ASSIGN, 2).map(([pjCd, memberId]) => ({ pjCd: str(pjCd), memberId: str(memberId) })),
        periodLabels: periods.map(({ label }) => label),
        targetPeriods: periods.filter(({ end }) => end >= today).map(({ label }) => label),
        rows: dataRows,
      });
      if (!plan.changed) return NO_CHANGE;

      /** 手入力の行を置ける位置 (取込ID の無い行。空行も含む) */
      const positions = dataRows.flatMap(({ importId }, i) => (importId === "" ? [i + 2] : []));
      writeManualRows(sheet, positions, lastUsed, plan.manual);
      return { added: plan.added, removed: plan.removed };
    })
    .getOrElse(NO_CHANGE);

/**
 * 同期する (ほかの処理と同時に走らないようロックを取る)。
 * @returns 足した行・消した行の数 (ロックが取れなければ何もしない)
 */
export const syncEffortRows = (): EffortSyncResult => {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(20 * 1000)) return NO_CHANGE;
  try {
    return syncEffortRowsUnlocked();
  } finally {
    lock.releaseLock();
  }
};

/**
 * 同期の結果のメッセージ。
 * @param result 同期の結果
 * @returns メッセージ (変更が無ければ空文字)
 */
export const syncMessage = ({ added, removed }: EffortSyncResult): string =>
  added === 0 && removed === 0
    ? ""
    : `メンバ工数入力: ${[added > 0 ? `${added} 行を追加` : "", removed > 0 ? `工数が空の ${removed} 行を削除` : ""]
        .filter((s) => s !== "")
        .join("、")}しました。`;
