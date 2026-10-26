/** スプレッドシート操作の共通ユーティリティ */
import { fromNullable, fromString, type Maybe } from "../shared/maybe";

/** シートの 1 行分の値 */
export type Row = unknown[];
/** シート (GoogleAppsScript.Spreadsheet.Sheet の別名) */
export type Sheet = GoogleAppsScript.Spreadsheet.Sheet;

/**
 * 操作対象のスプレッドシート。
 * @returns コンテナバインドされたスプレッドシート
 */
export const ss = () => SpreadsheetApp.getActiveSpreadsheet();

/**
 * シートを取得する (シート名が空・シートが無い場合は None)。
 * @param name シート名
 * @returns シートの Some、無ければ None
 */
export const getSheet = (name: string): Maybe<Sheet> =>
  fromString(name).flatMap((n) => fromNullable(ss().getSheetByName(n)));

/**
 * シートを取得する (無ければ例外)。
 * @param name シート名
 * @returns シート
 * @throws シートが無い場合
 */
export const getSheetOrThrow = (name: string): Sheet =>
  getSheet(name).getOrThrow(`「${name}」シートが見つかりません。`);

/**
 * シートを取得し、無ければ作成する。
 * @param name シート名
 * @returns 既存または新しく作ったシート
 */
export const ensureSheet = (name: string): Sheet => getSheet(name).getOrElseGet(() => ss().insertSheet(name));

/**
 * ヘッダー行 (1 行目) を除いたデータを取得する。
 * シートが無い・データ行が無い・列が無い場合は空配列。
 * @param name シート名
 * @param cols 読み込む列数 (省略時は最終列まで)
 * @returns 2 行目から最終行までの値
 */
export const getDataRows = (name: string, cols?: number): Row[] =>
  getSheet(name)
    .map((sheet) => ({ sheet, lastRow: sheet.getLastRow(), lastCol: fromNullable(cols).getOrElseGet(() => sheet.getLastColumn()) }))
    .filter(({ lastRow, lastCol }) => lastRow >= 2 && lastCol > 0)
    .map(({ sheet, lastRow, lastCol }): Row[] => sheet.getRange(2, 1, lastRow - 1, lastCol).getValues())
    .getOrElse([]);

/**
 * 列番号 (1 始まり) でセル値を取り出す。列が設定値で決まる箇所専用。
 * @param row シートの 1 行分の値
 * @param col 列番号 (1 始まり)
 * @returns セルの値 (範囲外なら undefined)
 */
export const cellAt = (row: Row, col: number): unknown => {
  const [value] = row.slice(col - 1, col);
  return value;
};

/**
 * null/undefined を "" に、それ以外を文字列にする。
 * @param v セルの値
 * @returns 文字列
 */
export const str = (v: unknown): string => fromNullable(v).map(String).getOrElse("");

/**
 * null/undefined/"" なら true。
 * @param v セルの値
 * @returns 空なら true
 */
export const isBlank = (v: unknown): boolean => fromString(str(v)).isNone;

/**
 * 2 つの配列を要素ごとにペアにする (bs が短い場合、足りない分は None)。
 * @param as 1 つ目の配列 (結果の長さはこちらに合わせる)
 * @param bs 2 つ目の配列
 * @returns [as の要素, bs の要素の Maybe] の配列
 */
export const zip = <A, B>(as: readonly A[], bs: readonly B[]): Array<[A, Maybe<NonNullable<B>>]> => {
  /** bs を先頭から順に取り出すイテレーター */
  const it = bs[Symbol.iterator]();
  return as.map((a) => [a, fromNullable(it.next().value as B | undefined)]);
};
