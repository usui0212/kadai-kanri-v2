/** スプレッドシート操作の共通ユーティリティ */
import { fromNullable, fromString, type Maybe } from "../shared/maybe";

/** シートの 1 行分の値 */
export type Row = unknown[];
/** シート (GoogleAppsScript.Spreadsheet.Sheet の別名) */
export type Sheet = GoogleAppsScript.Spreadsheet.Sheet;
/** セル範囲 (GoogleAppsScript.Spreadsheet.Range の別名) */
export type Range = GoogleAppsScript.Spreadsheet.Range;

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

/**
 * 範囲の入力規則を一時的に外して処理を行い、終わったら元に戻す。
 * 「無効なデータを拒否」の入力規則がある範囲に setValues すると、規則に合わない値
 * (マスタに未登録の ID など。警告として取り込みを許しているもの) で例外になるため、スクリプトが書き込むときに使う。
 * 規則を戻すときにも、規則に合わない値があると例外になることがある。その場合は該当範囲の規則を
 * 「警告を表示」(無効なデータを許可) にして戻す (規則に合わないセルには赤い三角が付く)。
 * @param range 書き込む範囲
 * @param fn 書き込む処理
 * @returns fn の戻り値
 */
export const withoutValidation = <T>(range: Range, fn: () => T): T => {
  /** 元の入力規則 (セルごと。規則の無いセルは null) */
  const rules = range.getDataValidations();
  range.clearDataValidations();
  try {
    return fn();
  } finally {
    try {
      range.setDataValidations(rules);
    } catch {
      range.setDataValidations(rules.map((row) => row.map((rule) => (rule === null ? null : rule.copy().setAllowInvalid(true).build()))));
    }
  }
};

/**
 * 見出し (1 行目) にフィルタを付ける。シート全体 (全行・全列) を対象にする。
 * すでにフィルタがあり、範囲が足りない (行を足した・列が変わった) ときは、絞り込みの条件を残したまま付け直す。
 * @param sheet 対象のシート
 */
export const ensureFilter = (sheet: Sheet): void => {
  /** フィルタを付ける範囲 (シート全体) */
  const range = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
  const filter = sheet.getFilter();
  if (filter === null) {
    range.createFilter();
    return;
  }
  /** 今のフィルタの範囲 */
  const current = filter.getRange();
  if (current.getRow() === 1 && current.getColumn() === 1 && current.getNumRows() === range.getNumRows() && current.getNumColumns() === range.getNumColumns()) {
    return;
  }
  /** 今の絞り込みの条件 (列番号 → 条件) */
  const criteria = Array.from({ length: current.getNumColumns() }, (_, i) => current.getColumn() + i).flatMap((col) => {
    const c = filter.getColumnFilterCriteria(col);
    return c === null ? [] : [[col, c] as const];
  });
  filter.remove();
  const created = range.createFilter();
  criteria
    .filter(([col]) => col <= range.getNumColumns())
    .forEach(([col, c]) => created.setColumnFilterCriteria(col, c));
};

/**
 * フィルタがあれば、範囲がシート全体になるよう付け直す (行を足したあとに呼ぶ)。
 * @param sheet 対象のシート
 */
export const refreshFilter = (sheet: Sheet): void => {
  if (sheet.getFilter() !== null) ensureFilter(sheet);
};
