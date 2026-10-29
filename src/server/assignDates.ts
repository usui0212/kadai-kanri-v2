/**
 * PJ の開始・終了時期と、PJメンバ割当の参加時期。
 * - PJメンバ割当の PJ参加開始時期・PJ参加終了時期が空欄なら、PJマスタの PJ開始時期・PJ終了時期を入れる (既定値)
 * - PJコードを別の PJ に変えたとき、参加時期が前の PJ の時期のままなら、新しい PJ の時期に入れ替える
 * - CSV で取り込んだ行 (取込ID のある行) には触らない (CSV 取り込みのときに既定値を入れている)
 */
import { fromNullable } from "../shared/maybe";
import { INPUT_SHEETS } from "../shared/sheets";
import type { PjDates } from "../shared/importPlan";
import { SHEET } from "./layout";
import { readSheetRows } from "./rows";
import { getDataRows, getSheet, ss, str, withoutValidation } from "./sheet";

/** PJ の開始・終了時期 (セルの値と、文字列にしたもの) */
export type PjDateCells = {
  /** PJ開始時期のセルの値 (日付でなければ空文字) */
  startCell: Date | "";
  /** PJ終了時期のセルの値 (日付でなければ空文字) */
  endCell: Date | "";
};

/** PJマスタの PJ開始時期・PJ終了時期の列 (1 始まり) */
const PJ_START_COL = INPUT_SHEETS.PJマスタ.inputs.findIndex(({ key }) => key === "pjStart") + 1;
/** PJマスタの PJ終了時期の列 (1 始まり) */
export const PJ_END_COL = INPUT_SHEETS.PJマスタ.inputs.findIndex(({ key }) => key === "pjEnd") + 1;
/** PJメンバ割当の PJ参加開始時期の列 (1 始まり) */
export const JOIN_START_COL = INPUT_SHEETS.PJメンバ割当.inputs.findIndex(({ key }) => key === "joinStart") + 1;
/** PJメンバ割当の PJ参加開始時期の見出し */
const JOIN_START_LABEL = fromNullable(INPUT_SHEETS.PJメンバ割当.inputs.find(({ key }) => key === "joinStart"))
  .map(({ label }) => label)
  .getOrElse("");

/**
 * 日付かどうか (実行コンテキストをまたいでも判定できるよう toString で確認)。
 * @param v セルの値
 * @returns 日付なら true
 */
export const isDate = (v: unknown): v is Date => Object.prototype.toString.call(v) === "[object Date]";

/**
 * 日付のセルの値を文字列にする。
 * @param v セルの値
 * @param pattern 書式 (yyyy/MM/dd など)
 * @returns 文字列 (日付でなければ空文字)
 */
export const formatDateCell = (v: unknown, pattern: string): string =>
  isDate(v) ? Utilities.formatDate(v, ss().getSpreadsheetTimeZone(), pattern) : "";

/**
 * PJマスタの PJ開始時期・PJ終了時期を読み込む。
 * @returns PJコード → 開始・終了時期のセルの値
 */
export const readPjDateCells = (): Map<string, PjDateCells> =>
  new Map(
    getDataRows(SHEET.PJ, PJ_END_COL)
      .map((row): [string, PjDateCells] => {
        const [code] = row;
        const start = row.slice(PJ_START_COL - 1, PJ_START_COL).pop();
        const end = row.slice(PJ_END_COL - 1, PJ_END_COL).pop();
        return [str(code).trim(), { startCell: isDate(start) ? start : "", endCell: isDate(end) ? end : "" }];
      })
      .filter(([code]) => code !== ""),
  );

/**
 * PJマスタの PJ開始時期・PJ終了時期を文字列で読み込む (CSV 取り込みの既定値に使う)。
 * @returns PJコード → yyyy/MM/dd の開始・終了時期
 */
export const readPjDates = (): Map<string, PjDates> =>
  new Map(
    [...readPjDateCells()].map(([code, { startCell, endCell }]) => [
      code,
      { start: formatDateCell(startCell, "yyyy/MM/dd"), end: formatDateCell(endCell, "yyyy/MM/dd") },
    ]),
  );

/**
 * 2 つのセルの値が同じ日付か。
 * @param a セルの値
 * @param b セルの値
 * @returns 同じ日付 (または両方とも日付でない) なら true
 */
const sameDate = (a: unknown, b: unknown): boolean =>
  isDate(a) && isDate(b) ? a.getTime() === b.getTime() : !isDate(a) && !isDate(b);

/**
 * PJメンバ割当の手入力の行で、空欄の参加時期に PJマスタの時期を入れる。
 * @param replaced PJコードを変えた行 (行番号 → 変える前の PJコード)。参加時期が前の PJ の時期のままなら新しい PJ の時期にする
 * @returns 書き換えた行の数
 */
export const fillAssignDates = (replaced: ReadonlyMap<number, string> = new Map()): number =>
  getSheet(SHEET.ASSIGN)
    // 列を増やしたあと「初期設定」をまだ実行していない (参加時期の列が無い) ときは何もしない
    .filter((sheet) => sheet.getMaxColumns() >= JOIN_START_COL && str(sheet.getRange(1, JOIN_START_COL).getValue()) === JOIN_START_LABEL)
    .map((sheet) => {
      const pjDates = readPjDateCells();
      const { rows } = readSheetRows(sheet, SHEET.ASSIGN);
      /** 書き換える行 (行番号と、参加開始・参加終了の値) */
      const changes = rows
        .filter(({ importId }) => importId === "")
        .flatMap(({ row, values }) => {
          const [pjCd, , start, end] = values as unknown[];
          return fromNullable(pjDates.get(str(pjCd).trim()))
            .map(({ startCell, endCell }) => {
              /** 変える前の PJ の時期 (PJコードを変えた行だけ) */
              const before = fromNullable(replaced.get(row)).flatMap((old) => fromNullable(pjDates.get(old)));
              /**
               * 新しい値 (空欄、または前の PJ の時期のままなら、この PJ の時期)。
               * @param current 今の値
               * @param fallback この PJ の時期
               * @param old 前の PJ の時期
               * @returns 書き込む値
               */
              const next = (current: unknown, fallback: Date | "", old: (d: PjDateCells) => Date | ""): unknown =>
                str(current).trim() === "" || before.map((d) => sameDate(current, old(d))).getOrElse(false) ? fallback : current;
              const newStart = next(start, startCell, (d) => d.startCell);
              const newEnd = next(end, endCell, (d) => d.endCell);
              /**
               * 値が変わらないか。
               * @param a 新しい値
               * @param b 今の値
               * @returns 同じなら true
               */
              const same = (a: unknown, b: unknown) => sameDate(a, b) && (isDate(a) || str(a) === str(b));
              return same(newStart, start) && same(newEnd, end) ? [] : [{ row, values: [newStart, newEnd] }];
            })
            .getOrElse([]);
        });
      changes.forEach(({ row, values }) => {
        const target = sheet.getRange(row, JOIN_START_COL, 1, 2);
        withoutValidation(target, () => target.setValues([values]));
      });
      return changes.length;
    })
    .getOrElse(0);

/**
 * PJメンバ割当の行ごとの参加時期 (空欄なら PJマスタの時期) を yyyy-MM-dd で読み込む (工数入力の行の同期に使う)。
 * @returns PJコード・メンバID・参加開始・参加終了 (分からなければ空文字)
 */
export const readAssignments = (): Array<{ pjCd: string; memberId: string; start: string; end: string }> => {
  const pjDates = readPjDateCells();
  return getDataRows(SHEET.ASSIGN, JOIN_START_COL + 1).map(([pjCd, memberId, start, end]) => {
    const code = str(pjCd).trim();
    const pj = fromNullable(pjDates.get(code));
    return {
      pjCd: code,
      memberId: str(memberId).trim(),
      start: formatDateCell(isDate(start) ? start : pj.map(({ startCell }) => startCell).getOrElse(""), "yyyy-MM-dd"),
      end: formatDateCell(isDate(end) ? end : pj.map(({ endCell }) => endCell).getOrElse(""), "yyyy-MM-dd"),
    };
  });
};
